type AnalysisLabel = "supported" | "refuted_misleading" | "insufficient";

interface AnalysisResponse {
  request_id: string;
  model: string;
  label: AnalysisLabel;
  score: number;
  score_calibrated: boolean;
  explanation: string | null;
  evidence: string[];
  limitations: string[];
}

declare const chrome: {
  tabs: {
    query(queryInfo: { active: boolean; lastFocusedWindow: boolean }): Promise<Array<{ id?: number; url?: string }>>;
  };
  scripting: {
    executeScript<T>(details: {
      target: { tabId: number };
      func: () => T;
    }): Promise<Array<{ result?: T }>>;
  };
};

const form = document.querySelector<HTMLFormElement>("#analysis-form");
const claimInput = document.querySelector<HTMLTextAreaElement>("#claim");
const submitButton = document.querySelector<HTMLButtonElement>("#analyze");
const captureButton = document.querySelector<HTMLButtonElement>("#capture");
const resultSection = document.querySelector<HTMLElement>("#result");

if (!form || !claimInput || !submitButton || !captureButton || !resultSection) {
  throw new Error("No se pudo inicializar la interfaz de FakeLens.");
}

const formElement = form;
const claimElement = claimInput;
const buttonElement = submitButton;
const captureElement = captureButton;
const resultElement = resultSection;

const labelText: Record<AnalysisLabel, string> = {
  supported: "La IA la considera probablemente verdadera",
  refuted_misleading: "La IA la considera probablemente falsa o engañosa",
  insufficient: "La IA no tiene información suficiente",
};

formElement.addEventListener("submit", async (event: SubmitEvent) => {
  event.preventDefault();
  const claim = claimElement.value.trim();
  if (!claim) {
    showError(resultElement, "Escribe una afirmación antes de solicitar el análisis.");
    return;
  }

  buttonElement.disabled = true;
  resultElement.hidden = false;
  resultElement.setAttribute("aria-busy", "true");
  resultElement.replaceChildren(document.createTextNode("Solicitando análisis…"));

  try {
    const response = await fetch("http://127.0.0.1:8000/v1/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ claim, source: "manual", language: "es" }),
    });

    if (!response.ok) {
      const body: unknown = await response.json();
      const detail = isRecord(body) && typeof body.detail === "string"
        ? body.detail
        : `El servicio respondió con HTTP ${response.status}.`;
      throw new Error(detail);
    }

    const analysis = parseAnalysisResponse(await response.json());
    renderAnalysis(resultElement, analysis);
  } catch (error) {
    const message = error instanceof Error
      ? error.message
      : "Ocurrió un error inesperado al solicitar el análisis.";
    showError(resultElement, message);
  } finally {
    buttonElement.disabled = false;
    resultElement.setAttribute("aria-busy", "false");
  }
});

captureElement.addEventListener("click", async () => {
  captureElement.disabled = true;
  try {
    const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const tabId = tabs[0]?.id;
    if (tabId === undefined) {
      throw new Error("No se encontró la pestaña activa.");
    }

    const [execution] = await chrome.scripting.executeScript({
      target: { tabId },
      func: readVisibleTweet,
    });
    const claim = execution?.result?.trim();
    if (!claim) {
      throw new Error("No se encontró un tweet visible. Selecciona su texto o abre X en la pestaña activa.");
    }
    claimElement.value = claim.slice(0, 2_000);
    resultElement.hidden = true;
  } catch (error) {
    const message = error instanceof Error ? error.message : "No se pudo capturar el tweet.";
    showError(resultElement, message);
  } finally {
    captureElement.disabled = false;
  }
});

function readVisibleTweet(): string {
  const selected = window.getSelection()?.toString().trim();
  if (selected) return selected;

  const viewportTweets = Array.from(document.querySelectorAll<HTMLElement>("article"))
    .filter((article) => {
      const box = article.getBoundingClientRect();
      return box.bottom > 0 && box.top < window.innerHeight;
    });
  const tweet = viewportTweets[0]?.querySelector<HTMLElement>("[data-testid='tweetText']");
  return tweet?.innerText.trim() ?? "";
}

function renderAnalysis(section: HTMLElement, analysis: AnalysisResponse): void {
  const heading = document.createElement("h2");
  heading.textContent = labelText[analysis.label];

  const score = document.createElement("p");
  score.textContent = `Estimación orientativa de veracidad: ${(analysis.score * 100).toFixed(0)} %.`;

  const note = document.createElement("p");
  note.textContent = "Es una estimación de Groq, no una certeza ni una verificación humana.";

  const explanationHeading = document.createElement("strong");
  explanationHeading.textContent = "Explicación del modelo";
  const explanation = document.createElement("p");
  explanation.textContent = analysis.explanation ?? "No se proporcionó una explicación.";

  section.replaceChildren(
    heading,
    score,
    note,
    explanationHeading,
    explanation,
  );
}

function showError(section: HTMLElement, message: string): void {
  const error = document.createElement("p");
  error.className = "error";
  error.textContent = message;
  section.hidden = false;
  section.replaceChildren(error);
}

function parseAnalysisResponse(value: unknown): AnalysisResponse {
  if (!isRecord(value)) {
    throw new Error("El servicio devolvió una respuesta con formato inválido.");
  }

  const { request_id, model, label, score, score_calibrated, explanation, evidence, limitations } = value;
  if (
    typeof request_id !== "string"
    || typeof model !== "string"
    || !isAnalysisLabel(label)
    || typeof score !== "number"
    || !Number.isFinite(score)
    || score < 0
    || score > 1
    || typeof score_calibrated !== "boolean"
    || (explanation !== null && typeof explanation !== "string")
    || !isStringArray(evidence)
    || !isStringArray(limitations)
  ) {
    throw new Error("El servicio devolvió una respuesta incompatible con el contrato de análisis.");
  }

  return { request_id, model, label, score, score_calibrated, explanation, evidence, limitations };
}

function isAnalysisLabel(value: unknown): value is AnalysisLabel {
  return value === "supported"
    || value === "refuted_misleading"
    || value === "insufficient";
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item: unknown) => typeof item === "string");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
