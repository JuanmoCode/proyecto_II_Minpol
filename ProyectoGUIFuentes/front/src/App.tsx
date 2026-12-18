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

const RESULT_TABS = [
  { id: 'resumen', label: 'Resumen' },
  { id: 'distribucion', label: 'Distribución' },
  { id: 'movimientos', label: 'Movimientos' },
  { id: 'detalle', label: 'Detalle' },
] as const
type ResultTabId = (typeof RESULT_TABS)[number]['id']
type ScreenId = 'input' | 'results'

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
  const [fileError, setFileError] = useState<string | null>(null)
  const [result, setResult] = useState<SolveResponse | null>(null)
  const [stale, setStale] = useState(false)
  const [screen, setScreen] = useState<ScreenId>('input')
  const [activeTab, setActiveTab] = useState<ResultTabId>('resumen')
  const [statusMsg, setStatusMsg] = useState('')

  const inputScreenRef = useRef<HTMLElement | null>(null)
  const resultsScreenRef = useRef<HTMLElement | null>(null)

  const pSum = useMemo(() => sum(data.p.map((x) => Number(x) || 0)), [data.p])
  const pMismatch = pSum !== Number(data.n)
  const canViewResults = result !== null && !stale && solveState === 'done'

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

  // Keep focus on the active screen when switching (accessibility, respects reduced motion).
  useEffect(() => {
    const target = screen === 'input' ? inputScreenRef.current : resultsScreenRef.current
    if (!target) return
    const id = window.setTimeout(() => target.focus({ preventScroll: true }), 0)
    return () => window.clearTimeout(id)
  }, [screen])

  function markDirty() {
    setError(null)
    if (result) {
      setStale(true)
      setScreen('input')
    }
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
    setFileError(null)
    setStatusMsg(`Cargando archivo ${file.name}...`)
    try {
      const texto = await file.text()
      const parsed = await parseInput({ nombre: file.name, texto })
      setData(toProblemData(parsed))
      setSelectedExample('')
      setResult(null)
      setStale(false)
      setScreen('input')
      setStatusMsg(`Archivo ${file.name} cargado.`)
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : 'No se pudo leer el archivo.'
      setFileError(msg)
      setStatusMsg('')
    }
  }

  async function loadExample(name: string) {
    setSelectedExample(name)
    if (!name) return
    setError(null)
    setFileError(null)
    setStatusMsg(`Cargando ejemplo ${name}...`)
    try {
      const parsed = await getExample(name)
      setData(toProblemData(parsed))
      setResult(null)
      setStale(false)
      setScreen('input')
      setStatusMsg(`Ejemplo ${name} cargado.`)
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
    try {
      const payload = { datos: data, solver, limite }
      const res = await solve(payload)
      setResult(res)
      setSolveState('done')
      setStale(false)
      setActiveTab('resumen')
      setScreen('results')
      setStatusMsg(res.optimo ? 'Ejecución terminada: se encontró un óptimo.' : 'Ejecución terminada: se encontró una solución (óptimo no probado).')
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : 'Ocurrió un error al ejecutar.'
      setError(msg)
      setSolveState('error')
      setStatusMsg('')
    }
  }

  const canSolve = solveState !== 'running' && serverState !== 'loading'

  return (
    <div className="app">
      <a className="skip-link" href="#contenido">Saltar al contenido</a>
      <Header
        screen={screen}
        canViewResults={canViewResults}
        stale={stale}
        onGoInput={() => setScreen('input')}
        onGoResults={() => { if (canViewResults) setScreen('results') }}
      />

      <div className="status-live sr-only" aria-live="polite" aria-atomic="true">{statusMsg}</div>

      <main id="contenido" className="main">
        <div className="viewport">
          <div className={`track ${screen === 'results' ? 'show-results' : ''}`}>
            <section
              id="pantalla-entrada"
              className="screen screen-input"
              aria-label="Entrada y ejecución"
              aria-hidden={screen !== 'input'}
              inert={screen !== 'input' ? true : undefined}
              tabIndex={-1}
              ref={inputScreenRef}
            >
              <div className="screen-inner screen-input-inner">
                <div className="input-layout">
                  <div className="input-controls">
                    <section className="card section-block" aria-labelledby="entrada-title">
                      <h2 id="entrada-title" className="section-title">Datos de entrada</h2>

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
                      {fileError && (
                        <div className="notice error" role="alert" aria-live="assertive">
                          <strong>Error al cargar el archivo:</strong> {fileError}
                        </div>
                      )}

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
                    </section>

                    <section id="ejecucion" className="card section-block" aria-labelledby="ejecucion-title">
                      <h2 id="ejecucion-title" className="section-title">Ejecutar</h2>
                      <div className="fields-grid fields-grid-2">
                        <label className="field">
                          <span className="field-label">Solver</span>
                          <select value={solver} onChange={(e) => setSolver(e.target.value as SolverId)}>
                            <option value="highs">HiGHS</option>
                            <option value="coin-bc">COIN-BC</option>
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
                          {solveState === 'running' ? 'Ejecutando Proyecto.mzn...' : 'Ejecutar modelo'}
                        </button>
                        {canViewResults && (
                          <button type="button" className="btn-secondary" onClick={() => setScreen('results')}>
                            Ver resultados →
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

                  <div className="input-tables card section-block">
                    <h3 className="subsection-title" style={{ marginTop: 0 }}>Por opinión</h3>
                    <p className="help-text">Personas (p), valor (v) y costo extra (ce)</p>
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
                  </div>
                </div>
              </div>
            </section>

            <section
              id="pantalla-resultados"
              className="screen screen-results"
              aria-label="Resultados"
              aria-hidden={screen !== 'results'}
              inert={screen !== 'results' ? true : undefined}
              tabIndex={-1}
              ref={resultsScreenRef}
            >
              <div className="screen-inner screen-results-inner">
                <div className="results-top">
                  <div className="results-top-left">
                    <button type="button" className="btn-secondary btn-back" onClick={() => setScreen('input')}>
                      ← Volver a la entrada
                    </button>
                    <h2 className="section-title results-title">Solución</h2>
                    {result && (
                      <span className="result-status">{result.optimo ? 'Óptimo reportado por el solver' : 'Mejor solución encontrada por el solver'}</span>
                    )}
                  </div>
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
                    <button type="button" className="btn-secondary" onClick={() => setScreen('input')}>Ir a los datos</button>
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
                    <div className="tabs" role="tablist" aria-label="Secciones de resultados">
                      {RESULT_TABS.map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          role="tab"
                          id={`tab-${tab.id}`}
                          aria-selected={activeTab === tab.id}
                          aria-controls={`panel-${tab.id}`}
                          tabIndex={activeTab === tab.id ? 0 : -1}
                          className={`tab-btn ${activeTab === tab.id ? 'active' : ''}`}
                          onClick={() => setActiveTab(tab.id)}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>

                    <div className="tab-panels">
                      {activeTab === 'resumen' && (
                        <div id="panel-resumen" role="tabpanel" aria-labelledby="tab-resumen" className="tab-panel">
                          <div className="panel-scroll">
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

                            <section className="card verification-card">
                              <h3 className="subsection-title" style={{ marginTop: 0 }}>Estado y verificación</h3>
                              <p className="muted" style={{ marginTop: 0, marginBottom: 8 }}>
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
                            </section>
                          </div>
                        </div>
                      )}

                      {activeTab === 'distribucion' && (
                        <div id="panel-distribucion" role="tabpanel" aria-labelledby="tab-distribucion" className="tab-panel tab-panel-fill">
                          <DistributionChart p={data.p} q={result.q} v={data.v} />
                        </div>
                      )}

                      {activeTab === 'movimientos' && (
                        <div id="panel-movimientos" role="tabpanel" aria-labelledby="tab-movimientos" className="tab-panel">
                          <div className="two-col-panel">
                            <div className="panel-col">
                              <h3 className="subsection-title" style={{ marginTop: 0 }}>Qué hacer</h3>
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
                            </div>
                            <div className="panel-col">
                              <h3 className="subsection-title" style={{ marginTop: 0 }}>Matriz x (personas movidas)</h3>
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
                          </div>
                        </div>
                      )}

                      {activeTab === 'detalle' && (
                        <div id="panel-detalle" role="tabpanel" aria-labelledby="tab-detalle" className="tab-panel">
                          <div className="two-col-panel two-col-panel-detail">
                            <div className="panel-col">
                              <dl className="detail-grid">
                                <div><dt>Solver</dt><dd>{result.solver}</dd></div>
                                <div><dt>Tiempo</dt><dd className="tabnum">{result.segundos.toFixed(2)} s</dd></div>
                                <div><dt>Nodos B&amp;B</dt><dd className="tabnum">{result.nodos ?? 'No reportado'}</dd></div>
                                <div><dt>Estado</dt><dd>{result.optimo ? 'Óptimo reportado' : 'Mejor solución encontrada (óptimo no probado)'}</dd></div>
                              </dl>

                              <h3 className="subsection-title">DatosProyecto.dzn generado</h3>
                              <pre className="code-block" aria-label="Contenido de DatosProyecto.dzn">{result.dzn}</pre>
                              <button type="button" className="btn-secondary" onClick={() => downloadText('DatosProyecto.dzn', result.dzn)}>
                                Descargar .dzn
                              </button>
                            </div>
                            <div className="panel-col panel-col-output">
                              <h3 className="subsection-title" style={{ marginTop: 0 }}>Salida de MiniZinc</h3>
                              <pre className="code-block code-block-fill" aria-label="Salida de MiniZinc">{result.salida || '(sin salida)'}</pre>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            </section>
          </div>
        </div>
      </main>
    </div>
  )
}
function Header(props: {
  screen: ScreenId
  canViewResults: boolean
  stale: boolean
  onGoInput: () => void
  onGoResults: () => void
}) {
  const { screen, canViewResults, stale, onGoInput, onGoResults } = props
  const inputActive = screen === 'input'
  const resultsActive = screen === 'results'

  return (
    <header className="app-header">
      <div className="brand">
        <div>
          <p className="brand-title">MinPol</p>
          <p className="brand-subtitle">Minimizar la polarización de una población</p>
        </div>
      </div>
      <nav className="steps" aria-label="Pasos">
        <button
          type="button"
          className={`step ${inputActive ? 'active' : canViewResults ? 'done' : ''}`}
          aria-current={inputActive ? 'step' : undefined}
          onClick={onGoInput}
        >
          <span className="step-num">1</span> <span className="step-label">Entrada y ejecución</span>
        </button>
        <button
          type="button"
          className={`step ${resultsActive ? 'active' : ''}`}
          aria-current={resultsActive ? 'step' : undefined}
          onClick={onGoResults}
          disabled={!canViewResults}
          aria-disabled={!canViewResults}
          title={!canViewResults ? (stale ? 'Vuelva a ejecutar para ver resultados actualizados' : 'Ejecute primero para ver resultados') : undefined}
        >
          <span className="step-num">2</span> <span className="step-label">Resultados</span>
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
    <div className="chart-panel card">
      <h3 className="subsection-title" style={{ marginTop: 0 }}>Distribución por opinión</h3>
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
