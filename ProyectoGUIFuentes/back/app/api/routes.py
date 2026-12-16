from __future__ import annotations

import asyncio
import shutil
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any

from fastapi import APIRouter, HTTPException, Request

from app.core.config import get_settings
from app.schemas import ExampleData, HealthResponse, ParseRequest, SolveRequest, SolveResponse
from app.services import minpol_service

router = APIRouter(prefix="/api")

# Simple in-process limit for concurrent solves.
_solve_semaphore: asyncio.Semaphore | None = None
_solve_semaphore_size: int | None = None


def _get_semaphore(limit: int) -> asyncio.Semaphore:
    global _solve_semaphore, _solve_semaphore_size
    if _solve_semaphore is None or _solve_semaphore_size != limit:
        _solve_semaphore = asyncio.Semaphore(max(1, limit))
        _solve_semaphore_size = limit
    return _solve_semaphore


def _http_error(exc: Exception) -> HTTPException:
    if isinstance(exc, minpol_service.MinPolError):
        return HTTPException(status_code=400, detail=str(exc))
    if isinstance(exc, minpol_service.MinPolRuntimeError):
        detail = str(exc)
        status = 503 if "MiniZinc" in detail else 422
        return HTTPException(status_code=status, detail=detail)
    return HTTPException(status_code=500, detail="Error interno del servidor")


@router.get("/health", response_model=HealthResponse)
def health() -> HealthResponse:
    settings = get_settings()
    try:
        minpol_service.buscar_minizinc(settings.minizinc_bin)
        minizinc_ok = True
    except Exception:
        minizinc_ok = False
    return HealthResponse(status="ok", minizinc=minizinc_ok, model=settings.model_path.is_file())


@router.get("/examples", response_model=list[str])
def list_examples() -> list[str]:
    settings = get_settings()
    return minpol_service.list_examples(settings.examples_dir)


@router.get("/examples/{name}", response_model=ExampleData)
def get_example(name: str) -> dict[str, Any]:
    settings = get_settings()
    try:
        return minpol_service.read_example(settings.examples_dir, name)
    except Exception as exc:
        raise _http_error(exc) from exc


@router.post("/parse", response_model=ExampleData)
async def parse_payload(request: Request, payload: ParseRequest) -> dict[str, Any]:
    settings = get_settings()
    raw = await request.body()
    if len(raw) > settings.max_upload_bytes:
        raise HTTPException(
            status_code=413,
            detail=f"El archivo es demasiado grande (máximo {settings.max_upload_bytes} bytes).",
        )
    # Also guard against large decoded text fields.
    if len(payload.texto.encode("utf-8", errors="ignore")) > settings.max_upload_bytes:
        raise HTTPException(
            status_code=413,
            detail=f"El archivo es demasiado grande (máximo {settings.max_upload_bytes} bytes).",
        )
    try:
        data = minpol_service.leer(payload.texto, payload.nombre)
        data = minpol_service.validar(data, max_m=settings.max_m, max_n=settings.max_n)
        return data
    except Exception as exc:
        raise _http_error(exc) from exc


def _solve_sync(payload: SolveRequest) -> dict[str, Any]:
    settings = get_settings()
    data = minpol_service.validar(payload.datos.model_dump(), max_m=settings.max_m, max_n=settings.max_n)
    limite = min(int(payload.limite), int(settings.max_solver_seconds))

    with TemporaryDirectory(prefix="minpol-") as tmp:
        dzn_path = Path(tmp) / "DatosProyecto.dzn"
        result = minpol_service.resolver(
            data,
            solver=payload.solver,
            limite=limite,
            model_path=settings.model_path,
            dzn_path=dzn_path,
            minizinc_bin=settings.minizinc_bin,
        )
        # En local (o cuando se configure) dejar copia en la raíz del repo.
        if settings.write_root_dzn:
            try:
                settings.root_dzn_path.write_text(result["dzn"], encoding="utf-8")
            except OSError:
                # No romper la respuesta si no se puede escribir la copia.
                pass
        return result


@router.post("/solve", response_model=SolveResponse)
async def solve(payload: SolveRequest) -> dict[str, Any]:
    settings = get_settings()
    semaphore = _get_semaphore(settings.max_concurrent_solves)
    try:
        await asyncio.wait_for(semaphore.acquire(), timeout=5)
    except asyncio.TimeoutError as exc:
        raise HTTPException(
            status_code=429,
            detail="El servidor está ocupado ejecutando otras solicitudes. Intente de nuevo en unos segundos.",
        ) from exc
    try:
        return await asyncio.to_thread(_solve_sync, payload)
    except HTTPException:
        raise
    except Exception as exc:
        raise _http_error(exc) from exc
    finally:
        semaphore.release()
