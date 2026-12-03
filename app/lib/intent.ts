// Multi-class intent classifier: TF-IDF(1-2gram) + multinomial logistic
// regression, distilled from the agent training data. Answers "what is this
// prompt about?" with a label + calibrated confidence; callers decide what
// to do with it (fast lane, tool subsetting, or model fallback).
//
// Verified prediction-identical to the sklearn pipeline on all training rows
// (same math as app/lib/gate.ts, one level up: softmax over 12 classes).
// Model artifact: intent_model.json, exported by train_intent.py.

import { readFileSync } from "node:fs";

interface IntentModel {
  vocab: Record<string, number>;
  idf: number[];
  classes: string[];
  coef: number[][];
  intercept: number[];
}

let cached: IntentModel | null = null;
let loadFailed = false;

function loadModel(): IntentModel | null {
  if (cached || loadFailed) return cached;
  try {
    const raw = readFileSync(new URL("./intent_model.json", import.meta.url), "utf8");
    cached = JSON.parse(raw) as IntentModel;
  } catch (error) {
    loadFailed = true;
    console.error("[intent] failed to load intent_model.json:", error);
  }
  return cached;
}

// Same normalization as gate.ts / the Python training norm().
function norm(text: string): string {
  return text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, " URL ")
    .replace(/<@!?\d+>|<#\d+>|<@&\d+>|:\w+:/g, " ")
    .replace(/[^\w\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const TOKEN_RE = /[\p{L}\p{N}_][\p{L}\p{N}_]+/gu;

export interface IntentResult {
  label: string;
  confidence: number;
  probabilities: Record<string, number>;
}

// Returns the most likely intent + softmax confidence. On any internal error
// returns a low-confidence "other" so callers fall back to the model path.
export function classifyIntent(text: string): IntentResult {
  const fallback: IntentResult = { label: "other", confidence: 0, probabilities: {} };
  const model = loadModel();
  if (!model) return fallback;
  try {
    const counts = new Map<string, number>();
    const tokens = norm(text).match(TOKEN_RE) ?? [];
    for (const t of tokens) counts.set(t, (counts.get(t) ?? 0) + 1);
    for (let i = 0; i + 1 < tokens.length; i++) {
      const bg = `${tokens[i]} ${tokens[i + 1]}`;
      counts.set(bg, (counts.get(bg) ?? 0) + 1);
    }

    const feats: [number, number][] = [];
    let norm2 = 0;
    for (const [term, tf] of counts) {
      const idx = model.vocab[term];
      if (idx === undefined) continue;
      const v = (1 + Math.log(tf)) * model.idf[idx];
      feats.push([idx, v]);
      norm2 += v * v;
    }
    const l2 = Math.sqrt(norm2) || 1;

    // multinomial logistic regression: score_c = coef[c]·x + intercept[c]
    const scores = model.classes.map((_, c) => model.intercept[c]);
    for (const [idx, v] of feats) {
      const x = v / l2;
      for (let c = 0; c < scores.length; c++) scores[c] += model.coef[c][idx] * x;
    }
    const max = Math.max(...scores);
    const exps = scores.map((s) => Math.exp(s - max));
    const sum = exps.reduce((a, b) => a + b, 0);
    const probabilities: Record<string, number> = {};
    let best = 0;
    model.classes.forEach((label, c) => {
      probabilities[label] = exps[c] / sum;
      if (exps[c] > exps[best]) best = c;
    });
    return { label: model.classes[best], confidence: probabilities[model.classes[best]], probabilities };
  } catch (error) {
    console.error("[intent] scoring failed; defaulting to other:", error);
    return fallback;
  }
}
