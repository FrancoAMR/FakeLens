import { API, parseAnalysisResponse, type Completed, type Failure, type Running } from "./analysis.js";

const maxWait = 120_000;
const interrupted = "Análisis interrumpido. No se pudo recuperar la operación. Puedes reintentarlo.";

async function readStatus(url: string): Promise<Response> {
  const get = () => fetch(url, { cache: "no-store", signal: AbortSignal.timeout(18_000) });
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
    case 429: {
      const delay = response.headers.get("Retry-After");
      return delay && /^\d+$/.test(delay)
        ? `Límite de consultas alcanzado. Espera ${delay} s antes de reintentar.`
        : "Límite de consultas alcanzado. Inténtalo más tarde.";
    }
    case 503: return "El backend está conectado, pero no hay un modelo disponible.";
    case 502: return "No se pudieron recuperar fuentes o completar el análisis con Groq.";
    case 404: return "Actualiza el backend local para habilitar las operaciones en segundo plano.";
    default: return "No se pudo completar el análisis. Inténtalo de nuevo.";
  }
}

export async function runOperation(job: Running, submit: boolean): Promise<Completed | Failure> {
  const url = `${API}/v1/operations/${encodeURIComponent(job.id)}`;
  const fail = (status: Failure["status"], message: string, finishedAt = Date.now()): Failure =>
    ({ ...job, status, message, finishedAt });
  try {
    if (submit) {
      const response = await fetch(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ claim: job.text.trim(), source: "manual", language: "es" }),
        signal: AbortSignal.timeout(10_000),
      }).catch(() => undefined);
      // Even a lost PUT response can mean the server already accepted the ID.
      if (response && !response.ok) return fail("error", serviceError(response));
    }
    // On wake, always try one read, even after the deadline: the API may
    // already have a result. Never enqueue work when restoring a session.
    do {
      const response = await readStatus(url);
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
