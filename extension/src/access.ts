import { requiresAccess } from "./config.js";

export async function sessionToken(): Promise<string> {
  if (!requiresAccess) return "";
  const { access } = await chrome.storage.session.get("access");
  return typeof access === "string" ? access : "";
}

export async function saveAccess(token: string): Promise<void> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new Error("Formato inválido");
  await chrome.storage.session.set({ access: token });
}
