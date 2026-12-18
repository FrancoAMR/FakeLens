"""Build deterministic allow-listed archives. Run after npm run build:prod."""
import argparse
import gzip
import hashlib
import io
import json
from pathlib import Path
import re
import tarfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
CLIENT = ROOT / "extension/build/production"
OUT = ROOT / "release"
WEB = ROOT / "web"
API = "https://api-fakelens.ramosoftechnologies.com"
VERSION = "v" + json.loads((ROOT / "extension/package.json").read_text())["version"]
ZIP = f"FakeLens-{VERSION}.zip"
SERVER = f"server-{VERSION}.tar.gz"
EXT_FILES = [
    "manifest.json", "popup.html", "popup.css", "icons/logo.svg",
    *[f"icons/icon-{n}.png" for n in (16, 32, 48, 128)],
    *[f"dist/{name}.js" for name in
      "access analysis background config history operations popup result storage ui".split()],
]
SERVER_FILES = [
    "compose.yaml", "backend/Dockerfile", "backend/.dockerignore", "backend/requirements-prod.lock",
    *[f"backend/app/{name}.py" for name in
      "__init__ access groq_client guard main operations provider schemas search".split()],
    "deploy/Caddyfile", "deploy/.env.example", "deploy/api.env.example", "deploy/RUNBOOK.md",
    "deploy/check.py", "scripts/smoke.py",
    "web/index.html", "web/privacidad.html", "web/styles.css", "web/logo.svg", "web/lens.svg",
    f"web/downloads/{ZIP}", f"web/downloads/{ZIP}.sha256",
]


def sha(data):
    return hashlib.sha256(data).hexdigest()


def inspect(name, data):
    if re.search(rb"(?i)localhost|127\.0\.0\.1|(?:gsk_|tvly-|ghp_|github_pat_)[\w-]{12,}|"
                 rb"-----BEGIN [A-Z ]*PRIVATE KEY|Bearer\s+[\w-]{32,}|"
                 rb"(?m:^(?:GROQ_API_KEY|TAVILY_API_KEY)\s*=[^\r\n\s]+)", data):
        raise ValueError("Contenido no permitido: " + name)
    env = ROOT / "backend/.env"
    if env.is_file():
        for line in env.read_bytes().splitlines():
            key, _, value = line.partition(b"=")
            value = value.strip().strip(b"""'" """)
            if b"KEY" in key and len(value) > 8 and value in data:
                raise ValueError("Credencial local en " + name)


def read(base, name):
    path = base / name
    if path.is_symlink() or not path.resolve().is_relative_to(base.resolve()):
        raise ValueError(name)
    data = path.read_bytes()
    if not name.endswith((".png", ".zip")):
        data = data.replace(b"\r\n", b"\n")
    inspect(name, data)
    return data


def save(name, data):
    OUT.mkdir(exist_ok=True)
    digest = sha(data)
    (OUT / name).write_bytes(data)
    (OUT / (name + ".sha256")).write_bytes(f"{digest}  {name}\n".encode())
    print(name, digest)
    return digest


def extension():
    manifest = json.loads(read(CLIENT, "manifest.json"))
    if (manifest["host_permissions"] != [API + "/*"] or "v" + manifest["version"] != VERSION
            or set(manifest["permissions"]) != {"activeTab", "scripting", "alarms", "storage"}
            or API.encode() not in read(CLIENT, "dist/config.js")
            or b"requiresAccess = true" not in read(CLIENT, "dist/config.js")):
        raise ValueError("Perfil incorrecto")
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as output:
        for name in EXT_FILES:
            output.writestr(zipfile.ZipInfo(name), read(CLIENT, name), zipfile.ZIP_DEFLATED)
    return save(ZIP, buf.getvalue())


def server():
    digest = extension()
    downloads = WEB / "downloads"
    downloads.mkdir(exist_ok=True)
    for name in (ZIP, ZIP + ".sha256"):
        (downloads / name).write_bytes((OUT / name).read_bytes())
    index = WEB / "index.html"
    html = index.read_text(encoding="utf8")
    html, count = re.subn(r'(<code id="checksum">)[^<]*', lambda m: m[1] + digest, html)
    if count != 1 or f"downloads/{ZIP}" not in html or f"RELEASE_ID={VERSION}" not in read(ROOT, "deploy/.env.example").decode():
        raise ValueError("Versión web o despliegue incompatible")
    index.write_text(html, encoding="utf8", newline="\n")
    buf = io.BytesIO()
    with gzip.GzipFile(fileobj=buf, mode="wb", mtime=0) as gz, tarfile.open(fileobj=gz, mode="w") as out:
        for name in SERVER_FILES:
            data = read(ROOT, name)
            info = tarfile.TarInfo(name)
            info.size = len(data)
            info.mode = 0o644
            out.addfile(info, io.BytesIO(data))
    save(SERVER, buf.getvalue())


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--extension", action="store_true")
    args = parser.parse_args()
    extension() if args.extension else server()
