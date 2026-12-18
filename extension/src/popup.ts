import { API, isRecord, origin, type Capture, type Command, type Completed, type Current } from "./analysis.js";
import { setupHistory } from "./history.js";
import { renderResult } from "./result.js";
import { sessionToken, saveAccess } from "./access.js";
import { requiresAccess } from "./config.js";
import { CHANNEL, purgeLocalData, readCurrent, readSnapshot, storageError } from "./storage.js";
import { $, toast } from "./ui.js";

type Connection = "checking" | "ready" | "unavailable" | "offline";
type Theme = "dark" | "light" | "system";
type View = "analysis" | "history" | "settings" | "snapshot";
const form = $<HTMLFormElement>("analysis-form"),
  claim = $<HTMLTextAreaElement>("claim"),
  result = $<HTMLElement>("result"),
  loading = $<HTMLElement>("loading"),
  errorBox = $<HTMLElement>("error"),
  modeButton = $<HTMLButtonElement>("mode-button"),
  theme = $<HTMLSelectElement>("theme");
const state: { mode: "compact" | "expanded"; theme: Theme } = { mode: "compact", theme: "dark" };
const channel = new BroadcastChannel(CHANNEL);
let current: Current | undefined;
let snapshot: Completed | undefined;
let capture: Capture | undefined;
let view: View = "analysis";
let clock = 0;
let pending = 0;
let revision = 0;

const connectionLabels: Record<Connection, string> = {
  checking: "Comprobando conexión",
  ready: "Servicio conectado",
  unavailable: "Conectado · modelo no disponible",
  offline: "Backend desconectado",
};
const version = chrome.runtime.getManifest().version;
$("version").textContent = `v${version}`;
$("settings-version").textContent = `Versión ${version}`;
function setMode(mode: "compact" | "expanded"): void {
  state.mode = mode;
  document.body.dataset.mode = mode;
  modeButton.setAttribute("aria-expanded", String(mode === "expanded"));
  modeButton.setAttribute(
    "aria-label",
    mode === "expanded" ? "Contraer interfaz" : "Ampliar interfaz",
  );
  modeButton.title = modeButton.getAttribute("aria-label")!;
  $("mode-icon").setAttribute(
    "d",
    mode === "expanded"
      ? "M9 3v6H3M3 9l7-7M15 21v-6h6m0 0-7 7"
      : "M15 3h6v6M21 3l-7 7M9 21H3v-6M3 21l7-7",
  );
  if (mode === "compact") setView("analysis");
  modeButton.focus();
}
function setView(next: View): void {
  view = next;
  if (next !== "settings") $<HTMLInputElement>("access-token").value = "";
  if (next !== "snapshot") snapshot = undefined;
  const tabName = next === "snapshot" ? "history" : next;
  $("analysis-view").hidden = next !== "analysis" && next !== "snapshot";
  $("history-view").hidden = next !== "history";
  $("settings-view").hidden = next !== "settings";
  for (const name of ["analysis", "history", "settings"]) {
    const tab = $(`${name}-tab`);
    tab.classList.toggle("selected", name === tabName);
    if (name === tabName) tab.setAttribute("aria-current", "page");
    else tab.removeAttribute("aria-current");
  }
  if (next === "history") void refreshHistory();
  window.scrollTo(0, 0);
  render();
}
const refreshHistory = setupHistory((record) => {
  snapshot = record;
  setView("snapshot");
  $("back-history").focus();
}, () => channel.postMessage("history"));
$("history-tab").addEventListener("click", () => setView("history"));
$("back-history").addEventListener("click", () => setView("history"));
modeButton.addEventListener("click", () =>
  setMode(state.mode === "compact" ? "expanded" : "compact"),
);
$("expand-result").addEventListener("click", () => setMode("expanded"));
$("collapse-result").addEventListener("click", () => setMode("compact"));
$("settings-button").addEventListener("click", () => {
  setView("settings");
  $("settings-tab").focus();
});
$("settings-tab").addEventListener("click", () => setView("settings"));
$("analysis-tab").addEventListener("click", () => setView("analysis"));
function applyTheme(value: Theme): void {
  state.theme = value;
  theme.value = value;
  const light =
    value === "light" ||
    (value === "system" && matchMedia("(prefers-color-scheme: light)").matches);
  document.documentElement.dataset.theme = light ? "light" : "dark";
}
try {
  const saved = localStorage.getItem("fakelens-theme");
  if (saved === "dark" || saved === "light" || saved === "system")
    state.theme = saved;
} catch {
  /* Preferences are optional. */
}
applyTheme(state.theme);
theme.addEventListener("change", () => {
  applyTheme(theme.value as Theme);
  try {
    localStorage.setItem("fakelens-theme", state.theme);
  } catch {
    toast("No se pudo guardar la preferencia");
  }
});
matchMedia("(prefers-color-scheme: light)").addEventListener("change", () =>
  applyTheme(state.theme),
);
function setConnection(value: Connection): void {
  const el = $("connection");
  el.className = `connection ${value}`;
  el.setAttribute("aria-label", connectionLabels[value]);
  el.title = connectionLabels[value];
  $("connection-text").textContent = connectionLabels[value];
  $("settings-connection").textContent = connectionLabels[value];
}
async function checkHealth(): Promise<void> {
  setConnection("checking");
  try {
    const response = await fetch(`${API}/healthz`, {
      signal: AbortSignal.timeout(5000),
    });
    const data: unknown = await response.json();
    if (
      !response.ok ||
      !isRecord(data) ||
      data.status !== "ok" ||
      typeof data.model_ready !== "boolean"
    )
      throw new Error();
    setConnection(data.model_ready ? "ready" : "unavailable");
  } catch {
    setConnection("offline");
  }
}
$("recheck").addEventListener("click", () => void checkHealth());
void checkHealth();

