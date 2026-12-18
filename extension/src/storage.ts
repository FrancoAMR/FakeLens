import {
  empty, isRecord, origin, parseAnalysisResponse,
  type AnalysisLabel, type Capture, type Completed, type Current, type Failure,
} from "./analysis.js";

export const CHANNEL = "fakelens:local";
export const storageError = "No se pudo acceder al almacenamiento local. Comprueba el espacio disponible y vuelve a intentarlo.";
const version = 1;
let connection: Promise<IDBDatabase> | undefined;

function database(): Promise<IDBDatabase> {
  if (!connection) {
    connection = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("fakelens", version);
      request.onupgradeneeded = () => {
        request.result.createObjectStore("session");
        request.result.createObjectStore("history", { keyPath: "id" });
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => { db.close(); connection = undefined; };
        db.onclose = () => { connection = undefined; };
        resolve(db);
      };
    }).catch((error) => { connection = undefined; throw error; });
  }
  return connection;
}

function request<T>(op: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    op.onsuccess = () => resolve(op.result);
    op.onerror = () => reject(op.error);
  });
}

// Resolve only after commit, not on the individual request's success (quota,
// for example, can abort a transaction after its requests have succeeded).
async function write<T>(stores: string[], work: (tx: IDBTransaction) => Promise<T>): Promise<T> {
  const db = await database();
  const tx = db.transaction(stores, "readwrite");
  const done = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
  try {
    const result = await work(tx);
    await done;
    return result;
  } catch (error) {
    try { tx.abort(); } catch { /* Already aborted. */ }
    await done.catch(() => undefined);
    throw error;
  }
}

function isCapture(value: unknown): value is Capture {
  return isRecord(value) && typeof value.text === "string" &&
    (value.kind === "post" || value.kind === "selection") &&
    (value.author === undefined || typeof value.author === "string") &&
    (value.url === undefined || typeof value.url === "string") &&
    (value.platform === undefined || value.platform === "X");
}

function decode(value: unknown): Current {
  if (value === undefined) return empty("initial");
  if (isRecord(value) && typeof value.id === "string" && typeof value.text === "string" &&
      value.modality === "Texto" && (value.capture === undefined || isCapture(value.capture))) {
    const { id, text, capture, status, startedAt, finishedAt, message } = value;
    const session = { id, text, capture, modality: "Texto" as const };
    if (status === "idle") return { ...session, status };
    if (typeof startedAt === "number" && Number.isFinite(startedAt)) {
      if (status === "analyzing") return { ...session, status, startedAt };
      if (typeof finishedAt === "number" && Number.isFinite(finishedAt)) {
        if (value.status === "completed") {
          return { ...session, status: "completed", startedAt, finishedAt, result: parseAnalysisResponse(value.result) };
        }
        if ((status === "error" || status === "interrupted") && typeof message === "string")
          return { ...session, status, startedAt, finishedAt, message };
      }
    }
  }
  throw new Error("Estado local incompleto.");
}

function decodeSession(value: unknown): Current {
  try {
    return decode(value);
  } catch {
    // A damaged current record must not lock the form or cause a new request.
    // Preserve recoverable input; leave the stored bytes alone until user action.
    const raw = isRecord(value) ? value : {};
    return {
      id: typeof raw.id === "string" ? raw.id : "damaged",
      status: "interrupted",
      message: "Análisis interrumpido. El registro local está incompleto. Revisa el texto antes de reintentar.",
      text: typeof raw.text === "string" ? raw.text.slice(0, 2000) : "",
      capture: isCapture(raw.capture) ? raw.capture : undefined,
      modality: "Texto",
      startedAt: typeof raw.startedAt === "number" ? raw.startedAt : 0,
      finishedAt: Date.now(),
    };
  }
}

export async function readCurrent(): Promise<Current> {
  const db = await database();
  return decodeSession(await request(db.transaction("session").objectStore("session").get("current")));
}

export function updateCurrent(change: (current: Current) => Current) {
  return write(["session", "history"], async (tx) => {
    const store = tx.objectStore("session");
    const previous = decodeSession(await request(store.get("current")));
    const current = change(previous);
    if (current !== previous) {
      store.put(current, "current");
      // Insert, never replace a snapshot. Commit both stores or neither.
      if (current.status === "completed") tx.objectStore("history").add(current);
    }
    return { current, changed: current !== previous };
  });
}

export function finish(outcome: Completed | Failure) {
  return updateCurrent((current) =>
    current.status === "analyzing" && current.id === outcome.id ? outcome : current,
  );
}

function snapshot(value: unknown): Completed | undefined {
  try {
    const record = decode(value);
    if (record.status === "completed") return record;
  } catch { /* An incomplete record is still listed and can be removed. */ }
}

export interface HistoryItem {
  id: string;
  text: string;
  finishedAt: number;
  info?: { label: AnalysisLabel; score: number | null; evidence: boolean; source: string };
}
export async function listHistory(): Promise<HistoryItem[]> {
  const db = await database();
  const cursor = db.transaction("history").objectStore("history").openCursor();
  const items: HistoryItem[] = [];
  return new Promise((resolve, reject) => {
    cursor.onerror = () => reject(cursor.error);
    cursor.onsuccess = () => {
      const entry = cursor.result;
      if (!entry) {
        resolve(items.sort((a, b) => b.finishedAt - a.finishedAt));
        return;
      }
      const raw: unknown = entry.value;
      const record = snapshot(raw);
      const item: HistoryItem = {
        id: String(entry.primaryKey),
        text: isRecord(raw) && typeof raw.text === "string" ? raw.text : "",
        finishedAt: isRecord(raw) && typeof raw.finishedAt === "number" && Number.isFinite(raw.finishedAt)
          ? raw.finishedAt : 0,
      };
      if (record) {
        const { label, score, evidence } = record.result;
        item.info = { label, score, evidence: evidence.length > 0, source: `${record.modality} · ${origin(record)}` };
      }
      items.push(item);
      entry.continue();
    };
  });
}

export async function readSnapshot(id: string): Promise<Completed | undefined> {
  const db = await database();
  return snapshot(await request(db.transaction("history").objectStore("history").get(id)));
}

export function deleteHistory(id?: string) {
  return write(["history"], (tx) => {
    const store = tx.objectStore("history");
    return request(id === undefined ? store.clear() : store.delete(id));
  });
}


export function purgeLocalData(): Promise<void> {
  return write(["session", "history"], async (tx) => {
    await request(tx.objectStore("history").clear());
    await request(tx.objectStore("session").clear());
    // Invalidate delayed writes and results from all other open views.
    await request(tx.objectStore("session").put(empty(crypto.randomUUID()), "current"));
  });
}
