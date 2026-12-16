"""Lógica de MinPol: lectura/validación/generación .dzn, ejecución de MiniZinc y verificación.

Portado de la GUI original (minpol.py) para reutilizarse desde la API.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import time
from pathlib import Path
from typing import Any

SOLVERS = ("highs", "coin-bc", "cp-sat", "gecode")
TOL = 1e-6


class MinPolError(ValueError):
    """Error de validación/entrada de datos."""


class MinPolRuntimeError(RuntimeError):
    """Error de ejecución (solver/modelo/entorno)."""


def _entero(s: Any, nombre: str) -> int:
    try:
        f = float(s)
    except (TypeError, ValueError):
        raise MinPolError(f"{nombre}: '{s}' no es un número")
    if not f.is_integer():
        raise MinPolError(f"{nombre}: debe ser un entero, llegó {s}")
    return int(f)


def _real(s: Any, nombre: str) -> float:
    try:
        f = float(s)
    except (TypeError, ValueError):
        raise MinPolError(f"{nombre}: '{s}' no es un número")
    if f != f or f in (float("inf"), float("-inf")):
        raise MinPolError(f"{nombre}: valor no válido")
    return f


def _lista(texto: str) -> list[str]:
    return [t.strip() for t in texto.split(",") if t.strip()]


def leer_mpl(texto: str) -> dict[str, Any]:
    """Formato de la sección 3.1 del enunciado (.mpl)."""
    lineas = [linea.strip() for linea in texto.splitlines() if linea.strip()]
    if len(lineas) < 2:
        raise MinPolError("El archivo .mpl está incompleto")
    n, m = _entero(lineas[0], "n"), _entero(lineas[1], "m")
    if m < 1 or len(lineas) != m + 7:
        raise MinPolError(f"Con m={m} se esperan {m + 7} líneas y hay {len(lineas)}")
    return validar(
        dict(
            n=n,
            m=m,
            p=_lista(lineas[2]),
            v=_lista(lineas[3]),
            ce=_lista(lineas[4]),
            c=[_lista(linea) for linea in lineas[5 : 5 + m]],
            ct=lineas[5 + m],
            maxM=lineas[6 + m],
        )
    )


def leer_dzn(texto: str) -> dict[str, Any]:
    limpio = re.sub(r"%.*", "", texto)
    campos = dict(
        re.findall(r"(\w+)\s*=\s*(\[\|.*?\|\]|\[.*?\]|[^;\[]+?)\s*(?:;|$)", limpio, re.S)
    )
    faltan = [k for k in ("n", "m", "p", "v", "ce", "c", "ct", "maxM") if k not in campos]
    if faltan:
        raise MinPolError("Faltan datos en el .dzn: " + ", ".join(faltan))
    d: dict[str, Any] = {k: campos[k].strip() for k in ("n", "m", "ct", "maxM")}
    for k in ("p", "v", "ce"):
        d[k] = _lista(campos[k].strip("[] \n"))
    d["c"] = [_lista(f) for f in campos["c"].strip()[2:-2].split("|") if f.strip()]
    return validar(d)


def leer(texto: str, nombre: str = "") -> dict[str, Any]:
    texto = texto.lstrip("\ufeff")
    es_dzn = nombre.lower().endswith(".dzn") or re.search(r"^\s*n\s*=", texto, re.M)
    return leer_dzn(texto) if es_dzn else leer_mpl(texto)


def validar(d: dict[str, Any], *, max_m: int | None = None, max_n: int | None = None) -> dict[str, Any]:
    n, m = _entero(d.get("n"), "n"), _entero(d.get("m"), "m")
    if n < 0 or m < 1:
        raise MinPolError("Se requiere n >= 0 y m >= 1")
    if max_m is not None and m > max_m:
        raise MinPolError(f"m={m} excede el máximo permitido ({max_m})")
    if max_n is not None and n > max_n:
        raise MinPolError(f"n={n} excede el máximo permitido ({max_n})")
    for k in ("p", "v", "ce", "c"):
        if len(d.get(k, [])) != m:
            raise MinPolError(f"{k} debe tener {m} {'filas' if k == 'c' else 'valores'}")
    if any(len(f) != m for f in d["c"]):
        raise MinPolError(f"Cada fila de c debe tener {m} valores")
    p = [_entero(x, "p") for x in d["p"]]
    v = [_real(x, "v") for x in d["v"]]
    ce = [_real(x, "ce") for x in d["ce"]]
    c = [[_real(x, "c") for x in f] for f in d["c"]]
    ct, max_m_mov = _real(d.get("ct"), "ct"), _entero(d.get("maxM"), "maxM")
    if min(p) < 0 or sum(p) != n:
        raise MinPolError(f"p no puede tener negativos y debe sumar n={n} (suma {sum(p)})")
    if any(x < 0 or x > 1 for x in v):
        raise MinPolError("Los valores v deben estar en [0, 1]")
    if min(ce) < 0 or min(map(min, c)) < 0 or ct < 0 or max_m_mov < 0:
        raise MinPolError("Los costos, ct y maxM no pueden ser negativos")
    return dict(n=n, m=m, p=p, v=v, ce=ce, c=c, ct=ct, maxM=max_m_mov)


def a_dzn(d: dict[str, Any]) -> str:
    def lista(a: list[Any]) -> str:
        return "[" + ", ".join(map(repr, a)) + "]"

    filas = "\n      | ".join(", ".join(map(repr, f)) for f in d["c"])
    return (
        f"n = {d['n']};\n"
        f"m = {d['m']};\n"
        f"p = {lista(d['p'])};\n"
        f"v = {lista(d['v'])};\n"
        f"ce = {lista(d['ce'])};\n"
        f"c = [| {filas} |];\n"
        f"ct = {d['ct']!r};\n"
        f"maxM = {d['maxM']};\n"
    )


def buscar_minizinc(configured: str = "") -> str:
    candidatos = [
        configured or None,
        os.environ.get("MINIZINC_BIN") or None,
        os.environ.get("MINIZINC") or None,
        shutil.which("minizinc"),
        r"C:\Program Files\MiniZinc\minizinc.exe",
        "/Applications/MiniZincIDE.app/Contents/Resources/minizinc",
        "/opt/minizinc/bin/minizinc",
        "/snap/bin/minizinc",
    ]
    for candidato in candidatos:
        if candidato and Path(candidato).is_file():
            return str(candidato)
    # As last resort allow bare command name resolved by PATH at runtime.
    if shutil.which("minizinc"):
        return "minizinc"
    raise MinPolRuntimeError(
        "No se encontró MiniZinc. Instálelo, agréguelo al PATH o defina MINIZINC_BIN."
    )


def polarizacion(p: list[int], v: list[float]) -> tuple[float, float]:
    """Pol(p, v) con la mediana ponderada de la población."""
    n = sum(p)
    if n <= 0:
        return 0.0, 0.0
    acumulado = 0
    mediana = 0.0
    for valor, personas in sorted(zip(v, p)):
        acumulado += personas
        if 2 * acumulado >= n:
            mediana = float(valor)
            break
    return sum(k * abs(val - mediana) for k, val in zip(p, v)), mediana


def verificar(d: dict[str, Any], x: list[list[int]]) -> dict[str, Any]:
    """Recalcula la solución sin usar el modelo."""
    m, n, p = d["m"], d["n"], d["p"]
    movimientos: list[dict[str, Any]] = []
    q = list(p)
    costo = 0.0
    pasos = 0
    for i in range(m):
        for j in range(m):
            k = int(x[i][j])
            if not k:
                continue
            unitario = d["c"][i][j] * (1 + p[i] / n) + (d["ce"][j] if p[j] == 0 else 0.0)
            movimientos.append(
                dict(
                    desde=i + 1,
                    hacia=j + 1,
                    personas=k,
                    costo=unitario * k,
                    movs=abs(j - i) * k,
                )
            )
            costo += unitario * k
            pasos += abs(j - i) * k
            q[i] -= k
            q[j] += k
    pol, mediana = polarizacion(q, d["v"])
    pol0, mediana0 = polarizacion(p, d["v"])
    chequeos = [
        ("Costo total <= ct", costo <= d["ct"] + TOL * max(1.0, abs(d["ct"]))),
        ("Movimientos <= maxM", pasos <= d["maxM"]),
        ("Nadie sale de más", all(sum(int(x[i][j]) for j in range(m)) <= p[i] for i in range(m))),
        ("Sin movimientos i -> i", all(int(x[i][i]) == 0 for i in range(m))),
        ("Población conservada", sum(q) == n and min(q) >= 0),
    ]
    return dict(
        movimientos=movimientos,
        q=q,
        costo=costo,
        pasos=pasos,
        pol=pol,
        mediana=mediana,
        pol_inicial=pol0,
        mediana_inicial=mediana0,
        chequeos=[dict(nombre=a, ok=b) for a, b in chequeos],
    )


def resolver(
    d: dict[str, Any],
    solver: str = "highs",
    limite: int = 60,
    *,
    model_path: str | Path,
    dzn_path: str | Path,
    minizinc_bin: str = "",
    timeout_grace: int = 30,
) -> dict[str, Any]:
    if solver not in SOLVERS:
        raise MinPolError("Solver no soportado")
    limite = max(1, min(int(limite), 3600))
    model_path = Path(model_path)
    dzn_path = Path(dzn_path)
    if not model_path.is_file():
        raise MinPolRuntimeError(f"No se encontró el modelo MiniZinc en: {model_path}")

    texto = a_dzn(d)
    dzn_path.parent.mkdir(parents=True, exist_ok=True)
    dzn_path.write_text(texto, encoding="utf-8")

    orden = [
        buscar_minizinc(minizinc_bin),
        "--solver",
        solver,
        "--output-mode",
        "json",
        "-s",
        "--time-limit",
        str(limite * 1000),
        str(model_path),
        str(dzn_path),
    ]
    inicio = time.time()
    try:
        r = subprocess.run(  # noqa: S603 - command is a fixed list, no shell
            orden,
            capture_output=True,
            text=True,
            timeout=limite + timeout_grace,
            check=False,
        )
    except FileNotFoundError as exc:
        raise MinPolRuntimeError(
            "No se pudo ejecutar MiniZinc. Verifique la instalación o MINIZINC_BIN."
        ) from exc
    except subprocess.TimeoutExpired as exc:
        raise MinPolRuntimeError(f"El solver no respondió en {limite} s") from exc
    segundos = time.time() - inicio

    soluciones = re.findall(r"^\{.*?^\}\s*^----------", r.stdout, re.S | re.M)
    if not soluciones:
        if "UNSATISFIABLE" in r.stdout:
            raise MinPolRuntimeError("El modelo no tiene solución factible con estos datos")
        detalle = (r.stderr or r.stdout).strip()
        detalle = detalle[-1500:] if detalle else "Sin solución en el tiempo límite"
        raise MinPolRuntimeError(detalle)

    sol = json.loads(soluciones[-1].rsplit("----------", 1)[0])
    nodos = re.findall(r"%%%mzn-stat: nodes=(\d+)", r.stdout)
    res = verificar(d, sol["x"])
    res.update(
        x=sol["x"],
        optimo="==========" in r.stdout,
        segundos=segundos,
        nodos=int(nodos[-1]) if nodos else None,
        solver=solver,
        dzn=texto,
        salida=r.stdout.strip(),
    )
    return res


def list_examples(examples_dir: str | Path) -> list[str]:
    path = Path(examples_dir)
    if not path.is_dir():
        return []
    return sorted(
        f.name for f in path.iterdir() if f.is_file() and f.suffix.lower() in (".mpl", ".dzn")
    )


def safe_example_path(examples_dir: str | Path, name: str) -> Path:
    # Reject path separators and traversal; only allow plain file names.
    if not name or name != Path(name).name or name in {".", ".."}:
        raise MinPolError("Nombre de ejemplo no válido")
    if "/" in name or "\\" in name:
        raise MinPolError("Nombre de ejemplo no válido")
    base = Path(examples_dir).resolve()
    path = (base / name).resolve()
    if path.parent != base:
        raise MinPolError("Nombre de ejemplo no válido")
    if not path.is_file():
        raise MinPolError(f"No se encontró el ejemplo: {name}")
    if path.suffix.lower() not in (".mpl", ".dzn"):
        raise MinPolError("El ejemplo debe ser .mpl o .dzn")
    return path


def read_example(examples_dir: str | Path, name: str) -> dict[str, Any]:
    path = safe_example_path(examples_dir, name)
    data = leer(path.read_text(encoding="utf-8"), path.name)
    data["nombre"] = path.name
    return data
