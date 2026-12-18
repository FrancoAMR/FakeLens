import { readFile, writeFile, mkdir, copyFile } from "node:fs/promises";
import { resolve } from "node:path";

const api = "https://api-fakelens.ramosoftechnologies.com";
const out = resolve("build/production");
const manifest = JSON.parse(await readFile("manifest.json", "utf8"));
manifest.host_permissions = [api + "/*"];
manifest.content_security_policy.extension_pages += "; connect-src " + api;
await mkdir(out + "/icons", { recursive: true });
for (const file of ["popup.html", "popup.css", "icons/logo.svg", ...Object.values(manifest.icons)])
  await copyFile(file, out + "/" + file);
await writeFile(out + "/manifest.json", JSON.stringify(manifest, null, 2) + "\n");
await writeFile(out + "/dist/config.js",
  'export const API = "' + api + '";\nexport const requiresAccess = true;\n');
