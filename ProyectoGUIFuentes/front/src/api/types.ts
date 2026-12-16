export interface ProblemData {
  n: number
  m: number
  p: number[]
  v: number[]
  ce: number[]
  c: number[][]
  ct: number
  maxM: number
}

export interface ExampleData extends ProblemData {
  nombre?: string | null
}

export interface ParseRequest {
  nombre: string
  texto: string
}

export interface SolveRequest {
  datos: ProblemData
  solver: SolverId
  limite: number
}

export type SolverId = 'highs' | 'coin-bc' | 'cp-sat' | 'gecode'

export interface CheckItem {
  nombre: string
  ok: boolean
}

export interface Movement {
  desde: number
  hacia: number
  personas: number
  costo: number
  movs: number
}

export interface SolveResponse {
  movimientos: Movement[]
  q: number[]
  costo: number
  pasos: number
  pol: number
  mediana: number
  pol_inicial: number
  mediana_inicial: number
  chequeos: CheckItem[]
  x: number[][]
  optimo: boolean
  segundos: number
  nodos: number | null
  solver: string
  dzn: string
  salida: string
}

export interface HealthResponse {
  status: string
  minizinc: boolean
  model: boolean
}
