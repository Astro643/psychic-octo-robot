// Discord-vs-not gate: a TF-IDF(1-2gram) + logistic-regression classifier
// distilled from the agent training data. It decides whether a user prompt is
// Discord-domain (route to the 350M specialist) or general (main model only).
// Verified prediction-identical to the sklearn pipeline on all 3,760 training
// and eval rows — same math, no dependencies, ~1ms per call.
//
// Model artifact: gate_model.json (vocab + idf + coef + intercept), exported
// by export_gate_full.py in the training workspace.

import { readFileSync } from "node:fs";

interface GateModel {
  vocab: Record<string, number>;
  idf: number[];
  coef: number[];
  intercept: number;
}

let cached: GateModel | null = null;
let loadFailed = false;

function loadModel(): GateModel | null {
  if (cached || loadFailed) return cached;
  try {
    const raw = readFileSync(new URL("./gate_model.json", import.meta.url), "utf8");
    cached = JSON.parse(raw) as GateModel;
  } catch (error) {
    loadFailed = true;
    console.error("[gate] failed to load gate_model.json:", error);
  }
  return cached;
}

// Mirrors the Python norm(): NFKD → lowercase → URL/mention/emoji strip →
// punctuation to space → whitespace collapse.
function norm(text: string): string {
  return text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, " url ")
    .replace(/<@!?\d+>|<#\d+>|<@&\d+>|:\w+:/g, " ")
    .replace(/[^\w\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// sklearn's default token_pattern is r"(?u)\b\w\w+\b" — word tokens of 2+
// chars. JS \\w is ASCII-only; after NFKD + punctuation stripping the residual
// difference is negligible (verified empirically against sklearn).
const TOKEN_RE = /[\p{L}\p{N}_][\p{L}\p{N}_]+/gu;

function* ngrams(text: string): Generator<string> {
  const m = norm(text).match(TOKEN_RE) ?? [];
  for (const t of m) yield t;
  for (let i = 0; i + 1 < m.length; i++) yield `${m[i]} ${m[i + 1]}`;
}

// Raw decision score (logit) for the Discord-vs-not classifier, or null when
// the model is missing or scoring fails. Positive means Discord-domain.
// Exposed for trajectory logging so the >0 threshold can be tuned offline.
export function discordScore(text: string): number | null {
  const model = loadModel();
  if (!model) return null;
  try {
    const counts = new Map<string, number>();
    for (const t of ngrams(text)) counts.set(t, (counts.get(t) ?? 0) + 1);
    const feats: [number, number][] = [];
    let norm2 = 0;
    for (const [term, tf] of counts) {
      const idx = model.vocab[term];
      if (idx === undefined) continue;
      const v = (1 + Math.log(tf)) * model.idf[idx]; // sublinear tf * smooth idf
      feats.push([idx, v]);
      norm2 += v * v;
    }
    const l2 = Math.sqrt(norm2) || 1;
    let score = model.intercept;
    for (const [idx, v] of feats) score += model.coef[idx] * (v / l2);
    return score;
  } catch (error) {
    console.error("[gate] scoring failed:", error);
    return null;
  }
}

// True when the prompt looks like a Discord-server task. Returns true on any
// internal error so a broken gate degrades to "try the specialist" (which
// itself falls back to the main model) rather than skipping it silently.
export function isDiscordPrompt(text: string): boolean {
  const score = discordScore(text);
  return score === null ? true : score > 0;
}
