type AnalysisLabel = "supported" | "refuted_misleading" | "insufficient";
type Mode = "compact" | "expanded";
type Theme = "dark" | "light" | "system";
type Connection = "checking" | "ready" | "unavailable" | "offline";
interface AnalysisResponse { request_id: string; model: string; label: AnalysisLabel; score: number | null; score_calibrated: boolean; explanation: string | null; evidence: string[]; limitations: string[] }
declare const chrome: {
  tabs: { query(info: { active: boolean; lastFocusedWindow: boolean }): Promise<Array<{ id?: number }>> };
  scripting: { executeScript<T>(details: { target: { tabId: number }; func: () => T }): Promise<Array<{ result?: T }>> };
  runtime: { getManifest(): { version: string } };
};
const $ = <T extends HTMLElement>(id: string): T => { const node = document.getElementById(id); if (!node) throw new Error(`Elemento ausente: ${id}`); return node as T; };
const claim = $<HTMLTextAreaElement>("claim");
const state: { mode: Mode; theme: Theme; connection: Connection; loading: boolean; capturing: boolean; result: AnalysisResponse | null; analyzedClaim: string; duration: number; date: Date | null; settings: boolean } = { mode: "compact", theme: "dark", connection: "checking", loading: false, capturing: false, result: null, analyzedClaim: "", duration: 0, date: null, settings: false };
const connectionLabels: Record<Connection, string> = { checking: "Comprobando conexión", ready: "Conectado y preparado", unavailable: "Conectado · sin modelo disponible", offline: "Backend desconectado" };
const labels: Record<AnalysisLabel, string> = { supported: "Probablemente respaldada", refuted_misleading: "Potencialmente falsa o engañosa", insufficient: "Información insuficiente" };
const explanationFallback = "La explicación no está disponible para este modelo.";
let toastTimer = 0;
let healthSequence = 0;
const version = chrome.runtime.getManifest().version;
$("version").textContent = `v${version}`;
$("settings-version").textContent = `Versión ${version}`;
function setMode(mode: Mode): void {
  state.mode = mode; document.body.dataset.mode = mode;
  const button = $<HTMLButtonElement>("toggle-mode"); const label = mode === "compact" ? "Ampliar interfaz" : "Contraer interfaz";
  button.setAttribute("aria-label", label); button.setAttribute("aria-expanded", String(mode === "expanded")); button.title = label;
  if (mode === "compact") setSettings(false);
  button.focus();
}
type View = "analysis" | "history" | "settings";
function setView(view: View): void {
  state.settings = view === "settings";
  for (const name of ["analysis", "history", "settings"] as const) {
    $(name + "-view").hidden = view !== name;
    const tab = $("tab-" + name); tab.classList.toggle("active", view === name);
    if (view === name) tab.setAttribute("aria-current", "page"); else tab.removeAttribute("aria-current");
  }
  if (view === "history") renderHistory();
}
function setSettings(show: boolean): void { setView(show ? "settings" : "analysis"); }
function setTheme(theme: Theme): void {
  state.theme = theme; $<HTMLSelectElement>("theme").value = theme;
  document.body.dataset.theme = theme === "system" ? (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark") : theme;
}
try { const saved = localStorage.getItem("fakelens-theme"); if (saved === "light" || saved === "dark" || saved === "system") state.theme = saved; } catch { /* Preferences may be unavailable. */ }
setTheme(state.theme);
matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => { if (state.theme === "system") setTheme("system"); });
$<HTMLSelectElement>("theme").addEventListener("change", (event) => { const theme = (event.target as HTMLSelectElement).value as Theme; setTheme(theme); try { localStorage.setItem("fakelens-theme", theme); } catch { toast("No se pudo guardar la preferencia."); } });
function setConnection(connection: Connection): void {
  state.connection = connection; const node = $("connection"); node.className = `connection ${connection}`; node.title = connectionLabels[connection]; node.setAttribute("aria-label", connectionLabels[connection]);
  node.querySelector(".connection-text")!.textContent = connectionLabels[connection]; $("settings-connection").textContent = connectionLabels[connection];
}
async function checkHealth(): Promise<void> {
  const sequence = ++healthSequence; setConnection("checking"); const controller = new AbortController(); const timer = window.setTimeout(() => controller.abort(), 5000);
  try { const response = await fetch("http://127.0.0.1:8000/healthz", { signal: controller.signal }); if (!response.ok) throw new Error(); const data: unknown = await response.json(); if (!isRecord(data) || data.status !== "ok" || typeof data.model_ready !== "boolean") throw new Error(); if (sequence === healthSequence) setConnection(data.model_ready ? "ready" : "unavailable"); }
  catch { if (sequence === healthSequence) setConnection("offline"); } finally { clearTimeout(timer); }
}
function toast(message: string): void { const node = $("toast"); node.textContent = message; node.hidden = false; clearTimeout(toastTimer); toastTimer = window.setTimeout(() => { node.hidden = true; }, 2400); }
function showError(message: string): void { const node = $("error"); node.textContent = message; node.hidden = false; }
function clearError(): void { $("error").hidden = true; }
function updateActions(): void { $<HTMLButtonElement>("analyze").disabled = state.loading || state.capturing; $<HTMLButtonElement>("capture").disabled = state.loading || state.capturing; $<HTMLButtonElement>("clear").disabled = state.loading || state.capturing; }
function updateCount(): void { $("counter").textContent = `${claim.value.length} / 2000`; }
function showForm(): void { state.result = null; $("result").hidden = true; $("analysis-form").hidden = false; clearError(); claim.focus(); }
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function isStringArray(value: unknown): value is string[] { return Array.isArray(value) && value.every((item: unknown) => typeof item === "string"); }
function parseAnalysisResponse(value: unknown): AnalysisResponse {
  if (!isRecord(value)) throw new Error("El servicio devolvió una respuesta incompatible con el contrato de análisis.");
  const { request_id, model, label, score, score_calibrated, explanation, evidence, limitations } = value;
  if (typeof request_id !== "string" || typeof model !== "string" || (label !== "supported" && label !== "refuted_misleading" && label !== "insufficient") || (score !== null && (typeof score !== "number" || !Number.isFinite(score) || score < 0 || score > 1)) || typeof score_calibrated !== "boolean" || (explanation !== null && typeof explanation !== "string") || !isStringArray(evidence) || !isStringArray(limitations)) throw new Error("El servicio devolvió una respuesta incompatible con el contrato de análisis.");
  return { request_id, model, label, score, score_calibrated, explanation, evidence, limitations };
}
interface HistoryEntry { claim: string; result: AnalysisResponse; duration: number; date: string }
const historyKey = "fakelens-analysis-history-v1";
const historyLimit = 50;
let historyEntries: HistoryEntry[] = [];
function loadHistory(): void {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(historyKey) || "[]");
    if (!Array.isArray(raw)) return;
    historyEntries = raw.slice(0, historyLimit).flatMap((entry: unknown) => {
      if (!isRecord(entry) || typeof entry.claim !== "string" || entry.claim.length > 2000 || typeof entry.duration !== "number" || !Number.isFinite(entry.duration) || entry.duration < 0 || typeof entry.date !== "string" || !Number.isFinite(Date.parse(entry.date))) return [];
      try { return [{ claim: entry.claim, result: parseAnalysisResponse(entry.result), duration: entry.duration, date: entry.date }]; } catch { return []; }
    });
  } catch { historyEntries = []; }
}
function persistHistory(): boolean {
  try { localStorage.setItem(historyKey, JSON.stringify(historyEntries)); return true; }
  catch { toast("No se pudo guardar el historial en este navegador."); return false; }
}
function saveAnalysis(): void {
  if (!state.result || !state.date) return;
  historyEntries.unshift({ claim: state.analyzedClaim, result: state.result, duration: state.duration, date: state.date.toISOString() });
  historyEntries = historyEntries.slice(0, historyLimit); persistHistory();
}
function openHistoryEntry(entry: HistoryEntry): void {
  state.result = entry.result; state.analyzedClaim = entry.claim; state.duration = entry.duration; state.date = new Date(entry.date);
  claim.value = entry.claim; updateCount(); clearError(); $("analysis-form").hidden = true;
  renderResult(entry.result); setView("analysis");
}
function renderHistory(): void {
  const list = $("history-list"); $("history-empty").hidden = historyEntries.length > 0;
  $<HTMLButtonElement>("clear-history").disabled = historyEntries.length === 0;
  list.replaceChildren(...historyEntries.map((entry) => {
    const button = document.createElement("button"); button.type = "button"; button.className = "history-item";
    const title = document.createElement("span"); title.className = "history-claim"; title.textContent = entry.claim;
    const meta = document.createElement("span"); meta.className = "history-meta";
    meta.textContent = new Date(entry.date).toLocaleString() + " · " + labels[entry.result.label];
    button.append(title, meta); button.addEventListener("click", () => { openHistoryEntry(entry); $("tab-analysis").focus(); }); return button;
  }));
}
function engineInfo(model: string): { engine: string; short: string; score: string } {
  if (model.toLowerCase().startsWith("groq/")) return { engine: "Groq", short: "Groq · Análisis textual", score: "Estimación orientativa del modelo" };
  if (model.toLowerCase().includes("tfidf")) return { engine: "TF-IDF + regresión logística", short: "TF-IDF · Clasificador local", score: "Puntuación de la clase predicha" };
  return { engine: "Modelo textual", short: "Modelo textual", score: "Puntuación del modelo" };
}
function list(id: string, items: string[]): void { const target = $(id); target.replaceChildren(...items.map((item) => { const li = document.createElement("li"); li.textContent = item; return li; })); }
function renderEvidence(items: string[]): void {
  const target = $("evidence");
  target.replaceChildren(...items.map((item) => {
    const li = document.createElement("li");
    try {
      const url = new URL(item);
      if ((url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password) {
        const link = document.createElement("a");
        link.href = url.href; link.textContent = item; link.target = "_blank"; link.rel = "noopener noreferrer";
        li.append(link); return li;
      }
    } catch { /* Preserve non-URL evidence as plain text. */ }
    li.textContent = item; return li;
  }));
}
function renderResult(result: AnalysisResponse): void {
  const info = engineInfo(result.model); const percent = result.score === null ? 0 : Math.round(result.score * 100); const insufficient = result.label === "insufficient";
  $("score").textContent = result.score === null ? "—" : `${percent} %`; $("score-label").textContent = info.score;
  $("classification").textContent = labels[result.label]; $("classification").className = `classification ${result.label}`;
  $("calibration").textContent = result.score_calibrated ? "Puntuación calibrada según el backend" : "Puntuación no calibrada";
  $("technical-calibration").textContent = result.score_calibrated ? "Calibrada según el backend" : "No calibrada";
  $("compact-explanation").textContent = result.explanation || explanationFallback; $("explanation").textContent = result.explanation || explanationFallback;
  $<HTMLButtonElement>("copy-explanation").disabled = !result.explanation;
  $("compact-model").textContent = info.short; $("engine").textContent = info.engine; $("model").textContent = result.model; $("request-id").textContent = result.request_id;
  $("analyzed-claim").textContent = state.analyzedClaim; $("duration").textContent = `${(state.duration / 1000).toFixed(1)} s`; $("date").textContent = state.date?.toLocaleString() ?? "No disponible";
  renderEvidence(result.evidence); $("no-evidence").hidden = result.evidence.length > 0; list("limitations", result.limitations);
  // For insufficient information, retain the returned number but suppress visual verdict gauges.
  $("bar-value").style.width = insufficient ? "0%" : `${percent}%`; $("bar-value").parentElement!.hidden = insufficient;
  $("ring-value").style.strokeDashoffset = String(insufficient ? 100 : 100 - (result.score ?? 0) * 100);
  $("result").hidden = false;
}
$<HTMLFormElement>("analysis-form").addEventListener("submit", async (event) => {
  event.preventDefault(); if (state.loading || state.capturing) return; const text = claim.value.trim(); if (!text) { showError("Escribe una afirmación antes de analizar."); claim.focus(); return; }
  clearError(); state.loading = true; updateActions(); $("analysis-form").hidden = true; $("loading").hidden = false;
  const start = performance.now(); const elapsed = $("elapsed"); elapsed.textContent = "0 s"; const ticker = window.setInterval(() => { elapsed.textContent = `${Math.floor((performance.now() - start) / 1000)} s`; }, 1000);
  const controller = new AbortController(); const timeout = window.setTimeout(() => controller.abort(), 150000);
  try {
    const response = await fetch("http://127.0.0.1:8000/v1/analyze", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ claim: text, source: "manual", language: "es" }), signal: controller.signal });
    if (!response.ok) { if (response.status === 429) { const body: unknown = await response.json().catch(() => null); const detail = isRecord(body) && isRecord(body.detail) ? body.detail : null; const seconds = detail?.retry_after_seconds; if (typeof seconds === "number" && Number.isFinite(seconds) && seconds >= 0) { const wait = Math.ceil(seconds); const hours = Math.floor(wait / 3600); const minutes = Math.floor((wait % 3600) / 60); const remaining = wait % 60; throw new Error(`Se alcanzó el límite de Groq. Espera ${hours ? `${hours} h ` : ""}${minutes ? `${minutes} min ` : ""}${remaining} s antes de intentarlo de nuevo.`); } throw new Error("Se alcanzó el límite de Groq. Vuelve a intentarlo más tarde."); } if (response.status === 503) { const body: unknown = await response.json().catch(() => null); throw new Error(isRecord(body) && body.detail === "Configura TAVILY_API_KEY en el backend para habilitar la búsqueda web." ? body.detail : "No hay un modelo disponible. Configura Groq o la línea base local."); } if (response.status === 502) { const body: unknown = await response.json().catch(() => null); throw new Error(isRecord(body) && body.detail === "No se pudieron recuperar fuentes de la búsqueda web. Inténtalo nuevamente." ? body.detail : "No se pudo consultar Groq. Comprueba la configuración del backend y vuelve a intentarlo."); } throw new Error("El servicio no pudo completar el análisis. Vuelve a intentarlo."); }
    let body: unknown; try { body = await response.json(); } catch { throw new Error("El servicio devolvió una respuesta incompatible con el contrato de análisis."); }
    const result = parseAnalysisResponse(body); state.duration = performance.now() - start; state.date = new Date(); state.analyzedClaim = text; state.result = result; renderResult(result); saveAnalysis();
  } catch (error) {
    $("analysis-form").hidden = false; const message = error instanceof DOMException && error.name === "AbortError" ? "Se agotó el tiempo de espera. Inténtalo de nuevo." : error instanceof TypeError ? "No se pudo conectar con el backend. Comprueba que esté iniciado." : error instanceof Error ? error.message : "Ocurrió un error inesperado. Inténtalo de nuevo."; showError(message);
  } finally { clearTimeout(timeout); clearInterval(ticker); state.loading = false; $("loading").hidden = true; updateActions(); }
});
function readVisibleTweet(): string {
  const selected = window.getSelection()?.toString().trim(); if (selected) return selected;
  const viewportTweets = Array.from(document.querySelectorAll<HTMLElement>("article")).filter((article) => { const box = article.getBoundingClientRect(); return box.bottom > 0 && box.top < window.innerHeight; });
  return viewportTweets[0]?.querySelector<HTMLElement>("[data-testid='tweetText']")?.innerText.trim() ?? "";
}
$("capture").addEventListener("click", async () => {
  if (state.loading || state.capturing) return; state.capturing = true; updateActions(); clearError();
  try { const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true }); const tabId = tabs[0]?.id; if (tabId === undefined) throw new Error(); const [execution] = await chrome.scripting.executeScript({ target: { tabId }, func: readVisibleTweet }); const text = execution?.result?.trim(); if (!text) throw new Error(); claim.value = text.slice(0, 2000); updateCount(); claim.focus(); }
  catch { showError("No se pudo capturar la publicación. Abre X o selecciona texto en la pestaña activa."); } finally { state.capturing = false; updateActions(); }
});
async function copy(text: string, success: string): Promise<void> { try { await navigator.clipboard.writeText(text); toast(success); } catch { toast("No se pudo copiar al portapapeles."); } }
$("toggle-mode").addEventListener("click", () => setMode(state.mode === "compact" ? "expanded" : "compact"));
$("expand-result").addEventListener("click", () => setMode("expanded")); $("collapse-result").addEventListener("click", () => setMode("compact"));
$("tab-analysis").addEventListener("click", () => setSettings(false)); $("tab-history").addEventListener("click", () => setView("history")); $("tab-settings").addEventListener("click", () => setSettings(true)); $("settings-shortcut").addEventListener("click", () => { setSettings(true); $("tab-settings").focus(); });
$("recheck").addEventListener("click", () => { void checkHealth(); }); $("new-analysis").addEventListener("click", showForm);
$("clear").addEventListener("click", () => { claim.value = ""; updateCount(); clearError(); claim.focus(); }); claim.addEventListener("input", updateCount);
$("copy-id").addEventListener("click", () => { if (state.result) void copy(state.result.request_id, "Identificador copiado"); });
$("copy-explanation").addEventListener("click", () => { if (state.result?.explanation) void copy(state.result.explanation, "Explicación copiada"); });
$("copy-result").addEventListener("click", () => { const r = state.result; if (!r) return; const info = engineInfo(r.model); void copy(`FakeLens\nAfirmación: ${state.analyzedClaim}\nClasificación: ${labels[r.label]}\n${info.score}: ${r.score === null ? "No disponible" : `${(r.score * 100).toFixed(0)} %`}\nCalibración: ${r.score_calibrated ? "calibrada" : "no calibrada"}\nModelo: ${r.model}\nExplicación: ${r.explanation || explanationFallback}\nEvidencias: ${r.evidence.length ? r.evidence.join("; ") : "No se recuperaron evidencias externas"}\nLimitaciones:\n${r.limitations.map((item) => `- ${item}`).join("\n")}`, "Resultado copiado"); });
loadHistory();
if (historyEntries.length) openHistoryEntry(historyEntries[0]);
$("clear-history").addEventListener("click", () => { if (!historyEntries.length || !window.confirm("¿Borrar todos los análisis guardados en este navegador?")) return; const previous = historyEntries; historyEntries = []; if (!persistHistory()) { historyEntries = previous; return; } renderHistory(); toast("Historial borrado"); });
void checkHealth();
