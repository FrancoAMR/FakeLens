# FakeLens · Auditoría de producción — fase 1

**18/12/2026 · Lima (UTC−5) · corte 00:28 · entrega 11:00.** Revisión de [main, 90c4ade](https://github.com/FrancoAMR/FakeLens/tree/90c4ade05e47efdef5f2952a0c0df9104d2bf36b). GitHub confirmó el mismo SHA que la copia local y visibilidad **pública**. No se cambió la visibilidad ni se publicó una versión. No se modificó código, se desplegó infraestructura, se entrenó sobre ISOT ni se enviaron afirmaciones a proveedores. Solo se añade este informe. Todos los pasos operativos siguientes son **propuestas no ejecutadas** salvo las verificaciones expresamente marcadas.

## 1. Decisión y alcance

**Sí para una evaluación textual controlada en KVM 1, condicionada a las pruebas reales; no para presentar hoy un detector multimodal completo. No exponer la API actual tal cual.** La inferencia explicable se hace en Groq, no en el VPS. Tavily recupera texto. No hay adquisición ni procesamiento de píxeles, OCR, audio, video o fusión multimodal. Si la rúbrica exige esas modalidades, la entrega completa queda bloqueada independientemente del hosting. No usar el clasificador inglés ni resultados prefabricados como sustitutos.

El éxito mínimo es que un evaluador, con la computadora del autor apagada, descargue el ZIP, lo cargue en Chrome, active su acceso y obtenga desde X un resultado real en español, explicación, fuentes y limitaciones; pueda reabrirlo y borrar el historial. No confundir esto con validación científica de precisión.

**Bloqueadores antes de liberar:**

1. El cliente apunta a la máquina del evaluador. No hay web de descarga, contenedores ni configuración TLS en Git. Ambos nombres resolvieron desde este equipo a `2.24.193.183`; HTTPS a la raíz web y a `/healthz` de la API agotó 10 s. No demuestra caída global ni confirma que la IP sea la asignada. Contrastar con hPanel, DNS A/AAAA, firewall, puertos y proxy existente.
2. Sin autenticación, cuota propia ni límite de operaciones, cualquier cliente con acceso podría consumir las cuentas. El UUID no acredita identidad. No publicar antes de cerrar también la ruta síncrona.
3. Hay configuración local de ambos proveedores, pero **no** se probaron validez, créditos, facturación, compatibilidad del modelo con JSON estricto ni latencia. La salud local puede ser positiva con claves inválidas.
4. Los CSV y binarios ya están en el repositorio público desde `0bd9f20`. No hay licencia raíz ni autorización de redistribución acreditada. No crear una release desde ese árbol hasta resolverlo; alternativa independiente en §8. Cualquier cambio de visibilidad, retirada o saneamiento del historial requiere decisión separada.
5. Verificar que el Chrome del jurado permite modo desarrollador y extensiones descomprimidas. Un ZIP no es una instalación automática ni una publicación en Chrome Web Store.

## 2. Inventario verificado

| Componente | Implementación y evidencia |
|---|---|
| Cliente | [Manifest V3](extension/manifest.json) 0.1.0, [popup](extension/popup.html), CSS, SVG/PNG, TypeScript estricto ES2020, módulos JS sin empaquetador. [Scripts npm](extension/package.json) y [tsconfig](extension/tsconfig.json). Chrome, Node ≥22 según README; local Node 24.19.0. TypeScript ^5.8.3, @types/chrome ^0.3.10, Playwright ^1.66.0, fake-indexeddb ^6.2.9; lock de la extensión. El lock raíz no sustituye al de la extensión. |
| API | Python ≥3.11 (StrEnum), local 3.12.10. [Requisitos](backend/requirements.txt): FastAPI ≥0.115, HTTPX ≥0.27, Uvicorn standard ≥0.34, todos <1; joblib ≥1.4 y scikit-learn ≥1.6, ambos <2; [desarrollo](backend/requirements-dev.txt) pytest ≥8.3,<9. Pydantic v2 usado directamente pero no fijado. Sin lock Python. |
| Entorno local observado | FastAPI 0.168.1, HTTPX 0.29.0, Uvicorn 0.58.0, joblib 1.6.0, scikit-learn 1.10.0, Pydantic 2.14.4, NumPy 2.5.5, SciPy 1.18.1. No prueba de instalación limpia Linux. |
| Infraestructura | 51 archivos seguidos al inicio. Sin Dockerfile, Compose, proxy, sitio web separado, flujo de release ni CI versionada. No se requiere Node, Chrome, base de datos, cola externa ni GPU en el VPS para la ruta remota. |

### Flujo de datos y contrato

- [Captura](extension/src/popup.ts): al pulsar, toma selección (también fuera de X por activeTab) o primer artículo visible con tweetText. Solo para X/Twitter añade metadatos de autor y enlace cuando existen. No usa API ni claves de X. Puede tomar otro artículo; el DOM cambia. Captura recortada a 2.000 caracteres, editable. Mostrar advertencia de recorte y permitir confirmar lo enviado.
- [Estado](extension/src/analysis.ts) → [worker](extension/src/background.ts) → [operaciones](extension/src/operations.ts). Solo mensajes del propio popup. Envía texto recortado en los extremos, `source=manual` incluso al capturar y `language=es`; no adjunta autor, enlace como metadato ni multimedia. El texto puede contener datos personales o URLs. [Esquema](backend/app/schemas.py): 1–2.000 caracteres, no blanco, sin campos adicionales. No detecta idioma.
- [API](backend/app/main.py): GET `/healthz` (cliente espera 5 s); POST `/v1/analyze` síncrono, no necesario para MV3. [Operaciones](backend/app/operations.py): PUT `/v1/operations/{uuid}` responde 202, mismo ID y texto no duplica durante su vida, texto distinto 409. Tarea en threadpool; GET mismo recurso espera hasta 12 s y devuelve 202, resultado 200 o error. Cliente: PUT 10 s, GET 18 s, repite una lectura ante fallo de transporte, no reenvía el texto; ventana nominal 120 s, recuperación por alarma cada minuto, al abrir y al iniciar. 404/410 interrumpen. Preservar Retry-After, X-FakeLens-Finished-At y no-store.
- [Tavily](backend/app/search.py): POST HTTPS a api.tavily.com/search, basic, hasta 5 fuentes, sin respuesta generada ni contenido bruto; filtra esquemas, credenciales en URL y duplicados. [Groq](backend/app/groq_client.py): POST HTTPS a api.groq.com/openai/v1/chat/completions, afirmación + fragmentos, temperatura 0,1, reasoning low, JSON Schema estricto, máximo 2.048 tokens de salida. Timeout HTTPX 30 s por llamada (no plazo global). Una búsqueda y una clasificación por éxito sin caché. Evidencias son URLs seleccionadas, no citas verificadas por frase. No garantiza fiabilidad ni resistencia a instrucciones maliciosas en páginas. La interfaz usa texto, no HTML del proveedor.
- Respuesta: supported, refuted_misleading o insufficient; puntuación no calibrada (nula si evidencia insuficiente en Groq), explicación, URLs, limitaciones e ID. El 429 de Groq puede generar pausa y Retry-After; Tavily traduce errores HTTP, incluido 429, a fallo de búsqueda 502. Sin Tavily con Groq: 503. No hay degradación automática a ISOT al fallar la nube. El estado «preparado» solo comprueba objetos configurados, no disponibilidad real.

### Modelos, datos y distribución

| Elemento | Uso y restricciones |
|---|---|
| openai/gpt-oss-20b | Valor por defecto y observado localmente. Remoto por Groq; Tavily es un servicio de búsqueda, no un segundo clasificador local. [Ficha oficial](https://huggingface.co/openai/gpt-oss-20b) Apache-2.0; no se reparten pesos. Si se distribuyeran, revisar licencia, avisos y modificaciones. No extrapolar la licencia a la API. |
| [ISOT](backend/app/train_isot.py) | TF-IDF 1–2 gramas, hasta 30.000 rasgos + regresión logística C=4. Inglés binario; no genera explicación, fuentes ni clase insuficiente. [Reporte](backend/reports/isot-metrics.json): 39.095 tras deduplicación, partición 27.366/5.864/5.865, semilla 42. No son métricas de X, español ni Groq. True.csv y Fake.csv solo para entrenar; artefacto predeterminado isot-text-baseline.joblib para inferencia sin Groq. No acreditada licencia de estas copias ni de los textos de terceros; las rutas consultadas de UVic devolvieron 404. Obtener procedencia, términos originales, cita y permisos sobre corpus y derivados. Uso académico no implica redistribución. |
| [Línea genérica](backend/app/train.py) | TF-IDF 1–2 gramas, hasta 50.000 rasgos, regresión logística balanceada, JSONL de tres clases, mínimo dos por clase. demo_train.jsonl tiene 9 filas; no es validación. text-baseline.joblib es alternativo, no se ha probado con qué datos se generó. No distribuir sin trazabilidad. |
| [Fact Check Insights](scripts/datasets/compare_fact_check_formats.py) | Herramienta offline, no modelo ni dependencia de inferencia. Lee fact_check_insights.json, claim_review.csv y media_review.csv en el directorio hermano FakeLens-data/fact-check-insights/raw (presentes localmente), admite --data-dir, usa SQLite temporal e ijson no declarado. No confundir MediaReview con análisis visual. No copiar; verificar condiciones de acceso y de cada fuente antes de reutilizar. |

**Producción propuesta: ningún dataset ni joblib.** [Carga actual](backend/app/baseline.py) mediante joblib.load al importar main, incluso antes de elegir Groq. Un pickle no confiable puede ejecutar código; la validación posterior no lo evita. Inspección binaria sin deserialización: ambos contienen marca sklearn 1.9.1, distinta del 1.10.0 instalado. No se demostró compatibilidad. Si se conserva la ruta de investigación, aislarla, verificar procedencia y hash, regenerar en entorno fijado. FAKELENS_MODEL_PATH se lee **antes** de cargar el .env interno; inyectarla al proceso si se usa.

[Condiciones Tavily](https://www.tavily.com/terms): integración sujeta al contrato, restricciones de reventa/redistribución del servicio y tratamiento de entradas; no publicar una pasarela abierta ni redistribuir fragmentos. Confirmar alcance para evaluadores, retención y plan. [Acuerdo GroqCloud](https://console.groq.com/docs/legal/services-agreement) y [salida estructurada](https://console.groq.com/docs/structured-outputs) devolvieron 403 desde aquí: comprobar en la cuenta, no asumir cobertura por términos del sitio. [Tavily recomienda consultas de menos de 1.500 caracteres](https://docs.tavily.com/documentation/best-practices/best-practices-search); probar 1.500–2.000 y comunicar cualquier límite, sin truncado silencioso. Revisar derechos de iconos, licencias de dependencias y condiciones de X. No se comprobó permiso para republicar posts. Usar ejemplos propios sin información sensible.

## 3. Persistencia, seguridad y secretos

- [IndexedDB](extension/src/storage.ts) fakelens v1: session/current y history por ID; commit atómico de sesión y snapshot al completar. Conserva texto, captura original y metadatos si los hay, tiempos y respuesta; [historial](extension/src/history.ts) con búsqueda, filtros y borrado individual/total. Tema en localStorage, BroadcastChannel entre vistas. Sin sincronización ni cifrado propio, sin tope de historial observado. Borrar history **no borra** current ni datos de proveedores. Explicar reinicio de sesión, pérdida por desinstalación/cambio de ID o perfil, y ofrecer borrado integral. No se requiere persistencia de análisis en servidor.
- El servidor conserva en RAM UUID, huella SHA-256, estado, resultado/error hasta 300 s tras finalizar. Caché por afirmación, compartida, hasta 128 éxitos y TTL lógico 300 s; purga al siguiente análisis, no borrado físico garantizado al vencer. Reiniciar pierde ambas. Sin tabla de usuarios, recuperación duradera ni coordinación entre procesos. **Un único worker y una réplica**. Bloqueo global serializa Groq incluida búsqueda; no limita espera, trabajos pendientes ni uso del endpoint directo.
- [Manifiesto](extension/manifest.json): activeTab, scripting, alarms; host_permissions para loopback, x.com y twitter.com; CSP script-src y object-src self. Mantener CSP y permisos funcionales. Probar retirar permisos permanentes de X/Twitter conservando activeTab bajo gesto; si solo se admite X validar dominio antes de capturar. Permitir únicamente el host HTTPS de API en producción. Sin scripts remotos ni claves de proveedores en cliente.
- No hay CORSMiddleware. Peticiones desde worker/popup con host_permissions no necesitan CORS abierto; la web estática no llamará a la API. No activar comodín ni confiar en Origin o ID de extensión para autenticar: el ID descomprimido puede cambiar. Si hay cliente web después, permitir origen exacto, OPTIONS, PUT/GET, Authorization y Content-Type; exponer Retry-After y X-FakeLens-Finished-At, probar preflight.
- [Referencias locales](extension/src/analysis.ts#L1) y [permiso](extension/manifest.json#L26): http://127.0.0.1:8000. [E2E](extension/tests/browser.e2e.js#L30) liga ese puerto; mantenerlo aislado en build de pruebas. Corregir mensaje de backend local en operations.ts y documentación de --reload, /docs, venv inconsistente y corpus ausente en [README](README.md). No se hallaron rutas absolutas personales de ejecución en código rastreado. .env.example apunta a ../FakeLens-data/ y omite Tavily/contexto. dist y node_modules ignorados.
- **Auditoría Git:** clon no superficial; main y Develop y sus referencias origin locales apuntaban al mismo SHA. git cat-file --batch-all-objects: 156 objetos (109 blobs, incluidos 18 no alcanzables según fsck, 41 árboles, 6 commits). Examen de blobs y commits por prefijos de proveedores/tokens comunes, claves privadas, URI con credenciales, asignaciones y coincidencia exacta de las dos claves locales. Rutas sensibles: solo plantilla rastreada; .env local ignorado. **Sin coincidencia exacta ni secreto real confirmado.** Señales revisadas: URL ficticia de prueba, referencias de código, ejemplos y palabras en noticias. Es heurístico: no descarta secretos transformados, objetos purgados, forks, otras referencias remotas, Actions, logs, copias o releases. No se validaron credenciales contra servicios. Repetir con Gitleaks redactado antes de liberar; si aparece exposición, revocar y rotar primero, luego evaluar saneamiento autorizado. No publicar informes con valores.
- El cliente Groq registra hasta 2.000 caracteres de respuesta de error tras reemplazar su clave: podría incluir texto sensible. Registrar solo estado, proveedor, duración, ID opaco, tokens y créditos agregados. No registrar cuerpos, cabeceras, UUID en rutas de acceso ni volcar configuración resuelta. Avisar antes de analizar que el texto sale hacia VPS, Tavily y Groq; documentar privacidad y borrado.

## 4. Capacidad

**Datos proporcionados, no medidos en host:** Hostinger KVM 1, Ubuntu 26.04 LTS, Docker Manager, 1 vCPU, 4 GB RAM, 50 GB, sin GPU. No se accedió al VPS.

| Medición local | Resultado |
|---|---|
| CSV ISOT | 62.789.876 + 53.582.940 bytes ≈ 111 MiB |
| Artefactos ISOT / alternativo | 1.417.476 / 10.164 bytes |
| Archivos cliente actuales (dist, iconos, HTML, CSS, manifest) | 69.586 bytes sin ZIP |
| Proceso Windows Python tras importar API con ruta de modelo ausente | 57,4 MiB de working set puntual, sin Uvicorn, tráfico ni inferencia. No usar como máximo Linux. |

**Estimaciones de planificación**, no benchmarks ni mínimos garantizados:

| Componente | RAM | CPU / disco |
|---|---|---|
| SO, Docker y gestión | 0,7–1,5 GiB | espacio base y servicios desconocidos |
| Caddy + web | 30–150 MiB | fracción de vCPU; reservar 0,5 GB con estado y logs |
| API remota, un proceso | 150–600 MiB | 1 vCPU compartida; reservar 2–5 GB para imágenes, build y rollback |
| Alternativa sklearn | prever 200–600 MiB adicionales al cargar stack y modelo | CPU, no GPU; medir aparte. Entrenamiento puede consumir varios GB y saturar el núcleo: fuera del VPS. |

Presupuesto conjunto remoto aproximado 0,9–2,3 GiB más picos. Conservar ≥1 GiB disponible y ≥10 GB libres como metas, no garantías. No alojar GPT-OSS-20B: incluso 20 mil millones de parámetros a 4 bits rondan 10 GB solo en pesos. La latencia externa y cuota mandan: con T segundos por operación en serie, techo teórico 60/T por minuto sin caché, no una promesa de rendimiento. Medir tiempos p50/p95 cuando haya muestra suficiente, RSS, OOM, créditos y errores. Para una demostración secuencial, no se justifica contratar otro plan por ahora.

## 5. Arquitectura propuesta para la evaluación

```text
Chrome MV3 ──HTTPS + Bearer──► api-fakelens.ramosoftechnologies.com
                                             │
Navegador ──HTTPS──► fakelens.ramosoftechnologies.com
                              │              │
                         Caddy :80/:443 (ACME, redirección y TLS)
                              │              └─► api:8000 (red Docker privada)
                        web estática              FastAPI/Uvicorn ×1
                        y ZIP/hash                ├─► Tavily HTTPS
                                                  └─► Groq HTTPS
```

- Si ya existe proxy en 80/443, reutilizarlo y su gestión TLS, no iniciar un segundo proxy. De lo contrario Caddy oficial con volúmenes persistentes /data y /config, renovación automática y web solo lectura. Solo publicar TCP 80 y 443, SSH limitado a administrador con llave; comprobar firewall Hostinger y reglas de Docker, sin publicar 8000, panel ni socket Docker. Permitir salida DNS y HTTPS. TLS ≥1.2, nosniff, Referrer-Policy no-referrer, CSP web restrictiva, frame-ancestors none; HSTS solo una vez probado HTTPS.
- En proxy permitir solo GET /healthz mínimo y GET/PUT de operaciones UUID; resto denegado, incluidos POST /v1/analyze, docs, redoc y OpenAPI. Desactivar documentación en producción también en app. Tope de cuerpo 16 KiB, validar JSON y longitud; no caché. Timeout de respuesta proxy para GET ~16 s (>12 y <18); no repetir PUT. No confiar en X-Forwarded-For de Internet; confiar solo en proxy controlado.
- **Acceso de evaluación**: token aleatorio de 256 bits por evaluador, entregado por canal privado separado, nunca en ZIP, web, repositorio, query ni logs. Guardar solo SHA-256, identificador y caducidad UTC en fichero montado de solo lectura, comparación constante, revocación y rotación. Introducirlo en configuración; chrome.storage.session (añadir permiso storage), accesible al worker, no a contenido. Tras reiniciar Chrome pedirlo de nuevo antes de recuperar; diferenciar 401/403 de operación perdida. Vincular operaciones a (usuario, UUID), filtrar GET y separar caché. El secreto del evaluador no sustituye las claves del servidor.
- Límites iniciales **en la aplicación** (Caddy estándar no aporta por sí solo este limitador): 3 altas/min por token, 6/min por IP, GET 30/min por token y salud 30/min por IP, ráfaga corta y límite para fallos de autenticación. Ejemplo 20 altas/día por evaluador con presupuesto global inferior al saldo confirmado; persistir contadores diarios en SQLite pequeño sin textos, o imponer techo verificable del proveedor. No descontar dos veces por ID repetido. 429 con Retry-After, no reintento automático. Limitar mapas, peticiones y respuestas externas en bytes además del contexto. Una inferencia simultánea global, rechazar exceso antes de crear tarea (no cola ilimitada); plazo global objetivo 75 s con presupuesto restante por llamada y liberación al terminar realmente el hilo. No confundir cancelación del cliente con cancelación de consumo.
- API Python 3.12 slim fijada, sin root, filesystem de solo lectura salvo temporales y contadores, no-new-privileges, sin capacidades, healthcheck y restart unless-stopped. Límites iniciales: API 1 GiB, 0,80 CPU, 128 PID; Caddy 256 MiB, 0,20 CPU. Rotación de logs 3 × 10 MiB por servicio. Monitorizar reinicios, 429/5xx, disponibilidad, disco y saldo. Nada de --reload. Cortar admisión y mantener web informativa si se acaba cuota; no inventar resultados.

## 6. Configuración y cambios mínimos

| Nombre | Situación y destino |
|---|---|
| GROQ_API_KEY / TAVILY_API_KEY | Ambas obligatorias para la demo remota. Solo servidor. AI_API_KEY es alias existente de Groq; evitar doble configuración. |
| GROQ_MODEL | openai/gpt-oss-20b; confirmar disponibilidad y esquema. |
| FAKELENS_CONTEXT_BYTES | 12000 por defecto, 1024–64000; incluye evidencia JSON, no prompt ni salida. |
| FAKELENS_MODEL_PATH | Solo investigación; no montar artefactos en remoto. |
| FACT_CHECK_DATA_DIR | Plantilla obsoleta para runtime; el script independiente usa --data-dir. |
| FAKELENS_MODE, FAKELENS_ACCESS_FILE, FAKELENS_DAILY_LIMIT, FAKELENS_GLOBAL_DAILY_LIMIT | **Nuevas**, a implementar: modo remoto explícito, ruta de hashes y cuotas. Fallar cerrado si faltan secretos o reglas válidas; no seleccionar ISOT por accidente. |
| WEB_DOMAIN, API_DOMAIN, RELEASE_ID | **Nuevas**, propuesta Compose/Caddy para ambos FQDN y etiqueta inmutable. API_BASE_URL como entrada pública de compilación del cliente; hoy es una constante, no lee variables en Chrome. |

El entorno del proceso prevalece sobre el lector .env. Ubicar secretos fuera del checkout, p. ej. /etc/fakelens/api.env con modo 0600, env_file solo en API; limitar acceso al daemon y hPanel, pues los administradores pueden leer el entorno. Preferir secretos montados al ampliar. Nunca pasar claves como ARG de build. No incluir .git, .env, datasets, venv, informes o binarios en contextos ni imágenes.

**Crear en fase 2** (nombres propuestos, no existen todavía):

- backend/Dockerfile, backend/.dockerignore, backend/requirements-prod.lock (dependencias verificadas en Linux con hashes), compose.yaml, deploy/Caddyfile, deploy/.env.example no sensible, deploy/RUNBOOK.md. Contexto backend con lista permitida de módulos de ejecución. Omitir sklearn/joblib solo tras diferir sus importaciones; hoy baseline importa joblib.
- backend/app/access.py y tests de autenticación, cuota, concurrencia y aislamiento. Scripts seguros de emisión de acceso y smoke sin imprimir tokens o cuerpos.
- extension/scripts/package.mjs para perfiles local/prod en directorios separados y ZIP por lista permitida; web/index.html, web/styles.css, web/privacidad.html, instrucciones y checksums de descarga. Añadir pruebas de paquete. CI opcional después, no requisito para hoy.

**Modificar**:

- [main.py](backend/app/main.py), [baseline.py](backend/app/baseline.py): modo, carga diferida, protección, salud y docs; [operations.py](backend/app/operations.py): propietario, admisión y límites; [groq_client.py](backend/app/groq_client.py) y [search.py](backend/app/search.py): logs, errores, límites y tiempos; [schemas.py](backend/app/schemas.py) solo si se ajusta longitud. [Plantilla](backend/.env.example), [dependencias](backend/requirements.txt), [pruebas](backend/tests/).
- [Manifest](extension/manifest.json), [analysis.ts](extension/src/analysis.ts), [operations.ts](extension/src/operations.ts), [background.ts](extension/src/background.ts), [popup.ts](extension/src/popup.ts), [HTML](extension/popup.html) y [CSS](extension/popup.css): destino por perfil, acceso, estados, aviso y privacidad. [storage.ts](extension/src/storage.ts) si se añade borrado integral. [package.json](extension/package.json), [lock](extension/package-lock.json) y [pruebas](extension/tests/) para builds, versión y E2E. [README](README.md) y [.gitignore](.gitignore): operación real, exclusiones y alcance. Ignorar no retira archivos ya rastreados.

## 7. Secuencia de comandos para la fase autorizada

Guía futura, **no ejecutable de principio a fin en el commit auditado**. Requiere los archivos anteriores. No clonar el repositorio completo en el servidor. Transferir un paquete de despliegue revisado sin secretos ni datos por SSH/SFTP; usar directorios por versión. Los ejemplos asumen Bash, Compose v2, proyecto estable fakelens y variables de shell VPS, RELEASE_ID y PREVIOUS_ID previamente definidas por el operador. No activar trazas.

```bash
# Estación de desarrollo, desde la raíz, entorno aislado Python 3.12
python -m venv .venv
source .venv/bin/activate
python -m pip install -r backend/requirements-dev.txt
(cd backend && FAKELENS_MODEL_PATH=/nonexistent/audit.joblib python -m pytest -q)
(cd extension && npm ci && npm run typecheck && npm test && npm run test:e2e)
# El script actual de build es npm run build -> tsc -p tsconfig.json
# Futuro empaquetador de producción, nunca el perfil de pruebas
(cd extension && API_BASE_URL=https://api-fakelens.ramosoftechnologies.com npm run package:prod)
gitleaks git --redact --log-opts="--all" .
sha256sum "release/FakeLens-$RELEASE_ID.zip" > "release/FakeLens-$RELEASE_ID.zip.sha256"
# Solo tras revisar la lista de archivos del staging de servidor
tar -tzf "release/server-$RELEASE_ID.tar.gz"
scp "release/server-$RELEASE_ID.tar.gz" "$VPS:~/"
```

```bash
# VPS: inspección previa. Confirmar SO, proxy y recursos antes de cambiar nada.
cat /etc/os-release
docker version && docker compose version
docker ps --format 'table {{.Names}}\t{{.Ports}}'
free -h
df -h /
sudo ss -lntp
getent ahostsv4 fakelens.ramosoftechnologies.com
getent ahostsv4 api-fakelens.ramosoftechnologies.com
# Crear una ruta nueva por versión, sin sobrescribir anteriores
sudo install -d -m 700 /etc/fakelens
sudo install -d -m 755 /opt/fakelens/releases
sudo mkdir "/opt/fakelens/releases/$RELEASE_ID"
sudo tar --no-same-owner -xzf "$HOME/server-$RELEASE_ID.tar.gz" -C "/opt/fakelens/releases/$RELEASE_ID"
cd "/opt/fakelens/releases/$RELEASE_ID"
# Aprovisionar api.env, hashes de acceso y deploy.env por canal seguro.
# deploy.env solo dominios; RELEASE_ID externo selecciona imagen ya etiquetada.
export RELEASE_ID
docker compose -p fakelens --env-file /etc/fakelens/deploy.env config --quiet
docker compose -p fakelens --env-file /etc/fakelens/deploy.env build --pull api
docker compose -p fakelens --env-file /etc/fakelens/deploy.env run --rm --no-deps caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
docker compose -p fakelens --env-file /etc/fakelens/deploy.env up -d --wait
docker compose -p fakelens --env-file /etc/fakelens/deploy.env ps
docker stats --no-stream
# Desde otra red
curl --fail --show-error --silent https://api-fakelens.ramosoftechnologies.com/healthz
curl --fail --head https://fakelens.ramosoftechnologies.com/
# Futuro smoke autenticado: solicitar token sin eco, PUT+GET, verificar esquema y fuentes
python scripts/smoke.py --base-url https://api-fakelens.ramosoftechnologies.com
```

Usar una cuenta autorizada para Docker y lectura de configuración; si Docker Manager ya gestiona el stack, usar una única vía de administración. No instalar paquetes de otra versión de Ubuntu sin verificar soporte. Healthcheck interno por Python, sin claves en comandos. Verificar imágenes, volúmenes y compatibilidad de contadores antes del cambio. **Rollback:** esperar operaciones activas, volver al directorio anterior y ejecutar `RELEASE_ID="$PREVIOUS_ID" docker compose -p fakelens --env-file /etc/fakelens/deploy.env up -d --no-build --wait`; restaurar enlace de descarga y comprobar salud y análisis. Conservar volúmenes TLS, versiones y hashes; si es estreno y falla, cerrar API y dejar aviso. No borrar datos.

## 8. Publicación y web

1. Producir ZIP desde staging limpio con manifest.json en raíz, popup.html, popup.css, dist/*.js y los iconos referenciados incluido logo.svg. Sin carpeta contenedora extra, mapas, tests, fuentes de entrenamiento, tokens ni permisos localhost. Sincronizar versión del manifiesto, npm, lock y etiqueta. Comprobar SHA-256, inspeccionar contenido y probar exactamente el ZIP extraído en perfil limpio.
2. **Vía rápida sin republicar el corpus:** alojar ZIP y SHA-256 en la web estática del VPS, tras validar derechos del cliente. No adjuntar credenciales. GitHub Releases añade archivos de código fuente asociados al tag aunque se suba un ZIP limpio; no usar el árbol actual mientras persista la incertidumbre. Alternativa con autorización: repositorio de distribución limpio, sin historial heredado, solo documentación, avisos y versiones del cliente autorizado. Una release privada requiere que el jurado tenga acceso. No se ha creado repositorio, tag ni release.
3. En repositorio de distribución autorizado con tag ya verificado: `gh release create "$RELEASE_ID" "release/FakeLens-$RELEASE_ID.zip" "release/FakeLens-$RELEASE_ID.zip.sha256" --repo "$DIST_REPO" --verify-tag --draft --notes-file release/NOTES.md`. Revisar activos, archivos automáticos y permisos antes de publicar mediante `gh release edit "$RELEASE_ID" --repo "$DIST_REPO" --draft=false`. Enlazar al activo versionado, no al ZIP automático de fuentes. Mantener versión anterior. Estos comandos son posteriores a la autorización de publicación.
4. Web en fakelens.ramosoftechnologies.com: propósito y alcance **textual**, versión, descarga identificable, hash, requisitos, capturas propias opcionales, pasos y solución de errores, contacto y privacidad. Sin formulario abierto, trackers ni acceso a secretos. Instrucciones: descargar, verificar, extraer a carpeta permanente, chrome://extensions → modo desarrollador → Cargar descomprimida → carpeta del manifiesto → configurar acceso → abrir X o pegar texto → revisar y analizar. Para actualizar conservar ruta e ID cuando sea posible y recargar; no prometer migración. Si el navegador administrado bloquea la instalación, verificar otro perfil/equipo autorizado antes de la defensa.

## 9. Prioridad y validación

Ventanas sugeridas de hoy, hora de Lima, no estimación garantizada. Si se reduce el margen, posponer estética, CI y automatización de releases, no autenticación ni ensayo real.

| Hora objetivo | Acción / criterio de salida |
|---|---|
| P0 · hasta 02:00 | Confirmar alcance de tesis, IP, acceso administrativo, proxy/puertos, saldos y contrato de proveedores; verificar una búsqueda y clasificación real autorizada con texto inocuo. Resolver vía de distribución sin ISOT. |
| P0 · 02:00–05:30 | Proteger API y limitar consumo, modo remoto sin artefactos, Docker/HTTPS, cliente por perfil con token y privacidad. Pruebas negativas y de regresión. |
| P0 · 05:30–08:00 | Desplegar solo con autorización, probar DNS/TLS y flujo autenticado externo. Preparar web y ZIP versionado; revisar registros y consumo. |
| P1 · 08:00–09:45 | Instalar desde descarga en otra máquina y red; validar X, persistencia, cierre de popup, cuotas, contingencia y rollback. Entregar instrucciones y acceso por canales separados con autorización. |
| 09:45–11:00 | Congelar versión probada, observar salud y cuota, reservar margen para incidencias. No afirmar entrega completa si falla una condición P0. |

### Checklist automatizado

- [x] Python local: 18 pruebas pasaron con pytest sin caché, ruta de artefacto inexistente, dobles de proveedores y entrenamiento sintético temporal. No se cargaron los joblib del repositorio en esta prueba.
- [x] TypeScript --noEmit correcto. Emisión en memoria idéntica a los 8 JS de dist. Node: 8 pruebas pasaron contra ese dist. Chrome/Playwright: 1 E2E pasó con servidor local simulado (reapertura, suspensión, sincronización e historial). **27 pruebas, ninguna valida las cuentas reales.**
- [x] Estado Git inicial limpio, inventario y análisis heurístico de secretos. Sin cambios rastreados tras pruebas.
- [ ] Instalación limpia Linux y npm ci, dependencias fijadas, Gitleaks redactado, escaneo de imagen, ZIP y contexto sin datos/secretos/localhost. Confirmar que el E2E local nunca llama a producción.
- [ ] API sin credencial, token inválido, expirado, revocado y ajeno; rutas directas y docs cerradas; validar 401/403/404, 409, 413, 422, 429 + Retry-After, 502/503 y no-store. Verificar que el rechazo no consume proveedor.
- [ ] Dos PUT idénticos generan un único trabajo; capacidad llena no acumula tareas; GET no descuenta cuota. Reinicio, expiración, límites diarios persistentes, aislamiento de caché, límites de contexto, Unicode y consultas largas. Sin cuerpos ni claves en logs.
- [ ] Validar Compose y Caddy, límites efectivos, salud, TLS/renovación, redirección, puertos, tiempos, recuperación y rollback. Carga controlada con dobles para no gastar créditos; smoke real acotado independiente, comprobando modelo, evidencia, explicación y consumo.

### Checklist manual

- [ ] Contrastar IP pública con Hostinger, revisar AAAA y certificados en ambos nombres desde otra red; confirmar que no se ofrece el puerto interno.
- [ ] Con PC del autor apagada, descargar desde web sin sesión del autor, comparar hash y cargar ZIP extraído en Chrome limpio. Verificar permisos, aviso, acceso y errores de autenticación.
- [ ] Capturar selección y publicación visible en X, editar y comprobar que no se envían imagen, autor o URL como campos separados. Probar publicación sin texto, página ajena, selección larga, emojis y texto manual. Confirmar qué publicación se analizó.
- [ ] Revisar un caso real con fuentes, abrirlas manualmente y contrastar pertinencia; comprobar que no se presenta el porcentaje como certeza ni se fuerza una conclusión sin evidencia.
- [ ] Cerrar y abrir popup durante operación, reiniciar navegador y recuperar acceso, revisar historial sin nueva consulta, borrar uno/todos y comprobar sesión actual. Verificar que otro perfil no ve el historial.
- [ ] Simular desconexión controlada y caída del servicio en entorno de prueba; comprobar mensajes, ausencia de cobro duplicado y recuperación. Verificar RAM, CPU, tiempos y cuota antes de la demostración.

**Decisión final:** no habilitar acceso público irrestricto. Aprobar solo la evaluación textual restringida tras completar P0 y comprobar el flujo real. La implementación y la publicación quedan pendientes de autorización.
