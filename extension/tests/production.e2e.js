import { test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

test("ZIP real: permisos, sesión, confirmación, acceso vencido y borrado sin red", { timeout: 60000 }, async t => {
  const folder = mkdtempSync(join(tmpdir(), "fakelens-zip-"));
  const zip = fileURLToPath(new URL("../../release/FakeLens-v0.2.0.zip", import.meta.url));
  execFileSync("python", ["-m", "zipfile", "-e", zip, folder]);
  const context = await chromium.launchPersistentContext("", {
    channel: "chrome", headless: true, offline: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--enable-unsafe-extension-debugging", "--host-resolver-rules=MAP * ~NOTFOUND"],
  });
  t.after(() => context.close());
  context.setDefaultTimeout(8000);
  const cdp = await context.browser().newBrowserCDPSession();
  const { id } = await cdp.send("Extensions.loadUnpacked", { path: folder });
  const page = await context.newPage();
  await page.goto("chrome-extension://" + id + "/popup.html");
  await page.waitForSelector("#claim");
  await page.fill("#claim", "Texto de prueba");
  await page.click("#analyze");
  await page.waitForSelector("#access-token");
  await page.fill("#access-token", "incorrecto");
  await page.click("#save-access");
  assert.match(await page.textContent("#access-status"), /43/);
  const key = randomBytes(32).toString("base64url");
  await page.fill("#access-token", key);
  await page.click("#save-access");
  await page.waitForSelector("#claim");
  await page.reload();
  await page.waitForSelector("#claim");
  assert.ok(await page.evaluate(async value => (await chrome.storage.session.get("access")).access === value, key));
  const worker = context.serviceWorkers().find(w => w.url().startsWith("chrome-extension://" + id));
  assert.ok(worker);
  // No external calls: intercept within the worker as well as blocking DNS.
  await worker.evaluate(value => {
    self.checked = false;
    self.fetch = async (url, options) => {
      self.checked = url.startsWith("https://api-fakelens.ramosoftechnologies.com/v1/operations/") &&
        options.method === "PUT" && options.headers.Authorization === "Bearer " + value &&
        !options.body.includes(value);
      return new Response(null, { status: 403 });
    };
  }, key);
  await page.click("#analyze");
  await page.click("#confirm-analysis");
  await page.waitForSelector("#error");
  assert.match(await page.textContent("#error"), /vencido o revocado/);
  assert.ok(await worker.evaluate(() => self.checked));
  // Simulate a new browser session with an existing pending ID. No new PUT.
  await page.evaluate(async () => {
    await chrome.storage.session.clear();
    const db = await import("./dist/storage.js");
    await db.updateCurrent(() => ({
      status: "analyzing", text: "Pendiente", modality: "Texto",
      id: crypto.randomUUID(), startedAt: Date.now(),
    }));
  });
  await worker.evaluate(value => {
    self.methods = [];
    self.fetch = async (url, options) => {
      self.methods.push(options.method || "GET");
      if (options.headers.Authorization !== "Bearer " + value) return new Response(null, { status: 401 });
      return Response.json({
        request_id: "recovered", model: "groq/test", label: "insufficient", score: null,
        score_calibrated: false, explanation: "Faltan datos.", evidence: [], limitations: [],
      });
    };
  }, key);
  await page.reload();
  await page.waitForSelector("#loading");
  await page.click("#access-needed");
  assert.deepEqual(await worker.evaluate(() => self.methods), []);
  await page.fill("#access-token", key);
  await page.click("#save-access");
  await page.waitForSelector("#result");
  assert.deepEqual(await worker.evaluate(() => self.methods), ["GET"]);
  assert.equal(await page.textContent("#analyzed-claim"), "Pendiente");
  await page.click("#settings-tab");
  await page.click("#purge");
  await page.click('#purge-dialog [value="purge"]');
  await page.waitForSelector("#access-needed");
  await page.waitForSelector("#claim");
  assert.equal(await page.inputValue("#claim"), "");
  assert.ok(await page.evaluate(async () => !("access" in await chrome.storage.session.get())));
});
