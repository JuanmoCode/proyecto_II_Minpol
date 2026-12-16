FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

# Runtime deps for MiniZinc bundle (includes libs needed by fzn-gecode)
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    libgomp1 \
    libstdc++6 \
    libgl1 \
    libegl1 \
    libglib2.0-0 \
    libfontconfig1 \
    libfreetype6 \
    libx11-6 \
    libgpg-error0 \
    && rm -rf /var/lib/apt/lists/*

# Install MiniZinc bundle (fixed version). Includes HiGHS and COIN-BC.
ARG MINIZINC_VERSION=2.9.3
RUN curl -L "https://github.com/MiniZinc/MiniZincIDE/releases/download/${MINIZINC_VERSION}/MiniZincIDE-${MINIZINC_VERSION}-bundle-linux-x86_64.tgz" \
    -o /tmp/minizinc.tgz \
    && tar -xzf /tmp/minizinc.tgz -C /opt \
    && mv /opt/MiniZincIDE-${MINIZINC_VERSION}-bundle-linux-x86_64 /opt/minizinc \
    && rm /tmp/minizinc.tgz \
    && mv /opt/minizinc/bin/minizinc /opt/minizinc/bin/minizinc.real \
    && printf '#!/bin/sh\nexport LD_LIBRARY_PATH=/opt/minizinc/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}\nexec /opt/minizinc/bin/minizinc.real "$@"\n' > /opt/minizinc/bin/minizinc \
    && chmod +x /opt/minizinc/bin/minizinc \
    && ln -s /opt/minizinc/bin/minizinc /usr/local/bin/minizinc

ENV PATH="/opt/minizinc/bin:${PATH}" \
    MINIZINC_BIN=/opt/minizinc/bin/minizinc

WORKDIR /app

# Install Python deps first for layer caching
COPY ProyectoGUIFuentes/back/requirements.txt /app/requirements.txt
RUN pip install --upgrade pip && pip install -r /app/requirements.txt

# Copy backend and project files needed at runtime
COPY ProyectoGUIFuentes/back /app
COPY Proyecto.mzn /app/project/Proyecto.mzn
COPY DatosProyecto /app/project/DatosProyecto

ENV MODEL_PATH=/app/project/Proyecto.mzn \
    EXAMPLES_DIR=/app/project/DatosProyecto \
    WRITE_ROOT_DZN=false

EXPOSE 8000

CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
