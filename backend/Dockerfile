FROM python:3.12-slim
RUN apt-get update && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 && rm -rf /var/lib/apt/lists/*
WORKDIR /srv/peel
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app ./app
RUN useradd --uid 10001 peel && mkdir /data && chown peel /data
USER peel
ENV PEEL_HOSTED=1 PEEL_DATA_DIR=/data OMP_NUM_THREADS=1
EXPOSE 8000
# One worker on purpose: each Telegram session must live in exactly one process.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
