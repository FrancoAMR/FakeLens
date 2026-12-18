export { API } from "./config.js";
export const labels = {
  supported: "Probablemente respaldada",
  refuted_misleading: "Potencialmente falsa o engañosa",
  insufficient: "Información insuficiente",
};
export type AnalysisLabel = keyof typeof labels;
export interface AnalysisResponse {
  request_id: string;
  model: string;
  label: AnalysisLabel;
  score: number | null;
  score_calibrated: boolean;
  explanation: string | null;
  evidence: string[];
  limitations: string[];
}

export interface Capture {
  kind: "selection" | "post";
  text: string;
  truncated?: boolean;
  platform?: "X";
  author?: string;
  url?: string;
}
export interface Draft {
  text: string;
  capture?: Capture;
}
interface Session extends Draft {
  id: string;
  modality: "Texto";
}
export type Running = Session & { status: "analyzing"; startedAt: number };
export type Completed = Session & {
  status: "completed";
  startedAt: number;
  finishedAt: number;
  result: AnalysisResponse;
};
export type Failure = Session & {
  status: "interrupted" | "error";
  startedAt: number;
  finishedAt: number;
  message: string;
};
export type Current = (Session & { status: "idle" }) | Running | Completed | Failure;
export type Command =
  | { action: "restore" }
  | { action: "reset"; id: string }
  | { action: "draft" | "start"; id: string; draft: Draft };

export function empty(id: string): Current {
  return { id, status: "idle", text: "", modality: "Texto" };
}

// The expected ID belongs to the form that originated the command. Late events
// from another popup must not edit a later session or resubmit a finished one.
export function transition(current: Current, command: Command): Current {
  if (command.action === "restore" || current.id !== command.id) return current;
  if (command.action === "reset") {
    return current.status === "completed" ? empty(crypto.randomUUID()) : current;
  }
  if (current.status === "completed" || current.status === "analyzing") return current;
  const { text, capture } = command.draft;
  if (text.length > 2000) throw new Error("Texto demasiado largo");
  const draft = { text, capture, modality: "Texto" as const };
  if (command.action === "draft") return { ...draft, id: current.id, status: "idle" };
  if (!text.trim()) return current;
  return { ...draft, id: crypto.randomUUID(), status: "analyzing", startedAt: Date.now() };
}

export function origin({ capture }: Draft): string {
  if (!capture) return "Entrada manual";
  const source = capture.kind === "post" ? "Publicación" : "Selección";
  return [source, capture.platform, capture.author].filter(Boolean).join(" · ");
}
export function scoreText(score: number | null): string {
  return score === null ? "N/D" : `${Math.round(score * 100)} %`;
}
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}
export function parseAnalysisResponse(value: unknown): AnalysisResponse {
  const error = "La respuesta no es compatible con el contrato de análisis.";
  if (!isRecord(value)) throw new Error(error);
  const { request_id, model, label, score, score_calibrated, explanation, evidence, limitations } = value;
  if (
    typeof request_id !== "string" || typeof model !== "string" ||
    (label !== "supported" && label !== "refuted_misleading" && label !== "insufficient") ||
    (score !== null && (typeof score !== "number" || !Number.isFinite(score) || score < 0 || score > 1)) ||
    typeof score_calibrated !== "boolean" ||
    (explanation !== null && typeof explanation !== "string") ||
    !strings(evidence) || !strings(limitations)
  ) throw new Error(error);
  // Keep only response fields in the public contract, never raw headers or errors.
  return { request_id, model, label, score, score_calibrated, explanation, evidence, limitations };
}
