# MinPol — Minimizar la polarización de una población

Aplicación web (front + back) para el proyecto de **Análisis de Algoritmos II** (problema MinPol). Permite cargar una instancia (`.mpl` o `.dzn`), editarla, ejecutar el modelo `Proyecto.mzn` con MiniZinc y visualizar la solución (polarización, movimientos, costos, verificación y matriz `x`).

## Estructura (arquitectura de entrega)

```text
.
├── Proyecto.mzn                    # Modelo MiniZinc (NO se modifica la lógica)
├── DatosProyecto/                  # Ejemplos/instancias de prueba (.mpl, .dzn)
│   ├── ejemplo_enunciado.mpl       # Ejemplo del enunciado
│   └── prueba_n100_m5.dzn          # Prueba n=100, m=5
├── ProyectoGUIFuentes/
│   ├── back/                       # API FastAPI (Python)
│   │   ├── app/
│   │   │   ├── main.py             # App FastAPI + CORS
│   │   │   ├── api/routes.py       # Endpoints REST
│   │   │   ├── schemas.py          # Esquemas Pydantic
│   │   │   ├── core/config.py      # Configuración por variables de entorno
│   │   │   └── services/
│   │   │       └── minpol_service.py # Lectura/validación/DZN/solve/verificación
│   │   ├── tests/                  # Pruebas pytest
│   │   ├── probar.py               # Pruebas por lote -> resultados_pruebas.csv
│   │   ├── Dockerfile              # Contenedor back + MiniZinc 2.9.3
│   │   ├── requirements.txt
│   │   ├── requirements-dev.txt
│   │   └── .env.example
│   └── front/                      # React + TypeScript (strict) + Vite
│       ├── src/
│       │   ├── App.tsx             # UI principal
│       │   ├── index.css           # Estilos y tokens de diseño
│       │   ├── main.tsx
│       │   └── api/
│       │       ├── client.ts       # Cliente API tipado (VITE_API_URL)
│       │       └── types.ts        # Tipos
│       ├── .env.example
│       ├── vercel.json
│       ├── package.json
│       └── vite.config.ts
├── docker-compose.yml              # Local con Docker (front + back)
├── render.yaml                     # Despliegue del back en Render (Docker)
├── Readme.txt                      # Guía corta de entrega
└── README.md
```

## Qué hace la app

- **Entrada**: arrastrar/elegir `.mpl` o `.dzn`, cargar ejemplos, editar `n, m, ct, maxM`, tablas `p, v, ce` y matriz `c`. Cambiar `m` ajusta las tablas. Avisa si la suma de `p` no coincide con `n`.
- **Ejecución**: solver (HiGHS por defecto, COIN-BC, CP-SAT, Gecode) y tiempo límite. El botón genera `DatosProyecto.dzn`, ejecuta `Proyecto.mzn` y muestra resultados.
- **Resultados**: polarización antes/después, costo/ct, movimientos/maxM, medianas, estado de optimalidad, verificación independiente de restricciones, gráfico inicial vs final, tabla “qué hacer”, matriz `x`, tiempo y nodos, `.dzn` generado/descargable y salida de MiniZinc.
- **Usabilidad**: al terminar lleva la vista al inicio de resultados (scroll suave, respeta `prefers-reduced-motion`) y mueve el foco; navegación fija por secciones (Resumen/Distribución/Movimientos/Detalle); pasos clicables; botón Ejecutar siempre alcanzable; estados vacío/cargando/error/resultado desactualizado; tablas con desplazamiento horizontal.

## API (back)

- `GET /api/health` — estado del servicio (MiniZinc/modelo).
- `GET /api/examples` — lista de ejemplos.
- `GET /api/examples/{name}` — carga un ejemplo.
- `POST /api/parse` — valida y parsea texto `.mpl`/`.dzn`.
- `POST /api/solve` — valida, genera DZN temporal, ejecuta MiniZinc y devuelve resultado verificado.

Notas de seguridad/operación: cada ejecución usa un directorio temporal propio; validación de nombre de ejemplo (sin rutas); límites configurables de tamaño/m/n/tiempo/concurrencia; CORS por variable de entorno; comandos sin shell.

## Requisitos

- **Local sin Docker**: Python 3.11+, Node 20+, npm, MiniZinc 2.9.3+ (en PATH o `MINIZINC_BIN`).
- **Local con Docker**: Docker Engine / Docker Desktop.

## Ejecución local (sin Docker)

### 1) Backend

Linux/macOS:
```bash
cd ProyectoGUIFuentes/back
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env   # opcional, ajustar si hace falta
uvicorn app.main:app --reload --port 8000
```

Windows (PowerShell):
```powershell
cd ProyectoGUIFuentes/back
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
uvicorn app.main:app --reload --port 8000
```

### 2) Frontend

```bash
cd ProyectoGUIFuentes/front
cp .env.example .env    # Windows: Copy-Item .env.example .env
npm install
npm run dev
```

Abrir: http://localhost:5173 (back en http://localhost:8000).

## Ejecución local (Docker)

```bash
docker compose up --build
```

- Front: http://localhost:5173
- Back health: http://localhost:8000/api/health

El `docker-compose.yml` construye el back con MiniZinc instalado y levanta el front en modo dev.

## Pruebas

### Backend (pytest)

```bash
# Linux/macOS (desde la raíz del repo)
python -m venv .venv
source .venv/bin/activate
pip install -r ProyectoGUIFuentes/back/requirements.txt
PYTHONPATH=ProyectoGUIFuentes/back pytest -q ProyectoGUIFuentes/back/tests
```

```powershell
# Windows (PowerShell)
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r ProyectoGUIFuentes/back/requirements.txt
$env:PYTHONPATH="ProyectoGUIFuentes/back"; pytest -q ProyectoGUIFuentes/back/tests
```

Las pruebas incluyen lectura `.mpl/.dzn`, entradas inválidas y resolución real (HiGHS) con los valores esperados:
- `ejemplo_enunciado.mpl`: polarización inicial `4` → final `0.5`.
- `prueba_n100_m5.dzn`: polarización inicial `50` → final `0`.

Las pruebas de resolución real se omiten automáticamente si MiniZinc no está instalado.

### Frontend

```bash
cd ProyectoGUIFuentes/front
npm run build
npm run lint
```

### Pruebas por lote (CSV)

```bash
python ProyectoGUIFuentes/back/probar.py --solver highs --limite 60
# genera resultados_pruebas.csv
```

