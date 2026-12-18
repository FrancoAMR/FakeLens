# FakeLens

Prototipo de tesis para apoyar la verificación humana de afirmaciones en español. FakeLens no certifica la verdad, no infiere la intención de quien publica y no modera contenido.

## Evaluación remota v0.2.0

Para producción consulta el [manual operativo](deploy/RUNBOOK.md). El modo remoto exige Groq y Tavily,
no carga modelos locales y protege las operaciones con accesos individuales. No uses el perfil de
desarrollo en Internet. Desde la raíz: `npm --prefix extension ci`, `npm --prefix extension run build:prod`
y `python scripts/package.py`. Las pruebas de Chrome se realizan sin consumir créditos.
El alcance sigue siendo exclusivamente textual.

## Alcance actual

El primer corte implementa una extensión Chrome Manifest V3 con entrada manual de texto y una API local en FastAPI. El servicio carga, si existe, una línea base TF-IDF + regresión logística entrenada con datos autorizados. El árbol de investigación contiene corpus y artefactos que se excluyen del despliegue. En el modo local, sin un artefacto entrenado ni credenciales remotas, el servicio informa claramente que el análisis no está disponible en vez de inventar una conclusión.

La extensión permite capturar texto seleccionado o la primera publicación visible en X mediante la pestaña activa. Groq puede proporcionar una explicación textual; el clasificador local no la proporciona. Con Tavily y Groq se devuelven las URL de las fuentes recuperadas. El análisis de imágenes o video aún no está implementado.

## Requisitos

- Python 3.11 o superior.
- Node.js 22 o superior y npm para compilar y ejecutar las pruebas de extensión.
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
.\.venv\Scripts\python.exe -m app.train_isot `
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

En Chrome abre `chrome://extensions`, activa el modo de desarrollador, elige **Cargar descomprimida** y selecciona `extension`. Abre la extensión, pega manualmente una afirmación y solicita el análisis. La extensión consulta la API local en `http://127.0.0.1:8000` y usa `activeTab` y `scripting` para capturar texto únicamente cuando se solicita.

## Interfaz y persistencia

FakeLens abre en modo compacto. Pega una afirmación de hasta 2000 caracteres o pulsa **Capturar publicación** para tomar una selección o la primera publicación visible de X. Cuando están disponibles, se conservan el autor y el enlace público sin parámetros de seguimiento. Se analiza únicamente el texto; los metadatos de la captura permanecen en el navegador.

- **Análisis:** al cerrar y abrir el popup se recupera el borrador, el análisis en curso con su tiempo original, el resultado o el error con **Reintentar**. **Ampliar análisis** y el botón de la cabecera muestran los detalles sin volver a analizar. El resumen compacto utiliza la explicación de la API. **Nuevo análisis** vuelve al formulario sin borrar el historial.
- **Historial:** muestra primero los análisis completados más recientes, incluidos los de información insuficiente o sin puntuación. Permite buscar, filtrar por clasificación y abrir la instantánea original sin consultar a los proveedores. **Volver al historial** regresa al listado; **Análisis** vuelve al estado actual. La eliminación individual o total requiere confirmación y solo borra las entradas del historial. Si también quieres descartar el resultado actual, pulsa **Nuevo análisis**.
- **Configuración:** se conserva la preferencia de tema oscuro, claro o del sistema en localStorage. El indicador de conexión usa `/healthz`.

La sesión y el historial se guardan en IndexedDB (`fakelens`, versión 1), sin sincronización en la nube ni eliminación automática por cantidad. El límite real depende del espacio del navegador. Si falla la escritura, se avisa al usuario; la sesión y su instantánea se confirman en una sola transacción. Evita introducir información sensible en un perfil compartido. El historial solo puede incluir resultados guardados desde esta versión.

### Continuidad en Manifest V3

El service worker registra la operación antes de enviarla y avisa a las vistas abiertas por BroadcastChannel. El nuevo permiso `alarms` permite volver a consultar una operación pendiente si Chrome suspende el worker con el popup cerrado. No se mantiene vivo artificialmente. Al abrir el popup o iniciar el navegador también se comprueba el estado.

La API local conserva `POST /v1/analyze` y añade `PUT /v1/operations/{uuid}` para iniciar una sola vez y `GET /v1/operations/{uuid}` para recuperar el resultado sin repetir la inferencia. Cada lectura espera hasta 12 segundos y devuelve 202 si sigue pendiente. Tras dos minutos, si una lectura sigue indicando que no hay resultado, se ofrece reintentar manualmente. La API usa **un proceso de Uvicorn** y retiene cada operación en memoria hasta cinco minutos después de finalizar; no es un historial remoto. Si se reinicia la API o caduca la operación antes de recuperarla, se informa de la interrupción en vez de reenviar la afirmación.

Después de actualizar, reinicia el backend, recompila la extensión y pulsa **Actualizar** en `chrome://extensions`.

## Pruebas

Desde la raíz, con el entorno virtual del backend activado:

```powershell
cd backend
python -m pytest
cd ..\extension
npm run typecheck
npm test
npm run test:e2e
```

`npm test` compila y ejecuta las pruebas con Node e IndexedDB simulado. Para `test:e2e`, usa Chrome actualizado y deja libre el puerto local 8000: Playwright carga la extensión en un perfil temporal y usa un servidor simulado, sin enviar datos a proveedores. La prueba cubre el popup de la barra de herramientas, la interrupción del worker, dos vistas simultáneas y el historial.

Las pruebas de API usan un predictor simulado y no afirman medir desempeño real. Antes de usar datos o modelos para resultados de tesis, documenta sus licencias, procedencia, particiones y restricciones de uso.


Groq aplica límites de uso: si devuelve HTTP 429, FakeLens muestra el tiempo de espera de `Retry-After` cuando está disponible y no reintenta automáticamente. La caché de Groq conserva los resultados exitosos en memoria durante cinco minutos (hasta 128 entradas) para evitar consultas duplicadas; la caché se pierde al reiniciar el backend y puede retrasar la aparición de nuevas fuentes durante ese intervalo. El registro del backend incluye el consumo de tokens informado por Groq para cada petición y el total por análisis; configura el nivel de registro INFO para verlo.
