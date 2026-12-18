# FakeLens v0.2.0 · Implementación para producción

**Fase 2 · 18/12/2026, Lima · base 90c4ade · cambios locales.** Listo para un despliegue controlado con validaciones pendientes, no para declarar que ya funciona en Internet. No se accedió al VPS, no se usaron cuentas de IA, no se publicaron versiones, no hubo push ni cambios de visibilidad, historial, datasets o modelos. La evaluación es exclusivamente textual: no existe análisis de imagen, video o audio.

## 1. Entrega verificada

Directorio absoluto: `E:\Tesis\FakeLens\release\`. No transferir el árbol de trabajo. El servidor incorpora el mismo ZIP, por lo que al VPS solo deben ir el TAR y su comprobante. El ZIP independiente es para instalación manual desde Chrome.

| Archivo local | Bytes | SHA-256 |
|---|---:|---|
| [FakeLens-v0.2.0.zip](release/FakeLens-v0.2.0.zip) | 26.827 | `3216faf9a3509853cce969727db85a08e9d7bf719b277300292c32f9c6bb0c86` |
| [server-v0.2.0.tar.gz](release/server-v0.2.0.tar.gz) | 51.146 | `bb793b8bd6d5e66eccfc7fc8a42a2284b79c6c5cbd97d3516036871979c42031` |

- `E:\Tesis\FakeLens\release\FakeLens-v0.2.0.zip` y [comprobante](release/FakeLens-v0.2.0.zip.sha256) con sufijo .sha256.
- `E:\Tesis\FakeLens\release\server-v0.2.0.tar.gz` y [comprobante](release/server-v0.2.0.tar.gz.sha256) con sufijo .sha256.
- Copia para servir en `web/downloads/`. URL **prevista, no publicada**: https://fakelens.ramosoftechnologies.com/downloads/FakeLens-v0.2.0.zip. SHA-256 en la página y junto al ZIP. Aplicar control de versiones al cambiar contenidos. Los hashes verifican integridad, no sustituyen SSH verificado ni la autenticidad del canal de entrega.
- El enlace al repositorio se mantiene desactivado en el pie de página por falta de acreditación de derechos sobre ISOT y derivados. Tras revisión, sustituir el aviso por el enlace al [repositorio](https://github.com/FrancoAMR/FakeLens) y reconstruir el TAR. No se ha creado release ni se declara presencia en Chrome Web Store.

## 2. Decisiones y controles

**Camino de datos.** Captura explícita o entrada manual → revisión y confirmación en Chrome → PUT autenticado a la API → Tavily → Groq → GET por UUID → explicación y enlaces en IndexedDB. No se envía multimedia. La salida estructurada estricta del modelo predeterminado figura en la [documentación de Groq](https://console.groq.com/docs/structured-outputs). Se contemplan 429 y límites 432/433 de [Tavily](https://docs.tavily.com/documentation/api-reference/endpoint/search). Esto no valida las credenciales. No se sustituyen fallos por predicciones locales ni simulaciones.

**Acceso.** Modo remoto obligatorio en Compose, sin lectura del fichero .env del proyecto. Fallo de arranque ante claves ausentes o cuotas no positivas. Cada acceso se genera con 32 bytes aleatorios, se muestra una vez en TTY y se almacena como SHA-256 de un secreto de alta entropía, no como contraseña humana. Alias únicos, vencimiento y revocación en SQLite, volumen state; permisos restrictivos. Revisión en PUT y GET y tras la espera de GET. Alias como parte de la clave tanto de caché como de operación. La sesión del navegador guarda el token únicamente en chrome.storage.session; los textos y el historial son propios del perfil de Chrome, no del alias. Usar perfiles separados y borrar los datos tras la evaluación. Al perder la sesión de acceso se espera la reintroducción del token para consultar el ID pendiente sin otro PUT.

**Disponibilidad y coste.** Un proceso Uvicorn, una inferencia simultánea; 429 sin cola si está ocupado. Hasta 128 operaciones en memoria, vencimiento 300 s tras acabar; caché de 128 resultados con validez lógica de 300 s y depuración al consultar. Reiniciar pierde ambos; no se reenvía automáticamente. La idempotencia dura mientras exista el ID. 30 consultas GET y 12 PUT por minuto y alias, 90 peticiones de API/min por IP y 30 de salud/min por IP; 3 altas/min por alias y 6 por IP. Ventanas en memoria acotadas, cuotas diarias transaccionales por usuario y global persistentes, reinicio del día a 00:00 UTC (19:00 de Lima). Rechazos por capacidad no crean tarea. Las repeticiones de un ID admitido no descuentan otra cuota, aunque sí cuentan para el límite de peticiones. Una alta nueva se cobra localmente aunque falle el proveedor.

**Perímetro.** Solo Caddy publica 80/443 TCP. Red bridge privada con salida HTTPS, no internal:true porque la API debe contactar proveedores. IP fija de Caddy como único proxy de confianza. GET /healthz público devuelve estado y model_ready, sin llamada facturable. PUT y GET de /v1/operations/{uuid} con Bearer; la web solo distribuye, sin CORS abierto. No se registra /v1/analyze ni documentación en remoto. Cuerpo máximo 16 KiB, 2.000 caracteres, espera GET 12 s, plazo por proveedor de hasta 30 s dentro de presupuesto de 75 s, máximo 512 KiB por respuesta externa, validación del contenido y límite de contexto. Sin logs de acceso de Uvicorn, sin volcado de respuestas de proveedor ni valores rechazados en errores de validación. No habilitar trazas de depuración en producción.

**Cliente y web.** Perfiles separados: dist para pruebas locales; build/production con URL HTTPS fija y permiso exclusivo de API. activeTab y scripting bajo gesto, alarms para recuperar, storage para sesión. Sin permisos permanentes de X ni scripts remotos. Confirmación muestra el envío; la captura avisa del recorte. Historial, borrador, tema y token se pueden borrar conjuntamente, sin cancelar lo ya enviado. Web estática sin JS, fuentes remotas ni analítica; incluye instalación, guía de evaluación, hash, privacidad, preguntas frecuentes y alcance real.

## 3. Archivos del cambio

- **Backend nuevos:** [access.py](backend/app/access.py), [guard.py](backend/app/guard.py), [provider.py](backend/app/provider.py), [test_production.py](backend/tests/test_production.py), [Dockerfile](backend/Dockerfile), [.dockerignore](backend/.dockerignore), [requirements-prod.lock](backend/requirements-prod.lock).
- **Backend modificados:** [main.py](backend/app/main.py), [operations.py](backend/app/operations.py), [groq_client.py](backend/app/groq_client.py), [search.py](backend/app/search.py), [test_groq_client.py](backend/tests/test_groq_client.py), [plantilla local](backend/.env.example). Entrenamiento y baseline quedan solo en investigación.
- **Infraestructura nueva:** [compose.yaml](compose.yaml), [Caddyfile](deploy/Caddyfile), [variables de despliegue](deploy/.env.example), [plantilla API](deploy/api.env.example), [check.py](deploy/check.py), [RUNBOOK.md](deploy/RUNBOOK.md).
- **Extensión nuevos:** [config.ts](extension/src/config.ts), [access.ts](extension/src/access.ts), [profile.mjs](extension/scripts/profile.mjs), [production.e2e.js](extension/tests/production.e2e.js).
- **Extensión modificados:** [manifest.json](extension/manifest.json), [package.json](extension/package.json), [lock](extension/package-lock.json), [popup.html](extension/popup.html), [popup.css](extension/popup.css), [analysis.ts](extension/src/analysis.ts), [background.ts](extension/src/background.ts), [operations.ts](extension/src/operations.ts), [popup.ts](extension/src/popup.ts), [storage.ts](extension/src/storage.ts), [browser.e2e.js](extension/tests/browser.e2e.js).
- **Web y herramientas nuevas:** [index.html](web/index.html), [privacidad.html](web/privacidad.html), [styles.css](web/styles.css), [logo.svg](web/logo.svg), [lens.svg](web/lens.svg), [package.py](scripts/package.py), [test_package.py](scripts/test_package.py), [smoke.py](scripts/smoke.py), este informe. Modificados [README](README.md) y [.gitignore](.gitignore). Binarios de validación, entornos temporales y artefactos generados ignorados por Git; el TAR contiene solo la lista permitida.

## 4. Evidencia local

| Comprobación | Resultado |
|---|---|
| Backend, incluyendo pruebas previas | 26/26. Autenticación, revocación, caducidad, validación, aislamiento de caché y resultados, cuota tras reabrir SQLite, límite global, idempotencia, exclusión concurrente, 429, redacción, transporte HTTP local y límites. |
| Node e IndexedDB | 8/8. Transiciones, historial, interrupción, respuestas inválidas y recuperación. |
| Chrome local y Chrome con ZIP real | 2/2. Captura sobre página de prueba, confirmación/cancelación, cierre, dos ventanas, suspensión, recuperación, token temporal, expiración/revocación comunicada, recuperación tras perder token solo por GET y borrado. El ZIP se extrajo en perfil temporal con red bloqueada y respuestas controladas. |
| Paquetes | 2/2. Listas cerradas, entradas regulares, comprobantes, hash web, igualdad de ZIP interno, manifiesto, patrones de credenciales, comparación con claves locales y detección de direcciones de desarrollo. Controles heurísticos, no garantía matemática de ausencia de secretos. |
| Total | **38/38 pruebas**. Además pasaron typecheck, compilaciones, git diff --check y reproducción local de los dos hashes. |
| Instalaciones | npm ci limpio con scripts de instalación deshabilitados; Python 3.12 en venv vacío con --require-hashes y pip check. Descarga y resolución en seco de ruedas Linux x86_64 desde Windows. Arranque del código extraído en entorno limpio sin sklearn/joblib con claves efímeras ficticias y sin análisis externo. |
| Infraestructura | Docker Compose 5.8.1 config --quiet y config JSON con plantilla vacía, comprobación de puertos, CPU, PID y RAM declarados. Caddy 2.11.9 validate del original. Herramientas de validación descargadas con comprobación SHA-256 de los activos oficiales. |
| Integración local | Sobre TAR extraído, Caddy y Uvicorn nativos en loopback, copia temporal adaptada a HTTP y puertos locales: /ready 200, /healthz 200, /docs 404, POST síncrono 404, operación sin token 401, web y ZIP 200, bytes idénticos. No equivale a probar ACME ni Docker. |
| Sitio en Chrome | 360, 768 y 1280 px sin desplazamiento horizontal en página ni privacidad. Imágenes cargadas y SHA-256 de la descarga coincidente. |

### Reproducir desde PowerShell, sin usar créditos

Usar Python 3.12, Node 22 o posterior y Chrome. La suite local necesita el puerto 8000 libre. El entorno de desarrollo requiere los paquetes de investigación, no instalarlos en producción.

```powershell
Set-Location E:\Tesis\FakeLens
$env:FAKELENS_MODE = 'local'
$env:FAKELENS_MODEL_PATH = 'absent-test-only.joblib'
Push-Location backend
.\.venv\Scripts\python.exe -m pytest -q
Pop-Location
npm.cmd --prefix extension ci --ignore-scripts --no-audit --no-fund
npm.cmd --prefix extension run typecheck
npm.cmd --prefix extension test
npm.cmd --prefix extension run test:e2e
npm.cmd --prefix extension run test:production
python scripts/package.py
python scripts/test_package.py
Get-FileHash release/*.zip,release/*.gz -Algorithm SHA256
```

### Pendientes y criterios de salida

- No hay daemon Docker local ni WSL operativo. No se construyó ni ejecutó la imagen Linux. La configuración se validó; **no** se comprobó aún la aplicación real de cgroups, volumen, reinicios, permisos dentro del contenedor o emisión de certificados. Ejecutar el verificador del anexo en el VPS, no solo config.
- No se comprobó con proveedores reales: claves, cuota, coste, latencia, textos largos y veracidad de fuentes siguen pendientes. La prueba smoke independiente requiere --real, terminal y autorización adicional. No se ha emitido ningún acceso real para el jurado.
- No se ha probado el DOM de X en vivo, un navegador institucional ni la entrega desde otra red. Las pruebas locales no certifican precisión científica ni disponibilidad pública. No hay alta disponibilidad: un reinicio interrumpe operaciones. No publicar el código de investigación o releases derivados hasta revisar derechos.
- **Criterio de aprobación:** HTTPS válido en ambos nombres y descarga íntegra desde otra red; límites efectivos verificados; sin puerto de API expuesto; acceso revocable; un análisis real con fuentes y explicación desde Chrome con el equipo del autor apagado. Si alguno falla, mantener la evaluación cerrada.

## 5. Variables y presupuesto

| Ubicación | Variables |
|---|---|
| /etc/fakelens/api.env, modo 0600 | GROQ_API_KEY y TAVILY_API_KEY obligatorias; GROQ_MODEL por defecto openai/gpt-oss-20b, FAKELENS_CONTEXT_BYTES=12000 (1024–64000), FAKELENS_DAILY_LIMIT=20, FAKELENS_GLOBAL_DAILY_LIMIT=50. Ajustar al saldo. No copiar las claves a web ni ZIP. |
| Compose | FAKELENS_MODE=remote, FAKELENS_DB=/state/access.sqlite3, FORWARDED_ALLOW_IPS=172.30.91.2. El directorio de secretos es externo. |
| deploy/.env.example | RELEASE_ID=v0.2.0, WEB_DOMAIN y API_DOMAIN con los dos dominios confirmados, API_ENV_FILE=/etc/fakelens/api.env. No contiene secretos. |
| Cliente | URL de producción fijada al compilar. Acceso individual introducido en el popup, no es una variable de compilación. |

Host confirmado por el propietario: Ubuntu 26.04.1, 1 vCPU, 3,8 GiB RAM total, 3,2 disponibles, 46 GB libres, Docker 29.10.2 y Compose 5.8.1. API limitada a 1 GiB/0,80 CPU/128 PID y Caddy a 256 MiB/0,20 CPU/128 PID, sin GPU. Límites combinados de RAM de contenedores: 1,25 GiB, no reserva ni medición. Estimación para uso secuencial: API 150–600 MiB y Caddy 30–150 MiB, más sistema y Docker. Reservar 2–5 GB para builds e imágenes y margen para logs y certificados. No entrenar en el host. Las cuotas externas y la inferencia en serie son el límite práctico.

## 6. Checklist manual de aceptación

- [ ] Verificar SSH, IPv4, posibles AAAA, subred privada libre, firewall, recursos y TLS de ambos dominios. Comprobar límites y salud de contenedores y puertos desde otra red.
- [ ] Verificar que la API rechaza accesos ausentes, inválidos y revocados y que no se muestran secretos en registros. Revisar contadores tras reinicio en una ventana sin operaciones.
- [ ] Descargar el ZIP desde el sitio, comparar SHA-256, extraer y cargar en un perfil nuevo. Verificar que Chrome permite modo desarrollador y que no pide permisos permanentes de X.
- [ ] Con autorización de consumo, ejecutar la prueba real, contrastar las fuentes, revisar latencia y saldo y revocar el acceso de prueba.
- [ ] Autor desconectado: token del evaluador, texto en español, selección y publicación visible, edición, recorte, confirmación y cancelación. Verificar el tratamiento de publicaciones sin texto.
- [ ] Cerrar y abrir popup, comprobar historial, reinicio del navegador, solicitud del token y recuperación sin doble envío. Comprobar error de cuota y conexión caída sin consumir crédito adicional deliberadamente.
- [ ] Borrado integral, tema, ausencia de token tras reinicio, privacidad y no compartir perfiles. Revisar que la web no promete análisis visual ni publicación en tienda.
- [ ] Comprobar procedimiento de pausa/rollback, conservación de volúmenes, contacto privado para revocación y saldo antes de la defensa.

## 7. Anexo operativo: transferencia, credenciales, despliegue, accesos y rollback

Copia del [manual incluido en el TAR](deploy/RUNBOOK.md). **No ejecutado sobre el VPS.** Los comandos remotos son para la fase siguiente.


Ejecutar **solo en la fase de despliegue autorizada**. El TAR incluye el sitio, el ZIP y el código remoto, pero no las credenciales, el entorno de desarrollo ni los datasets. Requiere Linux amd64, Docker Compose con env_file raw, Python 3 del host y HTTPS saliente. Mantener un proceso y una réplica.

### Transferencia desde PowerShell

En la raíz del proyecto, usar un destino SSH ya conocido. Verificar la huella del host contra hPanel por un canal de confianza. No aceptar cambios de huella sin verificarlos. No copiar el checkout.

```powershell
$Destino = Read-Host 'Usuario@host SSH'
$Paquete = 'server-v0.2.0.tar.gz'
$Esperado = ((Get-Content "release/$Paquete.sha256" -Raw) -split '\s+')[0]
if ((Get-FileHash "release/$Paquete" -Algorithm SHA256).Hash -ne $Esperado) { throw 'SHA-256 incorrecto' }
ssh -o StrictHostKeyChecking=yes $Destino 'umask 077; mkdir -p "$HOME/fakelens-inbox"'
if ($LASTEXITCODE) { throw 'Comprobar SSH' }
scp -o StrictHostKeyChecking=yes "release/$Paquete" "release/$Paquete.sha256" "${Destino}:fakelens-inbox/"
if ($LASTEXITCODE) { throw 'No se completó la transferencia' }
ssh -o StrictHostKeyChecking=yes $Destino
```

### Preparación en Ubuntu

Usar Bash. Detenerse ante cualquier error; no habilitar trazas. Comparar también el hash con el informe local. Verificar A y AAAA, 80 y 443 libres, red 172.30.91.0/24 sin colisiones, firewall del proveedor permitiendo 80/443 TCP y restringiendo SSH. No publicar 8000 ni 8081. No habilitar otro proxy.

```bash
set -euo pipefail
cd "$HOME/fakelens-inbox"
sha256sum -c server-v0.2.0.tar.gz.sha256
sha256sum server-v0.2.0.tar.gz
tar -tzf server-v0.2.0.tar.gz
test "$(uname -m)" = x86_64
sudo docker version
sudo docker compose version
sudo docker ps
sudo ss -lntp
ip route
sudo docker network ls
free -h
df -h /
getent ahosts fakelens.ramosoftechnologies.com
getent ahosts api-fakelens.ramosoftechnologies.com
sudo install -d -m 755 /opt/fakelens/releases
sudo mkdir -m 755 /opt/fakelens/releases/v0.2.0
sudo tar --no-same-owner -xzf server-v0.2.0.tar.gz -C /opt/fakelens/releases/v0.2.0
cd /opt/fakelens/releases/v0.2.0
(cd web/downloads && sha256sum -c FakeLens-v0.2.0.zip.sha256)
sudo install -d -m 700 /etc/fakelens
if ! sudo test -e /etc/fakelens/api.env; then
  sudo install -m 600 deploy/api.env.example /etc/fakelens/api.env
fi
sudoedit /etc/fakelens/api.env
sudo chmod 600 /etc/fakelens/api.env
```

En el editor privado introducir **solo** GROQ_API_KEY, TAVILY_API_KEY, GROQ_MODEL, FAKELENS_CONTEXT_BYTES, FAKELENS_DAILY_LIMIT y FAKELENS_GLOBAL_DAILY_LIMIT según la plantilla. Una línea NOMBRE=valor, sin comillas, export, espacios externos ni expansiones. Comprobar créditos y fijar cuotas por debajo del saldo; 20 por alias y 50 global son topes iniciales, no saldo garantizado. Guardar y cerrar sin compartir pantalla. No usar argumentos de shell, archivos reales dentro de releases, logs de terminal, editores con copia en nube ni capturas. Administradores de Docker pueden leer el entorno. Las claves pertenecen solo al backend. Para rotarlas, sustituir en el editor, recrear la API y revocar las anteriores en el proveedor. En caso de filtración, revocar de inmediato.

### Arranque y comprobación

Cada directorio versionado lleva deploy/.env.example **sin secretos** con dominios, versión y ruta del fichero externo. No cambiar el nombre del proyecto, que conserva los volúmenes. La función usa el directorio de versión actual. Se reservan 172.30.91.2 para Caddy y 172.30.91.3 para la API; la asignación dinámica queda en la mitad superior de la subred. Si ya está corriendo Caddy, validar una nueva configuración en un contenedor temporal sin unirse a su red en vez de reutilizar su dirección fija. No imprimir config sin --quiet ni docker inspect sin filtro.

```bash
cd /opt/fakelens/releases/v0.2.0
fakelens_compose() { sudo docker compose -p fakelens --env-file deploy/.env.example "$@"; }
fakelens_compose config --quiet
fakelens_compose build --pull api
fakelens_compose pull caddy
fakelens_compose run --rm --no-deps caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
fakelens_compose up -d --wait --wait-timeout 150
fakelens_compose ps
sudo python3 deploy/check.py
sudo docker stats --no-stream
curl -fsSI https://fakelens.ramosoftechnologies.com/
curl -fsS https://api-fakelens.ramosoftechnologies.com/healthz
curl -sS -o /dev/null -w '%{http_code}\n' https://api-fakelens.ramosoftechnologies.com/docs
curl -sS -o /dev/null -w '%{http_code}\n' https://api-fakelens.ramosoftechnologies.com/v1/operations/00000000-0000-4000-8000-000000000000
```

Esperado: web 200, salud 200 con model_ready true, documentación 404, operación sin token 401. El certificado inicial puede tardar; verificar ambos FQDN desde otra red sin ignorar TLS. La salud no prueba saldo ni validez de las claves. Si falla la emisión, revisar DNS, IPv6, conectividad de entrada, hora y registros de Caddy. No abrir puertos de diagnóstico. Comprobar cgroups v2, un solo worker y ausencia de reinicios. Un estado unhealthy por sí solo no reinicia Docker; investigar antes de recrear.

### Emisión y revocación

Terminal interactiva privada, sin grabación ni redirecciones. Usar alias seudónimos únicos; el token se muestra una vez al operador y no se puede recuperar de la base. Entregar por un canal privado autorizado, separado del ZIP. No insertar el token en enlaces ni en la web.

```bash
cd /opt/fakelens/releases/v0.2.0
fakelens_compose() { sudo docker compose -p fakelens --env-file deploy/.env.example "$@"; }
fakelens_compose exec api python -m app.access issue jurado01 --hours 24
```

Para revocar inmediatamente en las nuevas solicitudes, sin reinicio:

```bash
fakelens_compose exec api python -m app.access revoke jurado01
```

Para renovar, revocar y emitir con otro alias. Caducidad 1–720 horas. El token identifica al evaluador; no compartir perfiles de Chrome. Las tareas ya enviadas pueden terminar. SQLite en el volumen state guarda hashes y contadores. No restablecer el volumen al actualizar: se perderían revocaciones y cuotas. Los límites diarios usan UTC, no hora peruana. Cada operación nueva aceptada consume cuota, incluso si después falla o acierta caché; un mismo ID aceptado no vuelve a consumir durante su vigencia. Conservar copia protegida de SQLite mediante su API de backup antes de futuras migraciones, y de los volúmenes de certificados. No incluirlos en paquetes.

### Prueba real y monitorización

Solo con autorización de consumo: emitir un alias de prueba distinto; desde el proyecto en la estación del operador ejecutar `python scripts/smoke.py --real` en terminal privada. El script pide token sin eco y usa una afirmación pública fija. No reintenta el envío. Verificar créditos/uso en ambos proveedores y revocar el alias de prueba. Si ya estaba en caché, usar un alias de prueba nuevo para comprobar la ruta sin caché. Después probar el ZIP real en Chrome y desde otra red, sin la máquina de desarrollo encendida.

Vigilar 429, 502/503, RAM, CPU, espacio y saldo. Si se agota, pausar acceso o reducir cuotas, nunca sustituir el análisis. Tras editar api.env: `fakelens_compose up -d --force-recreate --wait api`; se interrumpen operaciones en memoria. Para cambios de Caddy o web recrear caddy. Mantener certs y config. El acceso administrativo de Caddy está desactivado.

### Rollback

Esperar hasta que terminen los trabajos. Conservar imagen y carpeta previas. Solo si existe una versión anterior probada con el mismo formato de estado, seleccionar su carpeta, no la etiqueta actual:

```bash
read -r -p 'Versión anterior (vX.Y.Z): ' anterior
[[ "$anterior" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || exit 1
cd "/opt/fakelens/releases/$anterior"
fakelens_compose() { sudo docker compose -p fakelens --env-file deploy/.env.example "$@"; }
fakelens_compose config --quiet
fakelens_compose up -d --no-build --force-recreate --wait --wait-timeout 150
sudo python3 deploy/check.py
curl -fsS https://api-fakelens.ramosoftechnologies.com/healthz
```

La web vuelve a servir el ZIP de esa versión. Validar su hash y comunicar la recarga a los evaluadores. Un ZIP ya descargado no se actualiza solo. En el estreno no hay versión previa: desde la carpeta actual ejecutar `fakelens_compose stop api` para cortar consumo o `fakelens_compose stop` para retirar también las descargas. No usar down -v, prune ni borrar volúmenes. No revertir revocaciones al recuperar una copia.