window.addEventListener("storage", ({ key, newValue }) => {
  if (key === "fakelens-theme" && (newValue === "dark" || newValue === "light" || newValue === "system"))
    applyTheme(newValue);
});

function showError(message: string): void {
  errorBox.textContent = message;
  errorBox.hidden = false;
}
function clearError(): void {
  errorBox.hidden = true;
  errorBox.textContent = "";
}
function updateInput(): void {
  $("counter").textContent = `${claim.value.length} / 2000`;
  $("capture-source").hidden = !capture;
  $("capture-source").textContent = capture ? origin({ text: claim.value, capture }) + (capture.truncated ? " · Texto recortado a 2.000 caracteres" : "") : "";
}

function render(): void {
  clearInterval(clock);
  if (view !== "analysis" && view !== "snapshot") return;
  clearError();
  const record = snapshot ?? current;
  if (!record) return;
  const busy = record.status === "analyzing";
  loading.hidden = !busy;
  form.hidden = busy || record.status === "completed";
  result.hidden = record.status !== "completed";
  result.setAttribute("aria-busy", String(busy));
  if (record.status === "completed") {
    renderResult(record, Boolean(snapshot));
  } else if (record.status === "analyzing") {
    const tick = () => {
      $("elapsed").textContent = `${Math.max(0, Math.floor((Date.now() - record.startedAt) / 1000))} s`;
    };
    tick();
    clock = window.setInterval(tick, 1000);
  } else {
    if (claim.value !== record.text) claim.value = record.text;
    capture = record.capture;
    updateInput();
    $("analyze").textContent = record.status === "idle" ? "Analizar" : "Reintentar";
    if (record.status !== "idle") showError(record.message);
  }
}

function storageFailed(): void {
  $("storage-error").hidden = false;
  $("storage-message").textContent = storageError;
  clearInterval(clock);
  loading.hidden = true;
}

async function sync(): Promise<void> {
  const read = ++revision;
  try {
    const next = await readCurrent();
    if (read !== revision || pending) return;
    current = next;
    $("storage-error").hidden = true;
    if (view === "analysis") render();
  } catch {
    if (read === revision) storageFailed();
  }
}

// Dispatch each edit immediately: unloading a popup cannot flush a debounce.
// Don't replace local typing with an older IndexedDB read while replies arrive.
async function send(command: Command): Promise<void> {
  pending++;
  revision++;
  let saved = false;
  try {
    saved = await chrome.runtime.sendMessage(command);
  } catch { /* The extension or its worker may have been reloaded. */ }
  pending--;
  if (!saved) storageFailed();
  else if (!pending) await sync();
}
channel.onmessage = async ({ data }) => {
  if (data === "purged") return location.reload();
  if (data === "access-needed") void updateAccess();
  if (data === "storage-error") return storageFailed();
  if (data === "current" || data === "completed") void sync();
  if (data === "history" || data === "completed") {
    if (view === "history") void refreshHistory();
    const selected = snapshot;
    if (selected && data === "history") {
      try {
        if (!await readSnapshot(selected.id) && selected === snapshot) setView("history");
      } catch { storageFailed(); }
    }
  }
};
$("reload-state").addEventListener("click", () => {
  void send({ action: "restore" });
  if (view === "history") void refreshHistory();
});
void send({ action: "restore" });

