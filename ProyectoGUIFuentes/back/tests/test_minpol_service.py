from __future__ import annotations

import os
import shutil
from pathlib import Path

import pytest

from app.services import minpol_service

def _find_repo_root() -> Path:
    here = Path(__file__).resolve()
    for parent in here.parents:
        if (parent / 'Proyecto.mzn').is_file() and (parent / 'DatosProyecto').is_dir():
            return parent
        if (parent / 'project' / 'Proyecto.mzn').is_file():
            return parent / 'project'
    return Path.cwd()

REPO_ROOT = _find_repo_root()
EXAMPLES = REPO_ROOT / "DatosProyecto"
MODEL = REPO_ROOT / "Proyecto.mzn"


def test_leer_mpl_ejemplo_enunciado():
    data = minpol_service.leer((EXAMPLES / "ejemplo_enunciado.mpl").read_text(encoding="utf-8"), "ejemplo_enunciado.mpl")
    assert data["n"] == 20
    assert data["m"] == 5
    assert data["p"] == [12, 4, 0, 4, 0]
    assert data["v"] == [0.0, 0.25, 0.5, 0.75, 1.0]
    assert data["ct"] == 20.0
    assert data["maxM"] == 18
    assert len(data["c"]) == 5
    assert data["c"][0] == [0.0, 2.0, 4.0, 5.0, 7.0]


def test_leer_dzn_prueba():
    data = minpol_service.leer((EXAMPLES / "prueba_n100_m5.dzn").read_text(encoding="utf-8"), "prueba_n100_m5.dzn")
    assert data["n"] == 100
    assert data["m"] == 5
    assert sum(data["p"]) == 100
    assert data["maxM"] == 1000


def test_mpl_incompleto():
    with pytest.raises(minpol_service.MinPolError):
        minpol_service.leer("20\n5\n1,2,3\n", "malo.mpl")


def test_validacion_suma_p():
    bad = dict(n=10, m=2, p=[1, 2], v=[0, 1], ce=[0, 0], c=[[0, 1], [1, 0]], ct=1, maxM=1)
    with pytest.raises(minpol_service.MinPolError, match="sumar n"):
        minpol_service.validar(bad)


def test_validacion_v_fuera_de_rango():
    bad = dict(n=2, m=2, p=[1, 1], v=[0, 2], ce=[0, 0], c=[[0, 1], [1, 0]], ct=1, maxM=1)
    with pytest.raises(minpol_service.MinPolError, match=r"\[0, 1\]"):
        minpol_service.validar(bad)


def test_validacion_negativos():
    bad = dict(n=2, m=2, p=[1, 1], v=[0, 1], ce=[-1, 0], c=[[0, 1], [1, 0]], ct=1, maxM=1)
    with pytest.raises(minpol_service.MinPolError, match="negativos"):
        minpol_service.validar(bad)


def test_safe_example_path_rejects_traversal(tmp_path: Path):
    (tmp_path / "ok.mpl").write_text((EXAMPLES / "ejemplo_enunciado.mpl").read_text(encoding="utf-8"), encoding="utf-8")
    assert minpol_service.safe_example_path(tmp_path, "ok.mpl").name == "ok.mpl"
    with pytest.raises(minpol_service.MinPolError):
        minpol_service.safe_example_path(tmp_path, "../x.mpl")
    with pytest.raises(minpol_service.MinPolError):
        minpol_service.safe_example_path(tmp_path, "/etc/passwd")
    with pytest.raises(minpol_service.MinPolError):
        minpol_service.safe_example_path(tmp_path, "nope.mpl")


def test_a_dzn_roundtrip():
    data = minpol_service.leer((EXAMPLES / "ejemplo_enunciado.mpl").read_text(encoding="utf-8"), "ejemplo_enunciado.mpl")
    dzn = minpol_service.a_dzn(data)
    data2 = minpol_service.leer_dzn(dzn)
    assert data2 == data


def _minizinc_available() -> bool:
    return bool(
        shutil.which(os.environ.get("MINIZINC_BIN", "") or "minizinc")
        or shutil.which("minizinc")
        or os.environ.get("MINIZINC")
    )


@pytest.mark.skipif(not _minizinc_available(), reason="MiniZinc no está instalado en el entorno")
def test_resolver_ejemplo_enunciado(tmp_path: Path):
    data = minpol_service.leer((EXAMPLES / "ejemplo_enunciado.mpl").read_text(encoding="utf-8"), "ejemplo_enunciado.mpl")
    res = minpol_service.resolver(data, solver="highs", limite=60, model_path=MODEL, dzn_path=tmp_path / "DatosProyecto.dzn")
    assert res["pol_inicial"] == pytest.approx(4.0)
    assert res["pol"] == pytest.approx(0.5)
    assert all(c["ok"] for c in res["chequeos"])


@pytest.mark.skipif(not _minizinc_available(), reason="MiniZinc no está instalado en el entorno")
def test_resolver_prueba_n100_m5(tmp_path: Path):
    data = minpol_service.leer((EXAMPLES / "prueba_n100_m5.dzn").read_text(encoding="utf-8"), "prueba_n100_m5.dzn")
    res = minpol_service.resolver(data, solver="highs", limite=120, model_path=MODEL, dzn_path=tmp_path / "DatosProyecto.dzn")
    assert res["pol_inicial"] == pytest.approx(50.0)
    assert res["pol"] == pytest.approx(0.0)
    assert all(c["ok"] for c in res["chequeos"])
