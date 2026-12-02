# FakeLens

Prototipo de tesis para apoyar la verificación humana de afirmaciones en español. FakeLens no certifica la verdad, no infiere la intención de quien publica y no modera contenido.

## Alcance actual

El primer corte implementa una extensión Chrome Manifest V3 con entrada manual de texto y una API local en FastAPI. El servicio carga, si existe, una línea base TF-IDF + regresión logística entrenada con datos autorizados. No se incluye un corpus ni un modelo preentrenado: sin un artefacto entrenado, el servicio informa claramente que el análisis no está disponible en vez de inventar una conclusión.

La integración con X, recuperación de evidencias, análisis de imágenes/video y explicaciones del modelo aún no están implementados. No se extrae contenido de X; el adaptador futuro deberá usar exclusivamente un mecanismo cuyo acceso y uso estén autorizados.

## Requisitos

- Python 3.11 o superior.
- Node.js y npm.
- Google Chrome para cargar la extensión desempaquetada.

## Ejecutar la API

En PowerShell:

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements-dev.txt
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

La API solo escucha en loopback. Verifica `http://127.0.0.1:8000/healthz`; la respuesta `model_ready: false` indica que todavía no se ha entrenado un artefacto. La documentación interactiva está en `http://127.0.0.1:8000/docs`.

### Usar Groq durante la demostración

El backend puede usar Groq en lugar de la línea base local. En `backend/.env` usa una variable con formato `KEY=VALUE` (sin escribir `$env:`):

```text
GROQ_API_KEY=tu_clave_de_groq
GROQ_MODEL=openai/gpt-oss-20b
```

La clave se lee únicamente desde el backend y nunca se incluye en la extensión. Reinicia Uvicorn después de cambiar el archivo `.env`. `/v1/analyze` devolverá un modelo con nombre `groq/...` cuando la consulta externa esté activa; si no hay clave configurada, conserva el modelo local como respaldo. La interfaz muestra una explicación breve y un porcentaje orientativo generado por Groq; ese porcentaje no es una probabilidad calibrada ni una evidencia.

Los artefactos `joblib` deben generarse localmente a partir de datos confiables: cargar un archivo joblib no confiable puede ejecutar código.

### Entrenar la línea base

Usa únicamente el split de entrenamiento de un corpus con licencia y procedencia documentadas. El archivo JSONL debe contener las clases `supported`, `refuted_misleading` e `insufficient`, con al menos dos ejemplos por clase:

```json
{"claim":"Afirmación verificable de ejemplo","label":"supported"}
{"claim":"Otra afirmación documentada","label":"refuted_misleading"}
```

Completa los ejemplos con datos reales autorizados; los ejemplos anteriores solo describen el formato y no deben usarse como corpus. Desde `backend`:

```powershell
python -m app.train --input ruta\al\split\train.jsonl --output artifacts\text-baseline.joblib
```

Reinicia la API después del entrenamiento. El `score` devuelto es una puntuación no calibrada del clasificador, no una probabilidad de verdad. La línea base no recupera evidencia, por lo que sus predicciones no son verificaciones factuales.

### Entrenamiento con ISOT (línea base binaria)

También se puede entrenar una línea base con los archivos ISOT `True.csv` y `Fake.csv`. El script excluye `subject` y `date`, combina título y cuerpo, elimina enlaces, créditos de Reuters, filas vacías y duplicados, y usa una división estratificada 70/15/15 con semilla 42:

```powershell
cd backend
..\.venv\Scripts\python.exe -m app.train_isot `
  --true data\isot\True.csv `
  --fake data\isot\Fake.csv `
  --model-output artifacts\isot-text-baseline.joblib `
  --metrics-output reports\isot-metrics.json
```

En este conjunto, `True.csv` se asigna a `supported` y `Fake.csv` a `refuted_misleading`. ISOT está en inglés y no contiene la clase `insufficient`; sus métricas solo describen esta línea base y no equivalen a verificación factual ni a desempeño sobre publicaciones actuales.

## Cargar la extensión

```powershell
cd extension
npm install
npm run build
```

En Chrome abre `chrome://extensions`, activa el modo de desarrollador, elige **Cargar descomprimida** y selecciona `extension`. Abre la extensión, pega manualmente una afirmación y solicita el análisis. La extensión solo se comunica con `http://127.0.0.1:8000`; no tiene permisos de lectura sobre X ni sobre otras páginas.

## Pruebas

Desde la raíz:

```powershell
cd backend
python -m pytest
cd ..\extension
npm run build
```

Las pruebas de API usan un predictor simulado y no afirman medir desempeño real. Antes de usar datos o modelos para resultados de tesis, documenta sus licencias, procedencia, particiones y restricciones de uso.

