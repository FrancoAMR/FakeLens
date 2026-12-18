import { transition, type Command, type Running } from "./analysis.js";
import { runOperation } from "./operations.js";
import { CHANNEL, finish, readCurrent, updateCurrent } from "./storage.js";

import { sessionToken } from "./access.js";
import { requiresAccess } from "./config.js";

const channel = new BroadcastChannel(CHANNEL);
const alarmPrefix = "recover:";
const inFlight = new Set<string>();

async function follow(job: Running, submit: boolean): Promise<void> {
  if (inFlight.has(job.id)) return;
  inFlight.add(job.id);
  const name = alarmPrefix + job.id;
  try {
    // A wake-up for a suspended worker, not a keep-alive. Only pending jobs
    // need one; the popup and browser startup also recover independently.
    const token = await sessionToken();
    if (requiresAccess && !token) {
      // A new browser session loses its token. Never resubmit the claim.
      await chrome.alarms.clear(name);
      channel.postMessage("access-needed");
      return;
    }
    await chrome.alarms.create(name, { periodInMinutes: 1 });
    const outcome = await runOperation(job, submit, token);
    const { changed } = await finish(outcome);
    if (changed) channel.postMessage(outcome.status === "completed" ? "completed" : "current");
    await chrome.alarms.clear(name);
  } catch {
    // A failed commit leaves the job pending for a later read (no new PUT).
    channel.postMessage("storage-error");
  } finally {
    inFlight.delete(job.id);
  }
}

async function restore(alarm?: string): Promise<void> {
  const current = await readCurrent();
  if (current.status === "analyzing") void follow(current, false);
  if (alarm && (current.status !== "analyzing" || alarm !== alarmPrefix + current.id)) {
    await chrome.alarms.clear(alarm);
  }
}

async function handle(command: Command): Promise<void> {
  if (command.action === "restore") return restore();
  const { current, changed } = await updateCurrent((state) => transition(state, command));
  if (!changed) return;
  if (current.status === "analyzing") void follow(current, true);
  channel.postMessage("current");
}

chrome.runtime.onMessage.addListener((command: Command, sender, respond) => {
  if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL("popup.html")) return;
  void handle(command).then(() => respond(true), () => respond(false));
  return true;
});
chrome.runtime.onStartup.addListener(() => {
  void restore().catch(() => channel.postMessage("storage-error"));
});
chrome.alarms.onAlarm.addListener(({ name }) => {
  if (name.startsWith(alarmPrefix)) void restore(name).catch(() => channel.postMessage("storage-error"));
});
