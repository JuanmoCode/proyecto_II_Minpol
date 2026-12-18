MinPol - Minimizar la polarización de una población
Proyecto de Análisis de Algoritmos II

==================================================
APLICACION DESPLEGADA
==================================================

- https://proyecto-ii-minpol.vercel.app/

==================================================
CONTENIDO
==================================================
- Proyecto.mzn: modelo MiniZinc (no modificar).
- DatosProyecto/: ejemplos de entrada (.mpl y .dzn), incluye el ejemplo del enunciado y prueba_n100_m5.dzn.
- ProyectoGUIFuentes/back/: API FastAPI (Python).
  - app/main.py: crea la app FastAPI y configura CORS.
  - app/api/routes.py: endpoints /api/health, /api/examples, /api/examples/{name}, /api/parse, /api/solve.
  - app/schemas.py: esquemas Pydantic de entrada/salida.
  - app/services/minpol_service.py: lectura .mpl/.dzn, validación, generación de .dzn, ejecución de MiniZinc y verificación.
  - app/core/config.py: configuración por variables de entorno.
  - tests/: pruebas pytest.
  - probar.py: pruebas por lote (genera resultados_pruebas.csv).
  - Dockerfile: contenedor del back (instala MiniZinc 2.9.3).
  - requirements.txt / requirements-dev.txt: dependencias.
  - .env.example: variables de entorno de ejemplo.
- ProyectoGUIFuentes/front/: interfaz web React + TypeScript + Vite.
  - src/App.tsx: interfaz principal.
  - src/api/client.ts: cliente HTTP tipado.
  - src/api/types.ts: tipos.
  - src/index.css: estilos y tokens de diseño.
  - .env.example: URL del back.
  - vercel.json: rewrite SPA para Vercel.
- docker-compose.yml: ejecución local con Docker.
- render.yaml: despliegue del back en Render.
- README.md: guía completa (local, Docker, Render, Vercel, variables).

==================================================
EJECUCION LOCAL (SIN DOCKER)
==================================================
Requisitos: Python 3.11+, Node 20+, MiniZinc 2.9.3+ instalado y en PATH.

1) Backend
   Linux/macOS:
     cd ProyectoGUIFuentes/back
     python -m venv .venv
     source .venv/bin/activate
     pip install -r requirements.txt
     uvicorn app.main:app --reload --port 8000

   Windows (PowerShell):
     cd ProyectoGUIFuentes/back
     python -m venv .venv
     .venv\Scripts\Activate.ps1
     pip install -r requirements.txt
     uvicorn app.main:app --reload --port 8000

2) Frontend (en otra terminal)
   Linux/macOS/Windows:
     cd ProyectoGUIFuentes/front
     cp .env.example .env   (Windows: copy .env.example .env)
     npm install
     npm run dev

   Abrir: http://localhost:5173

==================================================
EJECUCION LOCAL (DOCKER)
==================================================
Requisito: Docker Desktop / Docker Engine.

  docker compose up --build

Front: http://localhost:5173
Back:  http://localhost:8000/api/health

==================================================
PRUEBAS
==================================================
Backend (desde la raíz del repo, con entorno Python activo):
  Linux/macOS: PYTHONPATH=ProyectoGUIFuentes/back pytest -q ProyectoGUIFuentes/back/tests
  Windows (PowerShell): $env:PYTHONPATH="ProyectoGUIFuentes/back"; pytest -q ProyectoGUIFuentes/back/tests

Las pruebas de resolución real (HiGHS y gecode ) se omiten si MiniZinc no está instalado.

Frontend:
  cd ProyectoGUIFuentes/front
  npm run build

Pruebas por lote (genera resultados_pruebas.csv):
  python ProyectoGUIFuentes/back/probar.py --solver highs --limite 60
