import { useEffect, useMemo, useRef, useState } from 'react'
import { getExamples, getExample, parseInput, solve, waitForHealth, ApiError } from './api/client'
import type { ExampleData, ProblemData, SolveResponse, SolverId } from './api/types'

const DEFAULT_DATA: ProblemData = {
  n: 20,
  m: 5,
  p: [12, 4, 0, 4, 0],
  v: [0, 0.25, 0.5, 0.75, 1],
  ce: [1, 2, 1, 1, 3],
  c: [
    [0, 2, 4, 5, 7],
    [1, 0, 3, 4, 6],
    [3, 2, 0, 2, 4],
    [4, 2, 1, 0, 2],
    [8, 5, 3, 2, 0],
  ],
  ct: 20,
  maxM: 18,
}

type LoadState = 'idle' | 'loading' | 'ready' | 'error'
type SolveState = 'idle' | 'running' | 'done' | 'error'

const RESULT_SECTIONS = [
  { id: 'resumen', label: 'Resumen' },
  { id: 'distribucion', label: 'Distribución' },
  { id: 'movimientos', label: 'Movimientos' },
  { id: 'detalle', label: 'Detalle' },
] as const
type ResultSectionId = (typeof RESULT_SECTIONS)[number]['id']

function toProblemData(d: ExampleData | ProblemData): ProblemData {
  return { n: d.n, m: d.m, p: [...d.p], v: [...d.v], ce: [...d.ce], c: d.c.map((r) => [...r]), ct: d.ct, maxM: d.maxM }
}

function num(v: number): string {
  if (!Number.isFinite(v)) return String(v)
  const rounded = Math.round(v * 1000) / 1000
  return String(rounded)
}

function sum(arr: number[]): number {
  return arr.reduce((a, b) => a + b, 0)
}

function cloneData(d: ProblemData): ProblemData {
  return { ...d, p: [...d.p], v: [...d.v], ce: [...d.ce], c: d.c.map((r) => [...r]) }
}

function resizeM(d: ProblemData, newM: number): ProblemData {
  const m = Math.max(1, Math.min(60, Math.trunc(newM)))
  const resizeArr = (arr: number[], fill: (i: number) => number) =>
    Array.from({ length: m }, (_, i) => (i < arr.length ? arr[i] : fill(i)))
  const p = resizeArr(d.p, () => 0)
  const v = resizeArr(d.v, () => 0)
  const ce = resizeArr(d.ce, () => 0)
  const c = Array.from({ length: m }, (_, i) =>
    Array.from({ length: m }, (_, j) => {
      if (i < d.c.length && j < (d.c[i]?.length ?? 0)) return d.c[i][j]
      return i === j ? 0 : 1
    }),
  )
  return { ...d, m, p, v, ce, c }
}

function downloadText(name: string, content: string) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

function scrollToId(id: string) {
  const el = document.getElementById(id)
  if (!el) return
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  el.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' })
  // Move focus after scroll so keyboard/screen-reader users land on the section.
  window.setTimeout(() => {
    el.focus({ preventScroll: true })
  }, reduced ? 0 : 250)
}

