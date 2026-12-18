import { labels, scoreText, origin, type Completed } from "./analysis.js";
import { $, toast } from "./ui.js";

export function renderResult(record: Completed, historic: boolean): void {
  const a = record.result;
  const date = new Date(record.finishedAt).toLocaleString();
  $("historic").hidden = !historic;
  $("historic-date").textContent = `Resultado histórico del ${date} · Sin actualizar`;
  $("new-analysis").hidden = historic;
  $("result").classList.toggle(
    "insufficient-result",
    a.label === "insufficient",
  );
  const groq = a.model.startsWith("groq/");
  const scoreLabel = groq
    ? "Estimación orientativa del modelo"
    : "Puntuación de la clase predicha";
  const explanation =
    a.explanation?.trim() || "Este modelo no proporciona una explicación.";
  $("score").textContent = scoreText(a.score);
  $("score-label").textContent = a.score === null
    ? "Puntuación no disponible"
    : scoreLabel;
  $("classification").textContent = labels[a.label];
  $("classification").className = `classification ${a.label}`;
  $("calibration").textContent = a.score_calibrated
    ? "Puntuación calibrada"
    : "Puntuación no calibrada";
  $("compact-explanation").textContent = explanation;
  $("explanation").textContent = explanation;
  $("compact-model").textContent = groq
    ? "Groq · Análisis textual"
    : "TF-IDF · Clasificador local";
  $("analyzed-claim").textContent = record.text.trim();
  const percentage = a.score === null ? 0 : a.score * 100;

  $("progress-fill").style.width = `${percentage}%`;
  $("gauge").style.strokeDasharray = `${percentage} 100`;
  fillList("evidence", a.evidence);
  $("no-evidence").hidden = a.evidence.length > 0;
  fillList("limitations", a.limitations);

  const rows = [
    ["Origen", origin(record)],
    ["Modalidad", record.modality],
    ["Motor", groq ? "Groq" : "Clasificador local"],
    ["Modelo", a.model],
    ["Inicio", new Date(record.startedAt).toLocaleString()],
    ["Finalización", date],
    ["Duración", `${(Math.max(0, record.finishedAt - record.startedAt) / 1000).toFixed(2)} s`],
    ["ID de operación", record.id],
    ["Identificador de respuesta", a.request_id],
    ["Calibración", a.score_calibrated ? "Calibrada" : "No calibrada"],
  ];
  if (record.capture?.url) rows.push(["Publicación", record.capture.url]);
  if (record.capture && record.capture.text !== record.text.trim()) {
    rows.push(["Captura original", record.capture.text]);
  }
  const technical = $("technical");
  technical.replaceChildren();
  for (const [key, val] of rows) {
    const dt = document.createElement("dt"),
      dd = document.createElement("dd");
    dt.textContent = key;
    dd.textContent = val;
    technical.append(dt, dd);
  }
  $("copy-id").onclick = () => void copy(a.request_id);
  $("copy-explanation").onclick = () => {
    if (a.explanation) void copy(a.explanation);
    else toast("No hay explicación disponible");
  };
  $("copy-result").onclick = () => void copy([
    historic ? "Resultado histórico · Sin actualizar" : "Resultado del análisis",
    `Afirmación: ${record.text.trim()}`,
    `Clasificación: ${labels[a.label]}`,
    `${scoreLabel}: ${scoreText(a.score)}`,
    `Explicación: ${explanation}`,
    `Evidencias: ${a.evidence.join("; ") || "No se recuperaron evidencias externas"}`,
    `Limitaciones: ${a.limitations.join("; ")}`,
    ...rows.map(([key, val]) => `${key}: ${val}`),
  ].join("\n"));
}
function fillList(id: string, items: string[]): void {
  const list = $(id);
  list.replaceChildren();
  for (const item of items) {
    const li = document.createElement("li");
    li.textContent = item;
    list.append(li);
  }
}
async function copy(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast("Copiado al portapapeles");
  } catch {
    toast("No se pudo copiar al portapapeles");
  }
}
