import { labels, scoreText, type Completed } from "./analysis.js";
import { deleteHistory, listHistory, readSnapshot, storageError, type HistoryItem } from "./storage.js";
import { $, toast } from "./ui.js";

const pageSize = 25;

export function setupHistory(open: (record: Completed) => void, changed: () => void) {
  const query = $<HTMLInputElement>("history-query");
  const label = $<HTMLSelectElement>("history-label");
  const list = $("history-list");
  const status = $("history-status");
  const clear = $("clear-history");
  const more = $("history-more");
  const dialog = $<HTMLDialogElement>("delete-dialog");
  let items: HistoryItem[] = [];
  let limit = pageSize;
  let generation = 0;
  let pendingDelete: string | undefined;

  for (const [key, name] of Object.entries(labels)) label.add(new Option(name, key));

  function confirmDeletion(id?: string): void {
    pendingDelete = id;
    $("delete-title").textContent = id === undefined
      ? "¿Eliminar todo el historial?" : "¿Eliminar este análisis del historial?";
    dialog.returnValue = "";
    dialog.showModal();
  }
  dialog.addEventListener("close", async () => {
    if (dialog.returnValue !== "delete") return;
    try {
      await deleteHistory(pendingDelete);
      changed();
      await refresh();
    } catch {
      status.textContent = storageError;
    }
  });
  clear.addEventListener("click", () => confirmDeletion());

  async function select(id: string): Promise<void> {
    const view = generation;
    try {
      const record = await readSnapshot(id);
      if (view !== generation || $("history-view").hidden) return;
      if (record) open(record);
      else toast("Registro no disponible o incompleto");
    } catch {
      status.textContent = storageError;
    }
  }

  function row(item: HistoryItem): HTMLLIElement {
    const li = document.createElement("li");
    const when = document.createElement("span");
    when.className = "muted";
    when.textContent = item.finishedAt ? new Date(item.finishedAt).toLocaleString() : "Sin fecha";
    const snippet = document.createElement("strong");
    snippet.textContent = item.text || "Contenido no disponible";
    const verdict = document.createElement("span");
    const meta = document.createElement("span");
    meta.className = "muted";
    if (item.info) {
      const detail = document.createElement("button");
      detail.type = "button";
      detail.className = "history-item";
      detail.onclick = () => void select(item.id);
      const { label, score, source, evidence } = item.info;
      verdict.className = `classification ${label}`;
      verdict.textContent = `${labels[label]} · ${scoreText(score)}`;
      meta.textContent = `${source} · ${evidence ? "Con evidencias" : "Sin evidencias"}`;
      detail.append(when, snippet, verdict, meta);
      li.append(detail);
    } else {
      const partial = document.createElement("details");
      partial.className = "history-item";
      const summary = document.createElement("summary");
      summary.textContent = "Registro incompleto · Ver contenido disponible";
      const text = document.createElement("p");
      text.textContent = snippet.textContent;
      partial.append(summary, when, text);
      li.append(partial);
    }
    const remove = document.createElement("button");
    remove.className = "text-button danger";
    remove.type = "button";
    remove.textContent = "Eliminar";
    remove.setAttribute("aria-label", `Eliminar análisis: ${item.text.slice(0, 60)}`);
    remove.onclick = () => confirmDeletion(item.id);
    li.append(remove);
    return li;
  }

  function render(): void {
    const matches = filterHistory(items, query.value, label.value);
    clear.hidden = items.length === 0;
    more.hidden = matches.length <= limit;
    status.textContent = items.length === 0 ? "Todavía no hay análisis guardados."
      : matches.length === 0 ? "No hay coincidencias con estos filtros."
      : `${matches.length} ${matches.length === 1 ? "resultado" : "resultados"} · Más recientes primero`;
    list.replaceChildren(...matches.slice(0, limit).map(row));
  }
  function filter(): void {
    limit = pageSize;
    list.scrollTop = 0;
    render();
  }
  query.addEventListener("input", filter);
  label.addEventListener("change", filter);
  more.addEventListener("click", () => { limit += pageSize; render(); });

  async function refresh(): Promise<void> {
    const view = ++generation;
    try {
      const entries = await listHistory();
      if (view !== generation) return;
      items = entries;
      render();
    } catch {
      if (view === generation) status.textContent = storageError;
    }
  }
  return refresh;
}

export function filterHistory(items: HistoryItem[], search: string, label: string): HistoryItem[] {
  const term = search.trim().toLocaleLowerCase("es");
  return items.filter((item) => (!label || item.info?.label === label) &&
    item.text.toLocaleLowerCase("es").includes(term));
}
