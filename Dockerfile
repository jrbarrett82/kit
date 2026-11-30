# Stage 1: fetch the pinned browser libraries (vendor/package.json) and copy out their builds.
FROM node:22-alpine AS vendor
WORKDIR /v
COPY deps/package.json deps/vendor.sh ./
RUN npm install --ignore-scripts --no-audit --no-fund && sh vendor.sh node_modules /out

# Stage 1b: the MAC vendor list and, only if WITH_BG_MODEL=1, the background-remover model
# (pinned revision, sha256-checked; licensed for non-commercial use only).
FROM alpine:3.20 AS models
RUN apk add --no-cache curl
COPY deps/models.sh /models.sh
ARG WITH_BG_MODEL=0
RUN mkdir -p /out && if [ "$WITH_BG_MODEL" = 1 ]; then sh /models.sh /out; fi
COPY deps/manuf.sh /manuf.sh
RUN sh /manuf.sh /out-manuf

# Stage 2: the app. qpdf = encrypt/decrypt/lossless, ghostscript = compression,
# ocrmypdf + tesseract = OCR (English, Spanish, French, German).
FROM python:3.13-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends qpdf ghostscript ocrmypdf \
      tesseract-ocr-eng tesseract-ocr-spa tesseract-ocr-fra tesseract-ocr-deu \
 && rm -rf /var/lib/apt/lists/*

ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PIP_NO_CACHE_DIR=1 HOME=/tmp
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app/ ./app/
COPY web/ ./web/
COPY --from=vendor /out/ ./web/vendor/
COPY --from=models /out/ ./web/models/
COPY --from=models /out-manuf/manuf.txt ./web/vendor/manuf.txt
COPY tests/ ./tests/

USER 1000:1000
EXPOSE 8000
HEALTHCHECK --interval=60s --timeout=5s --start-period=20s --retries=3 \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/healthz',timeout=4).status==200 else 1)"
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--forwarded-allow-ips", "*"]
