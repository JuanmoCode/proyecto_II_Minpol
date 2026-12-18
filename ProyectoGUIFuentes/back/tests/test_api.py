from __future__ import annotations

import io
from pathlib import Path

from fastapi.testclient import TestClient

from app.main import app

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

client = TestClient(app)


def test_health():
    r = client.get("/api/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok"
    assert "minizinc" in body
    assert "model" in body


def test_examples_list_contains_seed_data():
    r = client.get("/api/examples")
    assert r.status_code == 200
    names = r.json()
    assert "ejemplo_enunciado.mpl" in names
    assert "prueba_n100_m5.dzn" in names


def test_get_example():
    r = client.get("/api/examples/ejemplo_enunciado.mpl")
    assert r.status_code == 200
    body = r.json()
    assert body["n"] == 20
    assert body["m"] == 5


def test_get_example_rejects_traversal():
    # /api/examples/../x is normalized by the HTTP stack (safe by routing), but our handler must also be safe.
    r = client.get("/api/examples/%2e%2e%2fProyecto.mzn")
    assert r.status_code in (400, 404)
    # A name that reaches the handler but tries traversal.
    r2 = client.get("/api/examples/..%2e.mpl")
    assert r2.status_code in (400, 404)


def test_parse_mpl():
    text = (EXAMPLES / "ejemplo_enunciado.mpl").read_text(encoding="utf-8")
    r = client.post("/api/parse", json={"nombre": "ejemplo_enunciado.mpl", "texto": text})
    assert r.status_code == 200
    body = r.json()
    assert body["n"] == 20
    assert sum(body["p"]) == 20


def test_parse_invalid_reports_spanish_error():
    r = client.post("/api/parse", json={"nombre": "malo.mpl", "texto": "1\n2\nsolo"})
    assert r.status_code == 400
    assert "detail" in r.json()
    assert "incompleto" in r.json()["detail"].lower() or "esperan" in r.json()["detail"].lower()


def test_solve_rejects_bad_solver_payload():
    text = (EXAMPLES / "ejemplo_enunciado.mpl").read_text(encoding="utf-8")
    parsed = client.post("/api/parse", json={"nombre": "x.mpl", "texto": text}).json()
    # Remove optional fields not part of ProblemData
    datos = {k: v for k, v in parsed.items() if k in {"n","m","p","v","ce","c","ct","maxM"}}
    r = client.post("/api/solve", json={"datos": datos, "solver": "nope", "limite": 10})
    # service validates solver -> 400
    assert r.status_code == 400
    assert "solver" in r.json()["detail"].lower()
