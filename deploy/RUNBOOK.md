# FakeLens v0.2.0 · Operación de la evaluación textual

Ejecutar **solo en la fase de despliegue autorizada**. El TAR incluye el sitio, el ZIP y el código remoto, pero no las credenciales, el entorno de desarrollo ni los datasets. Requiere Linux amd64, Docker Compose con env_file raw, Python 3 del host y HTTPS saliente. Mantener un proceso y una réplica.

## Transferencia desde PowerShell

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

## Preparación en Ubuntu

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

## Arranque y comprobación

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

## Emisión y revocación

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

## Prueba real y monitorización

Solo con autorización de consumo: emitir un alias de prueba distinto; desde el proyecto en la estación del operador ejecutar `python scripts/smoke.py --real` en terminal privada. El script pide token sin eco y usa una afirmación pública fija. No reintenta el envío. Verificar créditos/uso en ambos proveedores y revocar el alias de prueba. Si ya estaba en caché, usar un alias de prueba nuevo para comprobar la ruta sin caché. Después probar el ZIP real en Chrome y desde otra red, sin la máquina de desarrollo encendida.

Vigilar 429, 502/503, RAM, CPU, espacio y saldo. Si se agota, pausar acceso o reducir cuotas, nunca sustituir el análisis. Tras editar api.env: `fakelens_compose up -d --force-recreate --wait api`; se interrumpen operaciones en memoria. Para cambios de Caddy o web recrear caddy. Mantener certs y config. El acceso administrativo de Caddy está desactivado.

## Rollback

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
