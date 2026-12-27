import { randomInt } from "node:crypto";
import { generateSearch, generateTrip, rng } from "./bench-data.ts";

// Generate a challenge without opening apps, invoking providers or using a mic.
export function huddleTrials(seed = Number(process.env.M9R_TEST_SEED ?? randomInt(2 ** 32))) {
  if (!Number.isInteger(seed) || seed < 0 || seed >= 2 ** 32) throw Error("Expected a uint32 M9R_TEST_SEED");
  const r = rng(seed);
  const pick = <T>(items: T[]) => items[Math.floor(r() * items.length)]!;
  const hotel = pick(generateTrip(seed).hotels);
  const code = generateSearch(seed).targetCode;
  const topic = pick([hotel.name, hotel.zone, "a " + hotel.price + " dollar travel budget"]);
  const actor = pick(["Claude", "Codex"]);
  const peer = actor === "Claude" ? "Codex" : "Claude";
  const action = pick([
    [`type the reference ${code} into the blank test note.`, "Leave it unsaved."],
    [`draw a ${pick(["circle", "box", "star"])} in the ${pick(["upper", "lower"])} left corner.`, "Use the screen overlay."],
    [`open ${pick(["Calculator", "File Explorer", "Paint"])}.`, "Leave it in the foreground."],
    [`type ${hotel.name} into the empty browser search field.`, "Leave it there without submitting."],
  ])!;
  const trials = [
    {agent:actor, kind:"work", head:pick(["please ", ""])+action[0], tail:action[1]!},
    {agent:peer, kind:"explain", head:`how would you explain ${topic}?`, tail:pick(["Just explain.", "Use one sentence."])},
    {agent:actor, kind:"handoff", head:`ask ${peer} a question about ${topic}.`, tail:`Let ${peer} answer.`},
    {agent:peer, kind:"handoff", head:`ask ${actor} one question about ${code}.`, tail:"Give them time to answer."},
  ];
  return {seed, trials:trials.map(trial=>({...trial, head:trial.agent+", "+trial.head,
    gap:530+Math.floor(r()*360), latency:30+Math.floor(r()*70)}))};
}

// Supply verified hits and the final score shown by Aim Trainer. Task duration
// includes setup and provider waits and cannot substitute for the displayed mean.
export function aimScore(hits: number, meanMs?: number) {
  if (!Number.isInteger(hits) || hits < 0 || hits > 30) throw Error("Expected 0 to 30 verified hits");
  if (hits < 30) return { hits, status: "incomplete" };
  if (!meanMs || !Number.isFinite(meanMs) || meanMs < 0) throw Error("Missing or invalid final mean in ms");
  return { hits, status: "complete", meanMs, targetsPerMinute: 60000 / meanMs };
}

if (import.meta.main) {
  const [mode, hits, mean] = process.argv.slice(2);
  if (mode && mode !== "aim") throw Error("Usage: npm run bench:huddle [-- aim HITS MEAN_MS]");
  console.log(JSON.stringify(mode ? aimScore(Number(hits), Number(mean)) : huddleTrials(), null, 2));
}