export default function App() {
  const [data, setData] = useState<ProblemData>(() => cloneData(DEFAULT_DATA))
  const [examples, setExamples] = useState<string[]>([])
  const [selectedExample, setSelectedExample] = useState('')
  const [solver, setSolver] = useState<SolverId>('highs')
  const [limite, setLimite] = useState(60)

  const [serverState, setServerState] = useState<LoadState>('idle')
  const [serverMsg, setServerMsg] = useState('Comprobando conexión con el servidor...')
  const [solveState, setSolveState] = useState<SolveState>('idle')
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<SolveResponse | null>(null)
  const [stale, setStale] = useState(false)
  const [activeResult, setActiveResult] = useState<ResultSectionId>('resumen')
  const [statusMsg, setStatusMsg] = useState('')

  const resultRef = useRef<HTMLElement | null>(null)
  const pendingScrollRef = useRef(false)

  const pSum = useMemo(() => sum(data.p.map((x) => Number(x) || 0)), [data.p])
  const pMismatch = pSum !== Number(data.n)

  // Health check on load (handles Render cold start)
  useEffect(() => {
    let cancelled = false
    setServerState('loading')
    setServerMsg('Comprobando conexión con el servidor...')
    void waitForHealth({
      timeoutMs: 90000,
      intervalMs: 4000,
      onWaiting: () => {
        if (!cancelled) setServerMsg('Iniciando servidor, puede tardar un minuto...')
      },
    }).then((r) => {
      if (cancelled) return
      if (r.ok) {
        setServerState('ready')
        setServerMsg('Servidor listo.')
      } else {
        setServerState('error')
        setServerMsg(r.message)
      }
    })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (serverState !== 'ready') return
    void getExamples()
      .then(setExamples)
      .catch(() => {
        /* ejemplos no críticos; el usuario puede cargar archivo */
      })
  }, [serverState])

  // After solve completes, scroll to results and focus.
  useEffect(() => {
    if (!pendingScrollRef.current || solveState !== 'done' || !result) return
    pendingScrollRef.current = false
    scrollToId('resultados')
  }, [solveState, result])

  // Track active result section while scrolling.
  useEffect(() => {
    if (!result) return
    const ids = RESULT_SECTIONS.map((s) => s.id)
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0]
        if (visible?.target?.id && ids.includes(visible.target.id as ResultSectionId)) {
          setActiveResult(visible.target.id as ResultSectionId)
        }
      },
      { rootMargin: '-20% 0px -60% 0px', threshold: 0 },
    )
    for (const id of ids) {
      const el = document.getElementById(id)
      if (el) observer.observe(el)
    }
    return () => observer.disconnect()
  }, [result])

  function markDirty() {
    setError(null)
    if (result) setStale(true)
  }

  function updateScalar<K extends 'n' | 'ct' | 'maxM'>(key: K, value: number) {
    setData((prev) => ({ ...prev, [key]: value }))
    markDirty()
  }

  function updateM(value: number) {
    setData((prev) => resizeM(prev, value))
    markDirty()
  }

  function updateArray(key: 'p' | 'v' | 'ce', index: number, value: number) {
    setData((prev) => {
      const arr = [...prev[key]]
      arr[index] = value
      return { ...prev, [key]: arr }
    })
    markDirty()
  }

  function updateMatrix(i: number, j: number, value: number) {
    setData((prev) => {
      const c = prev.c.map((row) => [...row])
      c[i][j] = value
      return { ...prev, c }
    })
    markDirty()
  }

  async function loadFromFile(file: File) {
    setError(null)
    setStatusMsg(`Cargando archivo ${file.name}...`)
    try {
      const texto = await file.text()
      const parsed = await parseInput({ nombre: file.name, texto })
      setData(toProblemData(parsed))
      setSelectedExample('')
      setResult(null)
      setStale(false)
      setStatusMsg(`Archivo ${file.name} cargado.`)
      scrollToId('entrada')
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : 'No se pudo leer el archivo.'
      setError(msg)
      setStatusMsg('')
    }
  }

  async function loadExample(name: string) {
    setSelectedExample(name)
    if (!name) return
    setError(null)
    setStatusMsg(`Cargando ejemplo ${name}...`)
    try {
      const parsed = await getExample(name)
      setData(toProblemData(parsed))
      setResult(null)
      setStale(false)
      setStatusMsg(`Ejemplo ${name} cargado.`)
      scrollToId('entrada')
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : 'No se pudo cargar el ejemplo.'
      setError(msg)
      setStatusMsg('')
    }
  }

  async function onSolve() {
    setError(null)
    setSolveState('running')
    setStale(false)
    setStatusMsg('Ejecutando el modelo. Esto puede tardar unos segundos...')
    pendingScrollRef.current = true
    try {
      const payload = { datos: data, solver, limite }
      const res = await solve(payload)
      setResult(res)
      setSolveState('done')
      setActiveResult('resumen')
      setStatusMsg(res.optimo ? 'Ejecución terminada: se encontró un óptimo.' : 'Ejecución terminada: se encontró una solución (óptimo no probado).')
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : 'Ocurrió un error al ejecutar.'
      setError(msg)
      setSolveState('error')
      setStatusMsg('')
      pendingScrollRef.current = false
    }
  }

  const canSolve = solveState !== 'running' && serverState !== 'loading'

  return (
    <div className="app">
      <a className="skip-link" href="#contenido">Saltar al contenido</a>
      <Header
        solveState={solveState}
        hasResult={!!result}
        stale={stale}
        onGo={(id) => scrollToId(id)}
      />

      <div className="status-live sr-only" aria-live="polite" aria-atomic="true">{statusMsg}</div>

      <main id="contenido" className="main">
        <div className="layout">
          <div className="col-left">
            <section id="entrada" className="card section-block" aria-labelledby="entrada-title" tabIndex={-1}>
              <h2 id="entrada-title" className="section-title">1. Datos de entrada</h2>

              {serverState === 'loading' && (
                <div className="notice info" role="status" aria-live="polite">
                  <span className="spinner" aria-hidden="true" />
                  <span>{serverMsg}</span>
                </div>
              )}
              {serverState === 'error' && (
                <div className="notice error" role="alert">
                  <strong>No se pudo conectar al servidor.</strong> {serverMsg}
                </div>
              )}

              <FilePicker onFile={loadFromFile} />

              <div className="fields-grid">
                <label className="field">
                  <span className="field-label">Ejemplo de DatosProyecto</span>
                  <select
                    value={selectedExample}
                    onChange={(e) => void loadExample(e.target.value)}
                    aria-label="Seleccionar ejemplo"
                  >
                    <option value="">Elegir...</option>
                    {examples.map((name) => (
                      <option key={name} value={name}>{name}</option>
                    ))}
                  </select>
                </label>

                <label className="field">
                  <span className="field-label">n (personas)</span>
                  <input type="number" min={0} value={data.n}
                    onChange={(e) => updateScalar('n', Number(e.target.value))} />
                </label>

                <label className="field">
                  <span className="field-label">m (opiniones)</span>
                  <input type="number" min={1} max={60} value={data.m}
                    onChange={(e) => updateM(Number(e.target.value))} />
                </label>

                <label className="field">
                  <span className="field-label">ct (costo máx.)</span>
                  <input type="number" min={0} step="any" value={data.ct}
                    onChange={(e) => updateScalar('ct', Number(e.target.value))} />
                </label>

                <label className="field">
                  <span className="field-label">maxM (movimientos máx.)</span>
                  <input type="number" min={0} value={data.maxM}
                    onChange={(e) => updateScalar('maxM', Number(e.target.value))} />
                </label>
              </div>

              {pMismatch && (
                <div className="notice warn" role="status" aria-live="polite">
                  La suma de p es <strong className="tabnum">{pSum}</strong> y n es <strong className="tabnum">{data.n}</strong>. Deben coincidir para poder resolver.
                </div>
              )}

              <h3 className="subsection-title">Distribución por opinión (p, v, ce)</h3>
              <p className="help-text">La tabla se puede desplazar horizontalmente en pantallas pequeñas.</p>
              <div className="table-wrap" tabIndex={0} role="region" aria-label="Tabla de distribución por opinión" aria-describedby="dist-scroll-hint">
                <span id="dist-scroll-hint" className="sr-only">Use desplazamiento horizontal para ver todas las columnas.</span>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th scope="col" className="rowhead">Opinión</th>
                      {data.p.map((_, i) => <th key={i} scope="col" className="tabnum">{i + 1}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <th scope="row" className="rowhead">p (personas)</th>
                      {data.p.map((val, i) => (
                        <td key={i}>
                          <input className="cell-input" type="number" min={0} step={1} value={val}
                            aria-label={`p opinión ${i + 1}`}
                            onChange={(e) => updateArray('p', i, Number(e.target.value))} />
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <th scope="row" className="rowhead">v (valor)</th>
                      {data.v.map((val, i) => (
                        <td key={i}>
                          <input className="cell-input" type="number" min={0} max={1} step="any" value={val}
                            aria-label={`v opinión ${i + 1}`}
                            onChange={(e) => updateArray('v', i, Number(e.target.value))} />
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <th scope="row" className="rowhead">ce (costo extra)</th>
                      {data.ce.map((val, i) => (
                        <td key={i}>
                          <input className="cell-input" type="number" min={0} step="any" value={val}
                            aria-label={`ce opinión ${i + 1}`}
                            onChange={(e) => updateArray('ce', i, Number(e.target.value))} />
                        </td>
                      ))}
                    </tr>
                  </tbody>
                </table>
              </div>

              <h3 className="subsection-title">Matriz de costos c (fila: desde, columna: hacia)</h3>
              <p className="help-text">La tabla se puede desplazar horizontalmente.</p>
              <div className="table-wrap" tabIndex={0} role="region" aria-label="Matriz de costos c" aria-describedby="cost-scroll-hint">
                <span id="cost-scroll-hint" className="sr-only">Use desplazamiento horizontal para ver todas las columnas de la matriz.</span>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th scope="col" className="rowhead">Desde \ Hacia</th>
                      {data.c.map((_, j) => <th key={j} scope="col" className="tabnum">{j + 1}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {data.c.map((row, i) => (
                      <tr key={i}>
                        <th scope="row" className="rowhead tabnum">{i + 1}</th>
                        {row.map((val, j) => (
                          <td key={j}>
                            <input className="cell-input" type="number" min={0} step="any" value={val}
                              aria-label={`costo de opinión ${i + 1} a ${j + 1}`}
                              onChange={(e) => updateMatrix(i, j, Number(e.target.value))} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section id="ejecucion" className="card section-block" aria-labelledby="ejecucion-title" tabIndex={-1}>
              <h2 id="ejecucion-title" className="section-title">2. Ejecutar</h2>
              <p className="muted" style={{ marginTop: 0 }}>
                Se generará <code className="inline-code">DatosProyecto.dzn</code>, se ejecutará <code className="inline-code">Proyecto.mzn</code> y se mostrarán los resultados.
              </p>
              <div className="fields-grid fields-grid-2">
                <label className="field">
                  <span className="field-label">Solver</span>
                  <select value={solver} onChange={(e) => setSolver(e.target.value as SolverId)}>
                    <option value="highs">HiGHS</option>
                    <option value="coin-bc">COIN-BC</option>
                    <option value="cp-sat">CP-SAT</option>
                    <option value="gecode">Gecode</option>
                  </select>
                </label>
                <label className="field">
                  <span className="field-label">Tiempo límite (s)</span>
                  <input type="number" min={1} max={3600} value={limite}
                    onChange={(e) => setLimite(Number(e.target.value))} />
                </label>
              </div>

              {error && (
                <div className="notice error" role="alert" aria-live="assertive">
                  <strong>Error:</strong> {error}
                </div>
              )}

              <div className="solve-bar">
                <button type="button" className="btn-primary" onClick={() => void onSolve()} disabled={!canSolve}>
                  {solveState === 'running' ? 'Ejecutando Proyecto.mzn...' : 'Generar DatosProyecto.dzn y ejecutar'}
                </button>
                {result && solveState !== 'running' && (
                  <button type="button" className="btn-secondary" onClick={() => scrollToId('resultados')}>
                    Ver resultados ↓
                  </button>
                )}
              </div>
              {solveState === 'running' && (
                <div className="notice info" role="status" aria-live="polite" style={{ marginTop: 12 }}>
                  <span className="spinner" aria-hidden="true" />
                  <span>Ejecutando el solver. No cierre esta página.</span>
                </div>
              )}
            </section>
          </div>

          <div className="col-right">
            <section id="resultados" className="card section-block results-shell" aria-labelledby="resultados-title" tabIndex={-1} ref={resultRef}>
              <div className="results-header">
                <h2 id="resultados-title" className="section-title" style={{ marginBottom: 0 }}>3. Resultados</h2>
                {result && (
                  <span className={`badge ${result.optimo ? 'badge-ok' : 'badge-warn'}`}>
                    {result.optimo ? 'Óptimo' : 'Mejor solución encontrada'}
                  </span>
                )}
              </div>

              {stale && result && (
                <div className="notice warn" role="status" aria-live="polite">
                  Los datos cambiaron después de la última ejecución. Los resultados mostrados corresponden a la ejecución anterior.
                </div>
              )}

              {!result && solveState !== 'running' && (
                <div className="empty-state">
                  <p className="empty-title">Aún no hay resultados</p>
                  <p className="muted">Cargue un ejemplo o ingrese los datos, luego pulse <strong>Generar DatosProyecto.dzn y ejecutar</strong>. La solución aparecerá aquí.</p>
                  <button type="button" className="btn-secondary" onClick={() => scrollToId('entrada')}>Ir a los datos</button>
                </div>
              )}

              {solveState === 'running' && !result && (
                <div className="empty-state">
                  <p className="empty-title">Ejecutando...</p>
                  <p className="muted">El modelo se está resolviendo. Al terminar, la vista se moverá a esta sección.</p>
                </div>
              )}

              {result && (
                <>
                  <nav className="result-nav" aria-label="Secciones de resultados">
                    {RESULT_SECTIONS.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        className={`result-nav-btn ${activeResult === s.id ? 'active' : ''}`}
                        aria-current={activeResult === s.id ? 'true' : undefined}
                        onClick={() => {
                          setActiveResult(s.id)
                          scrollToId(s.id)
                        }}
                      >
                        {s.label}
                      </button>
                    ))}
                  </nav>

                  <div id="resumen" className="result-section" tabIndex={-1} aria-labelledby="resumen-title">
                    <h3 id="resumen-title" className="result-section-title">Resumen</h3>
                    <div className="kpis">
                      <div className="kpi">
                        <span className="kpi-label">Polarización final</span>
                        <span className="kpi-value tabnum">{num(result.pol)}</span>
                        <span className="kpi-meta">Antes: <span className="tabnum">{num(result.pol_inicial)}</span></span>
                      </div>
                      <div className="kpi">
                        <span className="kpi-label">Costo usado / ct</span>
                        <span className="kpi-value tabnum">{num(result.costo)} <span className="kpi-of">/ {num(data.ct)}</span></span>
                        <div className="bar" aria-hidden="true"><i style={{ width: `${data.ct > 0 ? Math.min(100, (100 * result.costo) / data.ct) : 0}%` }} /></div>
                        <span className="sr-only">{Math.round(data.ct > 0 ? (100 * result.costo) / data.ct : 0)}% del costo máximo</span>
                      </div>
                      <div className="kpi">
                        <span className="kpi-label">Movimientos / maxM</span>
                        <span className="kpi-value tabnum">{num(result.pasos)} <span className="kpi-of">/ {num(data.maxM)}</span></span>
                        <div className="bar" aria-hidden="true"><i style={{ width: `${data.maxM > 0 ? Math.min(100, (100 * result.pasos) / data.maxM) : 0}%` }} /></div>
                        <span className="sr-only">{Math.round(data.maxM > 0 ? (100 * result.pasos) / data.maxM : 0)}% de movimientos máximos</span>
                      </div>
                      <div className="kpi">
                        <span className="kpi-label">Mediana final</span>
                        <span className="kpi-value tabnum">{num(result.mediana)}</span>
                        <span className="kpi-meta">Antes: <span className="tabnum">{num(result.mediana_inicial)}</span></span>
                      </div>
                    </div>

                    <h4 className="subsection-title">Estado y verificación</h4>
                    <p className="muted" style={{ marginTop: 0 }}>
                      {result.optimo ? 'El solver reportó óptimo.' : 'El solver no probó óptimo dentro del límite; esta es la mejor solución encontrada.'}
                    </p>
                    <ul className="checks" aria-label="Verificación independiente de restricciones">
                      {result.chequeos.map((c) => (
                        <li key={c.nombre} className={`check ${c.ok ? 'ok' : 'bad'}`}>
                          <span className="check-icon" aria-hidden="true">{c.ok ? '✓' : '✕'}</span>
                          <span>{c.nombre}</span>
                          <span className="sr-only">: {c.ok ? 'cumple' : 'no cumple'}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div id="distribucion" className="result-section" tabIndex={-1} aria-labelledby="distribucion-title">
                    <h3 id="distribucion-title" className="result-section-title">Distribución</h3>
                    <DistributionChart p={data.p} q={result.q} v={data.v} />
                  </div>

                  <div id="movimientos" className="result-section" tabIndex={-1} aria-labelledby="movimientos-title">
                    <h3 id="movimientos-title" className="result-section-title">Movimientos</h3>
                    <h4 className="subsection-title" style={{ marginTop: 0 }}>Qué hacer</h4>
                    {result.movimientos.length === 0 ? (
                      <p className="muted">No conviene (o no es posible) mover a nadie.</p>
                    ) : (
                      <div className="table-wrap" tabIndex={0} role="region" aria-label="Tabla de movimientos recomendados">
                        <table className="data-table result-table">
                          <thead>
                            <tr>
                              <th scope="col">Desde</th>
                              <th scope="col">Hacia</th>
                              <th scope="col">Personas</th>
                              <th scope="col">Costo</th>
                              <th scope="col">Movimientos</th>
                            </tr>
                          </thead>
                          <tbody>
                            {result.movimientos.map((m, idx) => (
                              <tr key={idx}>
                                <td>Op. {m.desde}</td>
                                <td>Op. {m.hacia}</td>
                                <td className="tabnum">{m.personas}</td>
                                <td className="tabnum">{num(m.costo)}</td>
                                <td className="tabnum">{m.movs}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    <h4 className="subsection-title">Matriz x (personas movidas)</h4>
                    <p className="help-text">Filas: opinión origen. Columnas: opinión destino. La tabla se puede desplazar horizontalmente.</p>
                    <div className="table-wrap" tabIndex={0} role="region" aria-label="Matriz x de movimientos">
                      <table className="data-table result-table matrix-table">
                        <thead>
                          <tr>
                            <th scope="col" className="rowhead">Origen \ Destino</th>
                            {result.q.map((_, j) => <th key={j} scope="col" className="tabnum">{j + 1}</th>)}
                          </tr>
                        </thead>
                        <tbody>
                          {result.x.map((row, i) => (
                            <tr key={i}>
                              <th scope="row" className="rowhead tabnum">{i + 1}</th>
                              {row.map((val, j) => (
                                <td key={j} className={`tabnum ${val > 0 ? 'cell-moved' : 'cell-zero'}`}>{val}</td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div id="detalle" className="result-section" tabIndex={-1} aria-labelledby="detalle-title">
                    <h3 id="detalle-title" className="result-section-title">Detalle</h3>
                    <dl className="detail-grid">
                      <div><dt>Solver</dt><dd>{result.solver}</dd></div>
                      <div><dt>Tiempo</dt><dd className="tabnum">{result.segundos.toFixed(2)} s</dd></div>
                      <div><dt>Nodos B&amp;B</dt><dd className="tabnum">{result.nodos ?? 'No reportado'}</dd></div>
                      <div><dt>Estado</dt><dd>{result.optimo ? 'Óptimo reportado' : 'Mejor solución encontrada (óptimo no probado)'}</dd></div>
                    </dl>

                    <h4 className="subsection-title">DatosProyecto.dzn generado</h4>
                    <pre className="code-block" aria-label="Contenido de DatosProyecto.dzn">{result.dzn}</pre>
                    <button type="button" className="btn-secondary" onClick={() => downloadText('DatosProyecto.dzn', result.dzn)}>
                      Descargar .dzn
                    </button>

                    <details className="details-block">
                      <summary>Salida de MiniZinc</summary>
                      <pre className="code-block" aria-label="Salida de MiniZinc">{result.salida || '(sin salida)'}</pre>
                    </details>
                  </div>
                </>
              )}
            </section>
          </div>
        </div>
      </main>

      <div className="mobile-action-bar">
        <button type="button" className="btn-primary" onClick={() => void onSolve()} disabled={!canSolve}>
          {solveState === 'running' ? 'Ejecutando...' : 'Ejecutar'}
        </button>
        {result && (
          <button type="button" className="btn-secondary" onClick={() => scrollToId('resultados')}>
            Ver resultados ↓
          </button>
        )}
      </div>
    </div>
  )
}

function Header(props: {
  solveState: SolveState
  hasResult: boolean
  stale: boolean
  onGo: (id: string) => void
}) {
  const { solveState, hasResult, stale, onGo } = props
  const step2 = solveState === 'running' ? 'active' : hasResult ? 'done' : ''
  const step3 = hasResult ? (stale ? 'warn' : 'active') : ''

  return (
    <header className="app-header">
      <div className="brand">
        <div>
          <p className="brand-title">MinPol</p>
          <p className="brand-subtitle">Minimizar la polarización de una población</p>
        </div>
      </div>
      <nav className="steps" aria-label="Pasos">
        <button type="button" className={`step ${!hasResult ? 'active' : 'done'}`} onClick={() => onGo('entrada')}>
          <span className="step-num">1</span> <span className="step-label">Entrada</span>
        </button>
        <button type="button" className={`step ${step2}`} onClick={() => onGo('ejecucion')}>
          <span className="step-num">2</span> <span className="step-label">Ejecución</span>
        </button>
        <button type="button" className={`step ${step3}`} onClick={() => onGo('resultados')}>
          <span className="step-num">3</span> <span className="step-label">Resultados</span>
        </button>
      </nav>
    </header>
  )
}

function FilePicker(props: { onFile: (file: File) => void }) {
  const [dragOver, setDragOver] = useState(false)
  const inputRef = useRef<HTMLInputElement | null>(null)

  function handleFiles(files: FileList | null) {
    const file = files?.[0]
    if (file) props.onFile(file)
  }

  return (
    <div
      className={`dropzone ${dragOver ? 'dragover' : ''}`}
      onDragOver={(e) => {
        e.preventDefault()
        setDragOver(true)
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDragOver(false)
        handleFiles(e.dataTransfer.files)
      }}
    >
      <p className="dropzone-text">
        <strong>Arrastre un archivo</strong> <code className="inline-code">.mpl</code> o <code className="inline-code">.dzn</code>, o{' '}
        <button type="button" className="link-button" onClick={() => inputRef.current?.click()}>
          elija un archivo
        </button>.
      </p>
      <input
        ref={inputRef}
        type="file"
        accept=".mpl,.dzn,.txt"
        className="sr-only"
        aria-label="Elegir archivo .mpl o .dzn"
        onChange={(e) => {
          handleFiles(e.target.files)
          e.target.value = ''
        }}
      />
    </div>
  )
}

function DistributionChart(props: { p: number[]; q: number[]; v: number[] }) {
  const { p, q, v } = props
  const max = Math.max(1, ...p, ...q)
  // Width/height for SVG viewBox; it scales responsively.
  const W = 720
  const H = 280
  const pad = { top: 18, right: 16, bottom: 44, left: 36 }
  const innerW = W - pad.left - pad.right
  const innerH = H - pad.top - pad.bottom
  const group = innerW / Math.max(1, p.length)
  const barW = Math.min(28, group * 0.28)
  const gap = Math.min(6, group * 0.06)

  return (
    <div>
      <div className="chart-legend" aria-label="Leyenda">
        <span className="legend-item"><span className="swatch swatch-ini" aria-hidden="true" />Inicial</span>
        <span className="legend-item"><span className="swatch swatch-final" aria-hidden="true" />Final</span>
      </div>
      <div className="chart-wrap">
        <svg className="chart-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Gráfico de distribución inicial y final por opinión">
          <line x1={pad.left} y1={pad.top + innerH} x2={pad.left + innerW} y2={pad.top + innerH} stroke="#dde0e8" />
          {[0, 0.25, 0.5, 0.75, 1].map((t) => {
            const y = pad.top + innerH - t * innerH
            return (
              <g key={t}>
                <line x1={pad.left} y1={y} x2={pad.left + innerW} y2={y} stroke="#eef0f4" />
                <text x={pad.left - 8} y={y + 4} textAnchor="end" fontSize="10" fill="#646b80">{Math.round(max * t)}</text>
              </g>
            )
          })}
          {p.map((pVal, i) => {
            const qVal = q[i] ?? 0
            const cx = pad.left + i * group + group / 2
            const pH = (pVal / max) * innerH
            const qH = (qVal / max) * innerH
            const pX = cx - gap / 2 - barW
            const qX = cx + gap / 2
            const pY = pad.top + innerH - pH
            const qY = pad.top + innerH - qH
            return (
              <g key={i}>
                <rect x={pX} y={pY} width={barW} height={Math.max(0, pH)} fill="#a9aec0" rx={2}>
                  <title>{`Opinión ${i + 1} inicial: ${pVal}`}</title>
                </rect>
                <rect x={qX} y={qY} width={barW} height={Math.max(0, qH)} fill="#3b41c5" rx={2}>
                  <title>{`Opinión ${i + 1} final: ${qVal}`}</title>
                </rect>
                <text x={pX + barW / 2} y={pY - 4} textAnchor="middle" fontSize="10" fill="#646b80">{pVal}</text>
                <text x={qX + barW / 2} y={qY - 4} textAnchor="middle" fontSize="10" fill="#1b2033">{qVal}</text>
                <text x={cx} y={H - 20} textAnchor="middle" fontSize="11" fill="#1b2033">Op. {i + 1}</text>
                <text x={cx} y={H - 6} textAnchor="middle" fontSize="10" fill="#646b80">v={num(v[i] ?? 0)}</text>
              </g>
            )
          })}
        </svg>
      </div>
      {/* Text summary for screen readers */}
      <table className="sr-only">
        <caption>Distribución inicial y final por opinión</caption>
        <thead><tr><th>Opinión</th><th>Valor v</th><th>Inicial</th><th>Final</th></tr></thead>
        <tbody>
          {p.map((pVal, i) => (
            <tr key={i}><td>{i + 1}</td><td>{num(v[i] ?? 0)}</td><td>{pVal}</td><td>{q[i] ?? 0}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
