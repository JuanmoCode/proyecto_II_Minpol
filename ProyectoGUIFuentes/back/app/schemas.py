from __future__ import annotations

from typing import Any

from pydantic import BaseModel, ConfigDict, Field


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ProblemData(StrictModel):
    n: int = Field(..., ge=0)
    m: int = Field(..., ge=1)
    p: list[int]
    v: list[float]
    ce: list[float]
    c: list[list[float]]
    ct: float = Field(..., ge=0)
    maxM: int = Field(..., ge=0)


class ParseRequest(StrictModel):
    nombre: str = ""
    texto: str = Field(..., min_length=1)


class SolveRequest(StrictModel):
    datos: ProblemData
    solver: str = "highs"
    limite: int = Field(default=60, ge=1, le=3600)


class CheckItem(StrictModel):
    nombre: str
    ok: bool


class Movement(StrictModel):
    desde: int
    hacia: int
    personas: int
    costo: float
    movs: int


class SolveResponse(StrictModel):
    movimientos: list[Movement]
    q: list[int]
    costo: float
    pasos: int
    pol: float
    mediana: float
    pol_inicial: float
    mediana_inicial: float
    chequeos: list[CheckItem]
    x: list[list[int]]
    optimo: bool
    segundos: float
    nodos: int | None = None
    solver: str
    dzn: str
    salida: str


class ExampleData(ProblemData):
    nombre: str | None = None


class HealthResponse(StrictModel):
    status: str
    minizinc: bool
    model: bool


class ErrorResponse(StrictModel):
    detail: str
