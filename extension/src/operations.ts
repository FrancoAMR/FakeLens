import { API, parseAnalysisResponse, type Completed, type Failure, type Running } from "./analysis.js";

const maxWait = 120_000;
const interrupted = "Análisis interrumpido. No se pudo recuperar la operación. Puedes reintentarlo.";

async function readStatus(url: string, headers: Record<string, string>): Promise<Response> {
  const get = () => fetch(url, { headers, redirect: "error", credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(18_000) });
  try {
    return await get();
  } catch {
    // A transport failure does not tell us whether the provider finished.
    // Retry one read only, never the submission or an HTTP error (e.g. 429).
    return get();
  }
}

function serviceError(response: Response): string {
  switch (response.status) {
    case 401: return "Acceso no válido. Introduce tu token en Configuración.";
    case 403: return "Acceso vencido o revocado. Solicita un nuevo token al responsable.";
    case 413: case 422: return "Revisa el texto. Debe contener entre 1 y 2.000 caracteres.";
    case 429: {
      const delay = response.headers.get("Retry-After");
      return delay && /^\d+$/.test(delay)
        ? `Límite de consultas alcanzado. Espera ${delay} s antes de reintentar.`
        : "Límite de consultas alcanzado. Inténtalo más tarde.";
    }
    case 503: return "Servicio temporalmente no disponible. Inténtalo más tarde.";
    case 502: return "No se pudieron recuperar fuentes o completar el análisis con Groq.";
    case 404: return "El servicio no reconoce esta operación. Comprueba la versión de la extensión.";
    default: return "No se pudo completar el análisis. Inténtalo de nuevo.";
  }
}

export async function runOperation(job: Running, submit: boolean, token = ""): Promise<Completed | Failure> {
  const headers: Record<string, string> = token ? { Authorization: "Bearer " + token } : {};
  const url = `${API}/v1/operations/${encodeURIComponent(job.id)}`;
  const fail = (status: Failure["status"], message: string, finishedAt = Date.now()): Failure =>
    ({ ...job, status, message, finishedAt });
  try {
    if (submit) {
      const response = await fetch(url, {
        method: "PUT",
        headers: { ...headers, "Content-Type": "application/json" },
        redirect: "error", credentials: "omit",
        body: JSON.stringify({ claim: job.text.trim(), source: "manual", language: "es" }),
        signal: AbortSignal.timeout(10_000),
      }).catch(() => undefined);
      // Even a lost PUT response can mean the server already accepted the ID.
      if (response && !response.ok) return fail("error", serviceError(response));
    }
    // On wake, always try one read, even after the deadline: the API may
    // already have a result. Never enqueue work when restoring a session.
    do {
      const response = await readStatus(url, headers);
      if (response.status === 202) continue;
      if (response.status === 404 || response.status === 410) return fail("interrupted", interrupted);
      const timestamp = Number(response.headers.get("X-FakeLens-Finished-At"));
      const finishedAt = timestamp >= job.startedAt && timestamp <= Date.now() ? timestamp : Date.now();
      if (!response.ok) return fail("error", serviceError(response), finishedAt);
      try {
        const result = parseAnalysisResponse(await response.json());
        return { ...job, status: "completed", finishedAt, result };
      } catch {
        return fail("error", "La respuesta no es compatible con el servicio de análisis.");
      }
    } while (Date.now() - job.startedAt < maxWait);
    return fail("interrupted", "Análisis interrumpido por tiempo de espera agotado. Puedes reintentarlo.");
  } catch {
    return fail("interrupted", "Análisis interrumpido. Comprueba la conexión con el backend y reintenta.");
  }
}
