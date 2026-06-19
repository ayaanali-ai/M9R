import { normalizeText } from "./normalizeText.js";

export function cosineSimilarity(textA: string, textB: string): number {
  const a = normalizeText(textA);
  const b = normalizeText(textB);
  const wordsA = a.split(/\s+/);
  const wordsB = b.split(/\s+/);
  const freqA = new Map<string, number>();
  const freqB = new Map<string, number>();
  for (const w of wordsA) freqA.set(w, (freqA.get(w) || 0) + 1);
  for (const w of wordsB) freqB.set(w, (freqB.get(w) || 0) + 1);
  const allWords = new Set([...freqA.keys(), ...freqB.keys()]);
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (const w of allWords) {
    const fa = freqA.get(w) || 0;
    const fb = freqB.get(w) || 0;
    dot += fa * fb;
    magA += fa * fa;
    magB += fb * fb;
  }
  if (magA === 0 || magB === 0) return 0;
  return dot / (Math.sqrt(magA) * Math.sqrt(magB));
}