function saveDraft(): void {
  if (!current) return;
  if (!claim.value) capture = undefined;
  updateInput();
  void send({ action: "draft", id: current.id, draft: { text: claim.value, capture } });
}
claim.addEventListener("input", saveDraft);
$("clear").addEventListener("click", () => {
  claim.value = "";
  saveDraft();
  claim.focus();
});
$("new-analysis").addEventListener("click", async () => {
  if (snapshot || current?.status !== "completed") return;
  await send({ action: "reset", id: current.id });
  claim.focus();
});
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!current || form.hidden || snapshot) return;
  if (!claim.value.trim()) {
    showError("Escribe una afirmación para analizar.");
    claim.focus();
    return;
  }
  clearError();
  const button = $<HTMLButtonElement>("analyze");
  if (button.disabled) return;
  button.disabled = true;
  const id = current.id;
  const draft = { text: claim.value, capture };
  try {
    if (requiresAccess && !await sessionToken()) {
      openAccess();
      return;
    }
    const dialog = $<HTMLDialogElement>("confirm-send");
    $("review-text").textContent = draft.text.trim();
    dialog.returnValue = "cancel";
    const choice = new Promise<void>((resolve) => dialog.addEventListener("close", () => resolve(), { once: true }));
    dialog.showModal();
    await choice;
    $("review-text").textContent = "";
    if (dialog.returnValue === "send" && current?.id === id && claim.value === draft.text && !form.hidden)
      await send({ action: "start", id, draft });
  } catch { storageFailed(); }
  finally { button.disabled = false; }
});

$("capture").addEventListener("click", async () => {
  const before = revision;
  clearError();
  const button = $<HTMLButtonElement>("capture");
  button.disabled = true;
  try {
    const tabs = await chrome.tabs.query({
      active: true,
      lastFocusedWindow: true,
    });
    const tabId = tabs[0]?.id;
    if (tabId === undefined) throw new Error();
    const [execution] = await chrome.scripting.executeScript({
      target: { tabId },
      func: readVisibleTweet,
    });
    if (before !== revision || form.hidden) return;
    if (!execution?.result) throw new Error();
    capture = execution.result;
    claim.value = capture.text;
    saveDraft();
  } catch {
    showError(
      "No se pudo capturar la publicación. Selecciona texto o abre una publicación visible en X.",
    );
  } finally {
    button.disabled = false;
  }
});

// Injected into the active tab: must be self-contained. Only retain a public
// post permalink, never arbitrary page URLs, query strings or page metadata.
function readVisibleTweet(): Capture | null {
  const selection = window.getSelection();
  const selected = selection?.toString().trim();
  const isX = /(^|\.)(x|twitter)\.com$/i.test(location.hostname);
  const article = selected
    ? selection?.anchorNode?.parentElement?.closest("article")
    : Array.from(document.querySelectorAll("article")).find((element) => {
        const box = element.getBoundingClientRect();
        return box.bottom > 0 && box.top < window.innerHeight && element.querySelector("[data-testid='tweetText']");
      });
  const text = selected || article?.querySelector<HTMLElement>("[data-testid='tweetText']")?.innerText.trim();
  if (!text) return null;
  const data: Capture = { kind: selected ? "selection" : "post", text: text.slice(0, 2000), truncated: text.length > 2000 };
  if (isX) {
    data.platform = "X";
    const link = article?.querySelector("time")?.closest("a");
    const match = link?.pathname.match(/^\/(\w+)\/status\/(\d+)/);
    if (match) {
      data.author = "@" + match[1];
      data.url = "https://x.com/" + match[1] + "/status/" + match[2];
    } else {
      data.author = article?.querySelector("[data-testid='User-Name']")?.textContent?.match(/@\w+/)?.[0];
    }
  }
  return data;
}


function openAccess(): void {
  setMode("expanded");
  setView("settings");
  $<HTMLInputElement>("access-token").focus();
}

async function updateAccess(): Promise<void> {
  if (!requiresAccess) return;
  $("access-card").hidden = false;
  const token = await sessionToken();
  $("access-needed").hidden = Boolean(token);
  $("access-status").textContent = token
    ? "Token guardado. Se validará al consultar. Se olvida al reiniciar Chrome."
    : "Pega el token recibido por canal privado. Se conservará hasta cerrar Chrome.";
}

$("access-needed").addEventListener("click", openAccess);
$("save-access").addEventListener("click", async () => {
  const input = $<HTMLInputElement>("access-token");
  try {
    await saveAccess(input.value.trim());
    input.value = "";
    await updateAccess();
    setView("analysis");
    await send({ action: "restore" });
  } catch { $("access-status").textContent = "No se pudo guardar. Verifica los 43 caracteres del token."; }
});
$("forget-access").addEventListener("click", async () => {
  await chrome.storage.session.remove("access");
  $<HTMLInputElement>("access-token").value = "";
  await updateAccess();
});
chrome.storage.session.onChanged.addListener(() => void updateAccess());
void updateAccess().catch(storageFailed);

const purgeDialog = $<HTMLDialogElement>("purge-dialog");
$("purge").addEventListener("click", () => {
  purgeDialog.returnValue = "cancel";
  purgeDialog.showModal();
});
purgeDialog.addEventListener("close", async () => {
  if (purgeDialog.returnValue !== "purge") return;
  try {
    await chrome.storage.session.clear();
    await purgeLocalData();
    localStorage.clear();
    await chrome.alarms.clearAll();
    channel.postMessage("purged");
    location.reload();
  } catch { storageFailed(); }
});
