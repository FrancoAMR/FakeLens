# FakeLens

Prototipo de tesis para apoyar la verificación humana de afirmaciones en español. FakeLens no certifica la verdad, no infiere la intención de quien publica y no modera contenido.

## Alcance actual

El primer corte implementa una extensión Chrome Manifest V3 con entrada manual de texto y una API local en FastAPI. El servicio carga, si existe, una línea base TF-IDF + regresión logística entrenada con datos autorizados. No se incluye un corpus ni un modelo preentrenado: sin un artefacto entrenado, el servicio informa claramente que el análisis no está disponible en vez de inventar una conclusión.

<<<<<<< Updated upstream
La extensión puede capturar el texto seleccionado o el texto de la primera publicación visible mediante una acción explícita del usuario. Con Groq, el backend solicita una búsqueda web y presenta los enlaces devueltos como fuentes para revisión; la línea base local no recupera fuentes ni ofrece explicaciones. El análisis de imágenes o video aún no está implementado.
=======
La extensión permite capturar texto seleccionado o la primera publicación visible en X mediante la pestaña activa. Groq puede proporcionar una explicación textual; el clasificador local no la proporciona. La recuperación de evidencias y el análisis de imágenes o video aún no están implementados.
>>>>>>> Stashed changes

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
TAVILY_API_KEY=tu_clave_de_tavily
FAKELENS_CONTEXT_BYTES=12000
```

La clave se lee únicamente desde el backend y nunca se incluye en la extensión. Reinicia Uvicorn después de cambiar el archivo `.env`. `/v1/analyze` devolverá un modelo con nombre `groq/...` cuando la consulta externa esté activa; si no hay clave configurada, conserva el modelo local como respaldo. Con Groq, cada análisis realiza primero una búsqueda web independiente con Tavily y después una petición de clasificación con salida estructurada en Groq. Tavily devuelve hasta cinco fuentes; sus fragmentos se distribuyen dentro del límite configurable `FAKELENS_CONTEXT_BYTES` (1024 a 64000 bytes UTF-8 de evidencia serializada, 12000 por defecto). Este límite no es un recuento exacto de tokens e incluye solo las evidencias, no el prompt completo. El modelo intenta contrastar la afirmación con fuentes oficiales y periodísticas; si no se recuperan enlaces utilizables, informa de un fallo de recuperación de fuentes; cuando el modelo determina que la evidencia es insuficiente, la puntuación se devuelve como `null`. Las URL aparecen en la vista ampliada y deben comprobarse manualmente: su presencia no garantiza que sean fiables, pertinentes o que respalden el veredicto. La explicación y el porcentaje son orientativos, no una probabilidad calibrada ni una verificación factual. La búsqueda depende de la disponibilidad, los límites y las tarifas de Tavily y Groq; puede tardar más que el clasificador local. La afirmación se envía a ambos proveedores. Tavily informa créditos de búsqueda, no tokens; Groq informa los tokens reales de clasificación cuando están disponibles.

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

<<<<<<< Updated upstream
En Chrome abre `chrome://extensions`, activa el modo de desarrollador, elige **Cargar descomprimida** y selecciona `extension`. Abre la extensión, pega manualmente una afirmación y solicita el análisis. La extensión consulta el backend en `http://127.0.0.1:8000`. Para capturar texto utiliza `activeTab` y `scripting` tras una acción del usuario, con acceso declarado a X y Twitter.
=======
En Chrome abre `chrome://extensions`, activa el modo de desarrollador, elige **Cargar descomprimida** y selecciona `extension`. Abre la extensión, pega manualmente una afirmación y solicita el análisis. La extensión consulta la API local en `http://127.0.0.1:8000` y usa `activeTab` y `scripting` para capturar texto únicamente cuando se solicita.

## Interfaz

El popup se abre en modo compacto. **Ampliar análisis** o el botón de la cabecera muestra la vista detallada; contraer conserva el texto y el resultado durante la sesión sin repetir la consulta. La vista detallada incluye la explicación disponible, evidencias recibidas, limitaciones y datos técnicos. El estado de conexión procede de `/healthz`.

En Configuración se puede elegir tema oscuro, claro o del sistema; solo se guarda esa preferencia localmente. El modo vuelve a compacto al abrir el popup. La puntuación de Groq es una estimación orientativa, mientras que la del clasificador local corresponde a la clase predicha; ninguna equivale a una verificación factual.

Tras recompilar, en `chrome://extensions` pulsa **Actualizar** en FakeLens y vuelve a abrir el popup.
>>>>>>> Stashed changes


## Interfaz compacta y ampliada

FakeLens abre siempre en modo compacto. Pega una afirmación de hasta 2000 caracteres o usa **Capturar publicación** en la pestaña activa y pulsa **Analizar**. El botón de ampliación abre los detalles dentro del mismo popup; contraer o ampliar conserva el texto y el resultado sin volver a consultar la API. Un nuevo análisis vuelve al formulario.

La vista ampliada muestra la explicación disponible, las evidencias recibidas, las limitaciones y los datos técnicos; permite copiar el resultado o el identificador. El indicador de conexión consulta `/healthz`. En **Configuración** puedes elegir el tema oscuro, claro o del sistema y volver a comprobar la conexión. El historial guarda localmente en el navegador hasta 50 análisis, incluidas las afirmaciones, resultados, fuentes y fecha. Al abrir el popup se restaura el análisis más reciente. En la pestaña Historial puedes consultar resultados anteriores o borrar todos los análisis guardados. El historial no se sincroniza entre dispositivos; evita guardar contenido sensible en un navegador compartido.

La puntuación de Groq es una estimación orientativa del modelo. La línea base TF-IDF devuelve la puntuación de la clase predicha, no un porcentaje de veracidad, y no realiza búsqueda web. La interfaz indica la calibración proporcionada por la API y no presenta el resultado como una verificación factual. Las evidencias solo se muestran si el backend las devuelve.
## Pruebas

Desde la raíz:

```powershell
cd backend
python -m pytest
cd ..\extension
npm run build
```

Las pruebas de API usan un predictor simulado y no afirman medir desempeño real. Antes de usar datos o modelos para resultados de tesis, documenta sus licencias, procedencia, particiones y restricciones de uso.


Groq aplica límites de uso: si devuelve HTTP 429, FakeLens muestra el tiempo de espera de `Retry-After` cuando está disponible y no reintenta automáticamente. Los resultados exitosos se conservan solo en memoria durante cinco minutos (hasta 128 entradas) para evitar consultas duplicadas; la caché se pierde al reiniciar el backend y puede retrasar la aparición de nuevas fuentes durante ese intervalo. El registro del backend incluye el consumo de tokens informado por Groq para cada petición y el total por análisis; configura el nivel de registro INFO para verlo.
