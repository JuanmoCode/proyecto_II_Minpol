from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path


def _bool(name: str, default: bool) -> bool:
    val = os.environ.get(name)
    if val is None:
        return default
    return val.strip().lower() in {"1", "true", "yes", "on"}


def _int(name: str, default: int) -> int:
    val = os.environ.get(name)
    if val is None or val.strip() == "":
        return default
    return int(val)


def _float(name: str, default: float) -> float:
    val = os.environ.get(name)
    if val is None or val.strip() == "":
        return default
    return float(val)


def _find_repo_root() -> Path:
    here = Path(__file__).resolve()
    for parent in here.parents:
        if (parent / "Proyecto.mzn").is_file() and (parent / "DatosProyecto").is_dir():
            return parent
    # Container layout: /app/app/core/config.py -> /app
    for parent in here.parents:
        if (parent / "project" / "Proyecto.mzn").is_file():
            return parent
    # Fallback to cwd
    return Path.cwd()


REPO_ROOT = _find_repo_root()
DEFAULT_MODEL = Path(os.environ.get("MODEL_PATH", str(REPO_ROOT / "Proyecto.mzn")))
DEFAULT_EXAMPLES = Path(os.environ.get("EXAMPLES_DIR", str(REPO_ROOT / "DatosProyecto")))


@dataclass(frozen=True)
class Settings:
    cors_origins: list[str] = field(
        default_factory=lambda: [
            o.strip()
            for o in os.environ.get(
                "CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173"
            ).split(",")
            if o.strip()
        ]
    )
    minizinc_bin: str = os.environ.get("MINIZINC_BIN", "")
    model_path: Path = DEFAULT_MODEL
    examples_dir: Path = DEFAULT_EXAMPLES
    write_root_dzn: bool = _bool("WRITE_ROOT_DZN", True)
    root_dzn_path: Path = REPO_ROOT / "DatosProyecto.dzn"
    max_upload_bytes: int = _int("MAX_UPLOAD_BYTES", 5_000_000)
    max_m: int = _int("MAX_M", 60)
    max_n: int = _int("MAX_N", 100_000)
    max_solver_seconds: int = _int("MAX_SOLVER_SECONDS", 300)
    max_concurrent_solves: int = _int("MAX_CONCURRENT_SOLVES", 2)
    default_solver_seconds: int = _int("DEFAULT_SOLVER_SECONDS", 60)


def get_settings() -> Settings:
    # Read env at call time so tests can override.
    return Settings()
