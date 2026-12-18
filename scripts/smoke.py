"""Explicitly opt in to ONE real analysis. No automatic PUT retries."""
import argparse
import getpass
import json
import sys
import time
import urllib.error
import urllib.request
import uuid

API = "https://api-fakelens.ramosoftechnologies.com"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--real", action="store_true", help="Consume cuota de Tavily y Groq")
    args = parser.parse_args()
    if not args.real or not sys.stdin.isatty():
        parser.error("Solo con autorización y terminal privada: --real")
    client = urllib.request.build_opener(NoRedirect)
    path = API + "/v1/operations/" + str(uuid.uuid4())
    headers = {"Authorization": "Bearer " + getpass.getpass("Token de evaluación: "),
               "Content-Type": "application/json"}
    body = json.dumps({"claim": "Lima es la capital del Perú."}).encode()
    with client.open(urllib.request.Request(path, body, headers, method="PUT"), timeout=10) as r:
        if r.status != 202:
            sys.exit("No se aceptó la operación.")
    end = time.monotonic() + 120
    while time.monotonic() < end:
        with client.open(urllib.request.Request(path, headers=headers), timeout=18) as r:
            if r.status == 202:
                time.sleep(1)
                continue
            result = json.load(r)
            if (r.status != 200 or not result["model"].startswith("groq/") or not result["evidence"]
                    or not result["explanation"] or result["score_calibrated"] is not False
                    or result["label"] not in ("supported", "insufficient", "refuted_misleading")):
                sys.exit("Contrato inesperado.")
            print("OK: clasificación remota, explicación y evidencias. Verifica consumo en las dos cuentas.")
            return
    sys.exit("Tiempo agotado. No se reenvió el texto.")


if __name__ == "__main__":
    try:
        main()
    except urllib.error.HTTPError as error:
        sys.exit(f"HTTP {error.code}. No se reintentó el envío.")
    except Exception as error:
        sys.exit("No se completó la prueba: " + type(error).__name__)
