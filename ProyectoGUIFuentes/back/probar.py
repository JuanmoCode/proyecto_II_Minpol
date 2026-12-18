"""Ejecuta todas las pruebas de una carpeta.
Uso: python probar.py [carpeta] [--solver highs] [--limite 60]
"""
from __future__ import annotations

import argparse
import csv
import sys
from pathlib import Path

# Permite ejecutar el script directamente desde ProyectoGUIFuentes/back
HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

from app.services import minpol_service  # noqa: E402
from app.core.config import REPO_ROOT, DEFAULT_EXAMPLES, DEFAULT_MODEL  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description="Pruebas por lote para MinPol")
    parser.add_argument("carpeta", nargs="?", default=str(DEFAULT_EXAMPLES))
    parser.add_argument("--solver", default="highs", choices=minpol_service.SOLVERS)
    parser.add_argument("--limite", type=int, default=60)
    parser.add_argument("--modelo", default=str(DEFAULT_MODEL))
    parser.add_argument("--salida", default=str(REPO_ROOT / "resultados_pruebas.csv"))
    args = parser.parse_args()

    campos = [
        "instancia",
        "n",
        "m",
        "pol_inicial",
        "pol",
        "costo",
        "ct",
        "movs",
        "maxM",
        "optimo",
        "nodos",
        "segundos",
        "verificado",
    ]
    filas: list[dict[str, object]] = []
    carpeta = Path(args.carpeta)
    temporal = REPO_ROOT / "_prueba.dzn"

    for ruta in sorted(carpeta.iterdir()):
        if ruta.suffix.lower() not in (".mpl", ".dzn"):
            continue
        try:
            datos = minpol_service.leer(ruta.read_text(encoding="utf-8"), ruta.name)
            resultado = minpol_service.resolver(
                datos,
                args.solver,
                args.limite,
                model_path=args.modelo,
                dzn_path=temporal,
            )
            fila = dict(
                instancia=ruta.name,
                n=datos["n"],
                m=datos["m"],
                pol_inicial=round(resultado["pol_inicial"], 4),
                pol=round(resultado["pol"], 4),
                costo=round(resultado["costo"], 4),
                ct=datos["ct"],
                movs=resultado["pasos"],
                maxM=datos["maxM"],
                optimo="sí" if resultado["optimo"] else "no probado",
                nodos=resultado["nodos"],
                segundos=round(resultado["segundos"], 3),
                verificado="OK" if all(c["ok"] for c in resultado["chequeos"]) else "FALLA",
            )
        except (minpol_service.MinPolError, minpol_service.MinPolRuntimeError, OSError) as exc:
            fila = dict(instancia=ruta.name, verificado=f"ERROR: {exc}")
        filas.append(fila)
        print("  ".join(f"{k}={v}" for k, v in fila.items()))

    temporal.unlink(missing_ok=True)

    salida = Path(args.salida)
    with salida.open("w", newline="", encoding="utf-8-sig") as archivo:
        writer = csv.DictWriter(archivo, campos)
        writer.writeheader()
        writer.writerows(filas)
    print(f"\nTabla guardada en {salida}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
