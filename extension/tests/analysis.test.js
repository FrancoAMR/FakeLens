import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseAnalysisResponse, transition } from "../dist/analysis.js";
import { filterHistory } from "../dist/history.js";
import { runOperation } from "../dist/operations.js";
import {
  readCurrent, readSnapshot, listHistory, updateCurrent, deleteHistory, finish,
} from "../dist/storage.js";

const draft = {
  text: " Publicación de prueba ",
  capture: { kind: "post", text: "Publicación de prueba", platform: "X", author: "@demo", url: "https://x.com/demo/status/12" },
};
const result = {
  request_id: "123", model: "groq/demo", label: "insufficient", score: null,
  score_calibrated: false, explanation: "Sin datos", evidence: ["https://example.org"], limitations: ["Prueba"],
};
const apply = (command) => updateCurrent((current) => transition(current, command));
const start = (id) => apply({ action: "start", id, draft });
const complete = (job) => finish({ ...job, status: "completed", result, finishedAt: Date.now() });

test("response contract: nullable scores, validation and exclusion of extra fields", () => {
  assert.deepEqual(parseAnalysisResponse({ ...result, headers: { authorization: "not saved" } }), result);
  for (const invalid of [{ score: NaN }, { score: 2 }, { score: -1 }, { label: "other" }, { evidence: [1] }]) {
    assert.throws(() => parseAnalysisResponse({ ...result, ...invalid }));
  }
});

test("durable transitions, concurrent starts/completions, retry, reset and stale replies", async () => {
  const { id } = await readCurrent();
  await apply({ action: "draft", id, draft });
  assert.deepEqual((await readCurrent()).capture, draft.capture);
  const [a, b] = await Promise.all([start(id), start(id)]);
  assert.equal(a.changed, true);
  assert.equal(b.changed, false);
  assert.equal(a.current.status, "analyzing");
  assert.deepEqual(await readCurrent(), a.current);
  const job = a.current;
  assert.equal((await apply({ action: "reset", id: job.id })).changed, false);
  await finish({ ...job, status: "error", message: "Error del servicio", finishedAt: Date.now() });
  assert.equal((await readCurrent()).message, "Error del servicio");
  assert.equal((await listHistory()).length, 0);
  const retry = (await start(job.id)).current;
  assert.notEqual(retry.id, job.id);
  assert.equal((await complete(job)).changed, false);
  assert.deepEqual(await readCurrent(), retry);
  const completions = await Promise.all([complete(retry), complete(retry)]);
  assert.equal(completions.filter((entry) => entry.changed).length, 1);
  const snapshot = await readSnapshot(retry.id);
  assert.deepEqual(await readCurrent(), snapshot);
  assert.deepEqual(snapshot.result, result);
  assert.equal((await listHistory()).length, 1);
  await apply({ action: "reset", id: retry.id });
  assert.equal((await readCurrent()).text, "");
  assert.equal((await apply({ action: "draft", id, draft })).changed, false);
  assert.deepEqual(await readSnapshot(retry.id), snapshot);
  await deleteHistory(retry.id);
  assert.equal(await readSnapshot(retry.id), undefined);
});

