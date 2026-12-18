import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

// Bind before opening Chrome: never fall through to a real provider.
test("MV3: reopen, stop worker, synchronize views and browse immutable history", { timeout: 60_000 }, async (t) => {
  const jobs = new Map();
  let submissions = 0;
  const server = createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/healthz") return res.end('{"status":"ok","model_ready":true}');
    if (!req.url.startsWith("/v1/operations/")) return res.writeHead(404).end();
    if (req.method === "PUT") {
      let body = "";
      for await (const chunk of req) body += chunk;
      submissions++;
      jobs.set(req.url, { claim: JSON.parse(body).claim, ready: Promise.withResolvers() });
      return res.writeHead(202).end();
    }
    const job = jobs.get(req.url);
    if (!job) return res.writeHead(404).end();
    const response = await job.ready.promise;
    if (response === null) return res.writeHead(404).end();
    res.end(JSON.stringify(response));
  });
  server.listen(8000, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    for (const job of jobs.values()) job.ready.resolve(null);
    server.closeAllConnections();
    server.close();
  });
  const context = await chromium.launchPersistentContext("", {
    channel: "chrome", headless: true,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--enable-unsafe-extension-debugging"],
  });
  t.after(() => context.close());
  context.setDefaultTimeout(5000);
  const cdp = await context.browser().newBrowserCDPSession();
  const control = await context.newCDPSession(context.pages()[0]);
  let versionId;
  control.on("ServiceWorker.workerVersionUpdated", ({ versions }) => {
    for (const v of versions) if (v.scriptURL.endsWith("/dist/background.js")) versionId = v.versionId;
  });
  await control.send("ServiceWorker.enable");
  const { id } = await cdp.send("Extensions.loadUnpacked", { path: fileURLToPath(new URL("../", import.meta.url)) });
  const errors = [];
  const open = async () => {
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`chrome-extension://${id}/popup.html`);
    return page;
  };
  const nextJob = async (index) => {
    for (let i = 0; i < 100 && jobs.size < index; i++) await delay(25);
    assert.equal(jobs.size, index);
    return [...jobs.values()][index - 1];
  };
  const result = {
    request_id: "abc", model: "groq/demo", label: "insufficient", score: null,
    score_calibrated: false, explanation: "Faltan datos.", evidence: ["https://example.org/a"], limitations: ["Prueba"],
  };

  let popup = await open();
  await popup.fill("#claim", "Borrador de prueba");
  await popup.close();
  popup = await open();
  await popup.waitForFunction(() => document.querySelector("#claim").value === "Borrador de prueba");
  await popup.click("#analyze");
  assert.equal(await popup.textContent("#review-text"), "Borrador de prueba");
  await popup.click('#confirm-send [value="cancel"]');
  assert.equal(submissions, 0);
  await popup.click("#analyze");
  await popup.click("#confirm-analysis");
  const first = await nextJob(1);
  assert.equal(first.claim, "Borrador de prueba");
  await popup.close();
  await delay(1100);
  popup = await open();
  await popup.waitForSelector("#loading");
  assert.ok(parseInt(await popup.textContent("#elapsed")) >= 1);
  await popup.close();
  first.ready.resolve(result);
  popup = await open();
  await popup.waitForSelector("#result");
  assert.equal(await popup.textContent("#score"), "N/D");
  await popup.click("#expand-result");
  await popup.click("#settings-tab");
  await popup.selectOption("#theme", "light");
  await popup.click("#history-tab");
  await popup.waitForSelector(".history-item");
  assert.equal(await popup.locator(".history-item").count(), 1);
  await popup.click(".history-item");
  await popup.waitForSelector("#historic");
  assert.equal(await popup.textContent("#evidence"), result.evidence[0]);
  assert.equal(submissions, 1);
  await popup.click("#back-history");
  await popup.click("#analysis-tab");
  await popup.click("#new-analysis");
  await popup.waitForSelector("#claim");
  assert.equal(await popup.inputValue("#claim"), "");

  const other = await open();
  await other.waitForSelector("#claim");
  await other.fill("#claim", "Segunda afirmación");
  await popup.waitForFunction(() => document.querySelector("#claim").value === "Segunda afirmación");
  await Promise.all([other, popup].map((page) => page.evaluate(() => document.querySelector("#analysis-form").requestSubmit())));
  await Promise.all([other, popup].map((page) => page.click("#confirm-analysis")));
  const second = await nextJob(2);
  await popup.waitForSelector("#loading");
  await other.waitForSelector("#loading");
  await popup.click("#history-tab");
  await popup.click(".history-item");
  await popup.waitForSelector("#historic");
  assert.equal(await popup.textContent("#analyzed-claim"), first.claim);
  await other.close();
  assert.ok(versionId);
  await control.send("ServiceWorker.stopWorker", { versionId });
  second.ready.resolve({ ...result, request_id: "def", label: "supported", score: 0.9 });
  const recovered = await open();
  await recovered.waitForSelector("#result");
  assert.equal(await recovered.textContent("#score"), "90 %");
  assert.equal(await popup.textContent("#analyzed-claim"), first.claim);
  assert.equal(submissions, 2);
  await popup.click("#back-history");
  await popup.waitForSelector("#history-list li:nth-child(2)");
  assert.equal(await popup.locator(".history-item strong").first().textContent(), second.claim);
  await popup.fill("#history-query", "BORRADOR");
  assert.equal(await popup.locator(".history-item").count(), 1);
  await popup.selectOption("#history-label", "supported");
  assert.equal(await popup.locator(".history-item").count(), 0);
  await popup.fill("#history-query", "");
  await popup.click("#history-list .danger");
  await popup.click('#delete-dialog [value="cancel"]');
  assert.equal(await popup.locator(".history-item").count(), 1);
  await popup.click("#history-list .danger");
  await popup.click('#delete-dialog [value="delete"]');
  await popup.waitForSelector(".history-item", { state: "detached" });
  await popup.selectOption("#history-label", "");
  assert.equal(await popup.locator(".history-item").count(), 1);
  assert.equal(await recovered.textContent("#score"), "90 %");

  await recovered.click("#new-analysis");
  await recovered.fill("#claim", "Interrumpida");
  await recovered.click("#analyze");
  await recovered.click("#confirm-analysis");
  const third = await nextJob(3);
  await popup.click("#clear-history");
  await popup.click('#delete-dialog [value="delete"]');
  await popup.waitForSelector(".history-item", { state: "detached" });
  assert.equal(await popup.inputValue("#theme"), "light");
  assert.ok(await recovered.isVisible("#loading"));
  third.ready.resolve(null);
  await recovered.waitForSelector("#error");
  await recovered.reload();
  await recovered.waitForSelector("#error");
  assert.equal(await recovered.inputValue("#claim"), third.claim);
  assert.equal(await recovered.textContent("#analyze"), "Reintentar");
  assert.equal(submissions, 3);
  await recovered.click("#analyze");
  await recovered.click("#confirm-analysis");
  (await nextJob(4)).ready.resolve(result);
  await popup.waitForSelector(".history-item");
  await recovered.waitForSelector("#result");
  assert.equal(submissions, 4);

  // Exercise Chrome's real toolbar popup against a local X fixture.
  await recovered.click("#new-analysis");
  const tab = context.pages()[0];
  const url = "https://x.com/demo/status/123";
  await tab.route("**/*", (route) => route.fulfill({
    contentType: "text/html", body: '<article><a href="/demo/status/123?tracking=1"><time>Hoy</time></a><div data-testid="tweetText">Texto capturado</div></article>',
  }));
  await tab.goto(url);
  await tab.bringToFront();
  const { targetInfos } = await cdp.send("Target.getTargets", { filter: [{ type: "tab" }] });
  const targetId = targetInfos.find((target) => target.url === url).targetId;
  await cdp.send("Extensions.triggerAction", { id, targetId });
  await recovered.waitForFunction(() => chrome.extension.getViews({ type: "popup" })[0]?.document.querySelector("#capture")?.offsetWidth);
  await recovered.evaluate(() => chrome.extension.getViews({ type: "popup" })[0].document.querySelector("#capture").click());
  await recovered.waitForFunction(() => document.querySelector("#claim").value === "Texto capturado");
  await recovered.evaluate(() => chrome.extension.getViews({ type: "popup" })[0].close());
  await recovered.reload();
  await recovered.waitForSelector("#capture-source");
  assert.match(await recovered.textContent("#capture-source"), /X · @demo/);
  await recovered.click("#analyze");
  await recovered.click("#confirm-analysis");
  (await nextJob(5)).ready.resolve(result);
  await recovered.waitForSelector("#expand-result");
  await recovered.click("#expand-result");
  assert.match(await recovered.textContent("#technical"), /https:\/\/x.com\/demo\/status\/123/);
  assert.doesNotMatch(await recovered.textContent("#technical"), /tracking/);
  assert.equal(submissions, 5);
  await recovered.click("#settings-tab");
  await recovered.click("#purge");
  await recovered.click('#purge-dialog [value="purge"]');
  await recovered.waitForSelector("#claim");
  assert.equal(await recovered.inputValue("#claim"), "");
  await recovered.click("#mode-button");
  await recovered.click("#history-tab");
  assert.equal(await recovered.locator(".history-item").count(), 0);
  assert.equal(await recovered.inputValue("#theme"), "dark");
  assert.deepEqual(errors, []);
});
