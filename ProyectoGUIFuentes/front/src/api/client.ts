import type { ExampleData, HealthResponse, ParseRequest, SolveRequest, SolveResponse } from './types'

const RAW_BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:8000'
const BASE = RAW_BASE.replace(/\/$/, '')

export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${BASE}${path}`, init)
  } catch {
    throw new ApiError(
      'No se pudo conectar con el servidor. Verifique que el backend esté en ejecución o espere si está iniciando.',
      0,
    )
  }

  const contentType = res.headers.get('content-type') ?? ''
  const isJson = contentType.includes('application/json')
  const body: unknown = isJson ? await res.json().catch(() => null) : await res.text().catch(() => null)

  if (!res.ok) {
    let detail = `Error del servidor (${res.status}).`
    if (body && typeof body === 'object' && 'detail' in body) {
      const d = (body as { detail: unknown }).detail
      if (typeof d === 'string') detail = d
      else if (Array.isArray(d)) detail = d.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join('; ')
    } else if (typeof body === 'string' && body.trim()) {
      detail = body
    }
    throw new ApiError(detail, res.status)
  }
  return body as T
}

export function getHealth(): Promise<HealthResponse> {
  return request<HealthResponse>('/api/health')
}

export function getExamples(): Promise<string[]> {
  return request<string[]>('/api/examples')
}

export function getExample(name: string): Promise<ExampleData> {
  return request<ExampleData>(`/api/examples/${encodeURIComponent(name)}`)
}

export function parseInput(payload: ParseRequest): Promise<ExampleData> {
  return request<ExampleData>('/api/parse', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
}

export function solve(payload: SolveRequest): Promise<SolveResponse> {
  return request<SolveResponse>('/api/solve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
}

export interface HealthWaitResult {
  ok: boolean
  message: string
}

/**
 * Poll /api/health to handle Render free-tier cold starts.
 */
export async function waitForHealth(opts?: {
  timeoutMs?: number
  intervalMs?: number
  onWaiting?: () => void
}): Promise<HealthWaitResult> {
  const timeoutMs = opts?.timeoutMs ?? 90000
  const intervalMs = opts?.intervalMs ?? 4000
  const started = Date.now()
  let notified = false

  while (Date.now() - started < timeoutMs) {
    try {
      const h = await getHealth()
      if (h.status === 'ok') {
        if (!h.model) return { ok: false, message: 'El servidor está activo, pero no encuentra Proyecto.mzn.' }
        if (!h.minizinc) return { ok: false, message: 'El servidor está activo, pero MiniZinc no está disponible.' }
        return { ok: true, message: 'Servidor listo.' }
      }
    } catch {
      if (!notified) {
        notified = true
        opts?.onWaiting?.()
      }
    }
    await new Promise((r) => setTimeout(r, intervalMs))
  }
  return {
    ok: false,
    message: 'El servidor tardó demasiado en responder. Intente de nuevo en un momento.',
  }
}