async function seed(items, current) {
  const open = indexedDB.open("fakelens");
  const db = await new Promise((resolve, reject) => {
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  const tx = db.transaction(["history", "session"], "readwrite");
  if (current) tx.objectStore("session").put(current, "current");
  for (const item of items) tx.objectStore("history").add(item);
  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
  db.close();
}

test("more than 50 snapshots, incomplete data, sorting, search, filtering and scoped deletion", async () => {
  const before = await readCurrent();
  const items = Array.from({ length: 60 }, (_, i) => ({
    ...draft, id: String(i), text: i === 0 ? "Otra frase" : "Ejemplo",
    modality: "Texto", startedAt: i, finishedAt: i + 1, status: "completed",
    result: i === 0 ? { ...result, label: "supported", score: 0 } : result,
  }));
  await seed([...items, { id: "incomplete", text: "Sin resultado" }]);
  const rows = await listHistory();
  assert.equal(rows.length, 61);
  assert.equal(rows[0].id, "59");
  assert.equal(rows[0].info.score, null);
  assert.equal(rows[0].info.evidence, true);
  assert.match(rows[0].info.source, /X · @demo/);
  assert.equal(rows.at(-1).info, undefined);
  assert.equal(await readSnapshot("incomplete"), undefined);
  assert.equal(filterHistory(rows, " EJEMPLO ", "insufficient").length, 59);
  assert.equal(filterHistory(rows, "frase", "supported")[0].info.score, 0);
  assert.deepEqual(filterHistory(rows, "frase", "insufficient"), []);
  await deleteHistory("incomplete");
  assert.equal((await listHistory()).length, 60);
  await deleteHistory();
  assert.deepEqual(await listHistory(), []);
  assert.deepEqual(await readCurrent(), before);
});

test("failed snapshot insertion rolls back session instead of overwriting history", async () => {
  const { current } = await start((await readCurrent()).id);
  await seed([{ id: current.id, text: "Previous" }]);
  await assert.rejects(complete(current));
  assert.deepEqual(await readCurrent(), current);
  assert.equal((await listHistory())[0].text, "Previous");
  await deleteHistory();
  await complete(current);
  assert.equal((await readCurrent()).status, "completed");
});

test("an incomplete session recovers its text and waits for explicit retry", async () => {
  await seed([], { ...draft, status: "completed", result: {} });
  const broken = await readCurrent();
  assert.equal(broken.status, "interrupted");
  assert.equal(broken.text, draft.text);
  assert.deepEqual(broken.capture, draft.capture);
  assert.equal((await start(broken.id)).current.status, "analyzing");
});

const running = { ...draft, modality: "Texto", id: "task", status: "analyzing", startedAt: Date.now() };
test("initial request is sent once; long polls and recovery only read", async (t) => {
  const methods = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.match(url, /operations\/task$/);
    methods.push(options.method ?? "GET");
    if (options.body) assert.deepEqual(JSON.parse(options.body), { claim: draft.text.trim(), language: "es", source: "manual" });
    return methods.length < 3 ? new Response(null, { status: 202 }) : Response.json(result);
  });
  assert.equal((await runOperation(running, true)).status, "completed");
  assert.deepEqual((await runOperation(running, false)).result, result);
  assert.deepEqual(methods, ["PUT", "GET", "GET", "GET"]);
});

test("lost submission and poll responses recover by ID without sending the claim again", async (t) => {
  const methods = [];
  t.mock.method(globalThis, "fetch", async (_, options) => {
    methods.push(options.method ?? "GET");
    if (methods.length < 3) throw new TypeError("connection reset");
    return Response.json(result);
  });
  assert.equal((await runOperation(running, true)).status, "completed");
  assert.deepEqual(methods, ["PUT", "GET", "GET"]);
});

test("expired operation, timeout, invalid payload and rate limit are terminal", async (t) => {
  const responses = [
    new Response(null, { status: 404 }),
    new Response(null, { status: 202 }),
    Response.json({ score: 9 }),
    new Response("secret", { status: 429, headers: { "Retry-After": "55" } }),
  ];
  const fetch = t.mock.method(globalThis, "fetch", async () => responses.shift());
  assert.equal((await runOperation(running, false)).status, "interrupted");
  assert.equal((await runOperation({ ...running, startedAt: 1 }, false)).status, "interrupted");
  assert.equal((await runOperation(running, false)).status, "error");
  const failure = await runOperation(running, false);
  assert.equal(failure.status, "error");
  assert.match(failure.message, /55 s/);
  assert.doesNotMatch(failure.message, /secret/);
  assert.equal(fetch.mock.callCount(), 4);
});
