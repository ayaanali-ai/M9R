import fs from "node:fs/promises";
import { Presentation, PresentationFile } from "@oai/artifact-tool";

const ROOT = "C:/RunLeak/runleak";
const OUT = `${ROOT}/artifacts`;
const QA = "C:/tmp/codex-presentations/019f4d3e/oathlock-thiel-deck/tmp/qa";
const logo = `${ROOT}/public/oathlock-logo.png`;
const watchfloor = `${ROOT}/artifacts/deck-assets/oathlock-watchfloor-codex.png`;
const passport = `${ROOT}/artifacts/deck-assets/oathlock-run-passport-codex.png`;

const C = {
  ink: "#0A0A0B",
  ink2: "#111216",
  panel: "#17181C",
  panel2: "#202126",
  ivory: "#F3EFE7",
  paper: "#E8E1D5",
  muted: "#A7A39B",
  steel: "#737983",
  line: "#34363D",
  oxblood: "#8E1118",
  crimson: "#B51C24",
  amber: "#E3A92B",
  green: "#43C59E",
};

const deck = Presentation.create({ slideSize: { width: 1280, height: 720 } });

async function bytes(path) {
  const b = await fs.readFile(path);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
}

function rect(slide, x, y, w, h, fill, opts = {}) {
  return slide.shapes.add({
    geometry: opts.geometry || "rect",
    name: opts.name,
    position: { left: x, top: y, width: w, height: h },
    fill,
    line: { style: "solid", fill: opts.line || fill, width: opts.lineWidth ?? 0 },
    borderRadius: opts.radius,
    shadow: opts.shadow,
  });
}

function text(slide, value, x, y, w, h, size = 24, color = C.ivory, opts = {}) {
  const shape = slide.shapes.add({
    geometry: "textbox",
    name: opts.name,
    position: { left: x, top: y, width: w, height: h },
    fill: "none",
    line: { style: "solid", fill: "none", width: 0 },
  });
  shape.text = value;
  shape.text.style = {
    fontFamily: opts.fontFamily || "Aptos",
    fontSize: size,
    bold: Boolean(opts.bold),
    color,
    alignment: opts.align || "left",
    verticalAlignment: opts.valign || "top",
  };
  return shape;
}

function rule(slide, x, y, w, color = C.line, h = 1) {
  return rect(slide, x, y, w, h, color);
}

function pill(slide, label, x, y, w, fill = C.panel2, color = C.paper) {
  rect(slide, x, y, w, 34, fill, { geometry: "roundRect", radius: "rounded-xl", line: C.line, lineWidth: 1 });
  text(slide, label, x + 10, y + 7, w - 20, 20, 14, color, { bold: true, align: "center" });
}

function slideBase(number, eyebrow) {
  const slide = deck.slides.add();
  slide.background.fill = C.ink;
  text(slide, eyebrow.toUpperCase(), 64, 40, 600, 24, 13, C.steel, { bold: true });
  text(slide, String(number).padStart(2, "0"), 1172, 42, 42, 20, 13, C.steel, { align: "right", bold: true });
  rule(slide, 64, 70, 1152, C.line, 1);
  return slide;
}

function title(slide, value, y = 92, w = 1120, size = 42) {
  return text(slide, value, 64, y, w, 118, size, C.ivory, { bold: true });
}

async function image(slide, path, x, y, w, h, fit = "cover", alt = "") {
  return slide.images.add({
    blob: await bytes(path),
    contentType: "image/png",
    alt,
    fit,
    position: { left: x, top: y, width: w, height: h },
    geometry: "roundRect",
    borderRadius: "rounded-xl",
  });
}

function callout(slide, n, label, x, y, w) {
  rect(slide, x, y, 26, 26, C.oxblood, { geometry: "ellipse" });
  text(slide, String(n), x, y + 4, 26, 18, 13, C.ivory, { bold: true, align: "center" });
  text(slide, label, x + 38, y + 2, w - 38, 26, 16, C.paper, { bold: true });
}

// 1 — Cover
{
  const s = deck.slides.add();
  s.background.fill = C.ink;
  rect(s, 0, 0, 18, 720, C.oxblood);
  rect(s, 825, 0, 455, 720, C.ivory);
  await image(s, logo, 918, 160, 270, 270, "contain", "Official OathLock logo");
  text(s, "OATHLOCK", 66, 54, 260, 25, 14, C.steel, { bold: true });
  text(s, "The control layer for\nAI coding-agent work", 66, 154, 710, 190, 52, C.ivory, { bold: true });
  text(s, "Agents work under rules. Humans approve the record. OathLock preserves it.", 68, 386, 650, 72, 24, C.paper);
  rule(s, 68, 510, 630, C.line, 1);
  text(s, "Ayaan Ali", 68, 542, 220, 28, 20, C.ivory, { bold: true });
  text(s, "Founder", 68, 575, 160, 24, 16, C.muted);
  text(s, "oathlock.vercel.app", 68, 650, 240, 22, 15, C.steel);
}

// 2 — Problem
{
  const s = slideBase(2, "The problem");
  title(s, "Agents can do the work. Teams still cannot trust the process.", 94, 1100, 40);
  const qs = [
    "Which agent performed the work?",
    "Which rules governed the run?",
    "What instructions did it receive?",
    "What verification did it perform?",
    "What did a human accept?",
  ];
  qs.forEach((q, i) => {
    const y = 260 + i * 70;
    text(s, `0${i + 1}`, 74, y + 4, 40, 24, 14, i === 4 ? C.crimson : C.steel, { bold: true });
    text(s, q, 132, y, 670, 36, 24, C.paper, { bold: i === 4 });
    rule(s, 132, y + 43, 675, C.line, 1);
  });
  rect(s, 882, 242, 280, 300, C.panel, { line: C.line, lineWidth: 1 });
  text(s, "THE GAP", 914, 272, 210, 20, 13, C.crimson, { bold: true });
  text(s, "The session behind the diff is still an ungoverned black box.", 914, 328, 210, 150, 30, C.ivory, { bold: true });
}

// 3 — Control gap
{
  const s = slideBase(3, "The new control gap");
  title(s, "The stack records outputs. It misses the agent run behind them.", 94, 1090, 40);
  const cols = [
    ["GIT", "what changed", C.paper],
    ["CI", "what checks ran", C.paper],
    ["REVIEW", "what a human saw", C.paper],
    ["AGENT", "what the model claims", C.muted],
  ];
  cols.forEach(([a, b, c], i) => {
    const x = 64 + i * 250;
    text(s, a, x, 260, 180, 32, 18, C.steel, { bold: true });
    text(s, b, x, 308, 190, 76, 25, c, { bold: true });
    rule(s, x, 410, 190, C.line, 2);
  });
  rect(s, 1020, 242, 196, 244, C.oxblood);
  text(s, "MISSING", 1044, 270, 150, 22, 14, C.ivory, { bold: true });
  text(s, "A governed record of the agent session itself.", 1044, 318, 148, 150, 23, C.ivory, { bold: true });
  text(s, "Git shows the diff. CI shows signals. OathLock records the controlled agent run behind them.", 64, 560, 1100, 64, 28, C.ivory, { bold: true });
}

// 4 — Workflow
{
  const s = slideBase(4, "OathLock");
  title(s, "One controlled record, from connection to human decision.", 94, 1050, 40);
  const stages = [
    ["BEFORE", "Agent identity\n+ active rules"],
    ["DURING", "Controlled run\n+ Agent Inbox"],
    ["AFTER", "Agent evidence\n+ human approval"],
    ["RECORD", "Run Passport\n+ Run Ledger"],
  ];
  stages.forEach(([k, v], i) => {
    const x = 64 + i * 294;
    if (i < 3) {
      rule(s, x + 222, 354, 72, C.crimson, 3);
      rect(s, x + 282, 347, 14, 14, C.crimson, { geometry: "triangle" });
    }
    rect(s, x, 246, 230, 216, i === 3 ? C.oxblood : C.panel, { line: i === 3 ? C.oxblood : C.line, lineWidth: 1 });
    text(s, k, x + 22, 270, 180, 22, 14, i === 3 ? C.ivory : C.crimson, { bold: true });
    text(s, v, x + 22, 326, 185, 82, 25, C.ivory, { bold: true });
  });
  text(s, "The agent does the operational work.", 64, 536, 520, 34, 25, C.paper, { bold: true });
  text(s, "The human remains the trust boundary.", 648, 536, 568, 34, 25, C.ivory, { bold: true, align: "right" });
}

// 5 — Product screenshots
{
  const s = slideBase(5, "The product in use");
  title(s, "The Watchfloor turns agent activity into a reviewable run record.", 90, 1110, 38);
  rect(s, 54, 190, 820, 461, C.panel, { line: C.line, lineWidth: 1 });
  await image(s, watchfloor, 60, 196, 808, 449, "cover", "OathLock Watchfloor with Codex run selected");
  callout(s, 1, "Agent identity + rules", 916, 240, 260);
  callout(s, 2, "Controlled run state", 916, 322, 260);
  callout(s, 3, "Human decision queue", 916, 404, 260);
  callout(s, 4, "Run Passport forms live", 916, 486, 260);
  text(s, "Real local product state · sanitized capture", 916, 600, 260, 24, 13, C.steel);
}

// 6 — Dogfood
{
  const s = slideBase(6, "Live Codex dogfood");
  title(s, "OathLock governed the task that added its own evidence workflow.", 90, 1110, 38);
  rect(s, 64, 206, 650, 420, C.panel, { line: C.line, lineWidth: 1 });
  text(s, "$ codex — normal repository task", 88, 232, 590, 24, 15, C.green, { bold: true, fontFamily: "Consolas" });
  const log = [
    "✓ connection verified",
    "✓ 2 active rules loaded",
    "✓ unrelated prior run rejected",
    "✓ one controlled run started",
    "✓ inbox checked before + after work",
    "✓ typecheck passed",
    "✓ 650 / 650 tests passed",
    "✓ production + CLI builds passed",
    "△ lint: 1 unrelated pre-existing error",
    "✓ evidence draft prepared",
    "✓ human approved exact draft",
    "✓ session linked; snapshots persisted",
  ];
  log.forEach((line, i) => text(s, line, 88, 280 + i * 25, 590, 21, 15, line.startsWith("△") ? C.amber : C.paper, { fontFamily: "Consolas" }));
  text(s, "NO SPECIAL PROMPT", 790, 228, 350, 22, 14, C.crimson, { bold: true });
  text(s, "The repository instructions activated the workflow automatically.", 790, 274, 365, 112, 31, C.ivory, { bold: true });
  rule(s, 790, 420, 360, C.line, 1);
  text(s, "Agents work.\nHumans approve.\nOathLock records.", 790, 460, 360, 130, 28, C.paper, { bold: true });
}

// 7 — Value
{
  const s = slideBase(7, "Why this matters");
  title(s, "More autonomy needs a better place for human judgment.", 94, 1080, 40);
  text(s, "WITHOUT OATHLOCK", 66, 230, 440, 24, 14, C.steel, { bold: true });
  text(s, "WITH OATHLOCK", 704, 230, 440, 24, 14, C.crimson, { bold: true });
  const left = ["loosely governed prompts", "scattered self-reported evidence", "unclear identity + attribution", "supervise constantly or trust blindly"];
  const right = ["rules available before work", "instructions + evidence tied to a run", "identity tied to approved connection", "review, revoke, preserve history"];
  left.forEach((v, i) => {
    text(s, "—", 68, 292 + i * 68, 30, 30, 24, C.steel, { bold: true });
    text(s, v, 110, 290 + i * 68, 450, 40, 23, C.muted);
  });
  right.forEach((v, i) => {
    text(s, "+", 706, 292 + i * 68, 30, 30, 24, C.crimson, { bold: true });
    text(s, v, 748, 290 + i * 68, 450, 40, 23, C.ivory, { bold: true });
  });
  rect(s, 610, 260, 2, 320, C.line);
}

// 8 — Differentiation
{
  const s = slideBase(8, "Competitive differentiation");
  title(s, "Code-review tools judge the diff. OathLock controls and records the run behind it.", 88, 1120, 37);
  const rows = [
    ["AI CODE REVIEW", "Evaluates the resulting code change"],
    ["CI / STATIC ANALYSIS", "Produces verification signals"],
    ["AGENT AUTHORIZATION", "Grants access and permissions"],
    ["AGENT OBSERVABILITY", "Captures activity and telemetry"],
    ["OATHLOCK", "Identity + rules + instructions + evidence + human decision"],
  ];
  rows.forEach(([k, v], i) => {
    const y = 226 + i * 76;
    const active = i === 4;
    if (active) rect(s, 54, y - 10, 1172, 64, C.oxblood);
    text(s, k, 74, y, 290, 24, 15, active ? C.ivory : C.steel, { bold: true });
    text(s, v, 388, y - 2, 780, 32, 23, active ? C.ivory : C.paper, { bold: active });
    if (!active) rule(s, 74, y + 46, 1110, C.line, 1);
  });
  text(s, "Different layer. Complementary to Git, CI, and code review.", 64, 640, 900, 26, 18, C.muted);
}

// 9 — Wedge
{
  const s = slideBase(9, "The focused wedge");
  title(s, "Start where agent work is high-value, measurable, and already reviewed.", 92, 1110, 40);
  const points = [
    ["HIGH VALUE", "Repository changes affect real products and infrastructure."],
    ["MEASURABLE", "Tests, builds, diffs, commands, and review decisions create evidence."],
    ["MULTI-AGENT", "Teams already move between Codex, Claude Code, Cursor, and OpenCode."],
  ];
  points.forEach(([k, v], i) => {
    const x = 64 + i * 384;
    text(s, `0${i + 1}`, x, 238, 40, 24, 14, C.crimson, { bold: true });
    text(s, k, x, 286, 290, 26, 16, C.steel, { bold: true });
    text(s, v, x, 338, 320, 142, 27, C.ivory, { bold: true });
  });
  rect(s, 64, 536, 1152, 88, C.panel, { line: C.line, lineWidth: 1 });
  text(s, "INITIAL USER", 88, 562, 140, 20, 13, C.crimson, { bold: true });
  text(s, "Engineering teams letting coding agents make meaningful repository changes.", 250, 550, 900, 48, 26, C.paper, { bold: true });
}

// 10 — Vision
{
  const s = slideBase(10, "From repo control to Agent Work OS");
  title(s, "The coding-agent wedge becomes the operating layer for trusted agent work.", 88, 1120, 38);
  const lanes = [
    ["NOW", "Repo control", "identity · rules · controlled runs · inbox · evidence · approval · Run Passport"],
    ["NEXT", "Engineering workflows", "PR-linked passports · richer permissions · cross-repo ledger · approval workflows"],
    ["VISION", "Agent Work OS", "portable identity · reviewed work history · revocation · reputation grounded in run records"],
  ];
  lanes.forEach(([phase, head, body], i) => {
    const y = 220 + i * 132;
    rect(s, 64, y, 126, 94, i === 0 ? C.oxblood : C.panel2, { line: i === 0 ? C.oxblood : C.line, lineWidth: 1 });
    text(s, phase, 64, y + 34, 126, 24, 15, C.ivory, { bold: true, align: "center" });
    text(s, head, 228, y + 4, 320, 32, 25, C.ivory, { bold: true });
    text(s, body, 570, y + 2, 620, 68, 19, i === 2 ? C.ivory : C.paper, { bold: i === 2 });
    if (i < 2) rule(s, 126, y + 94, 2, 38, C.crimson, 2);
  });
  text(s, "Roadmap and vision are explicitly future capabilities.", 64, 644, 720, 22, 14, C.steel);
}

// 11 — Founder + status
{
  const s = slideBase(11, "Founder + current status");
  title(s, "Ayaan Ali is building OathLock by using it on OathLock.", 92, 1090, 40);
  rect(s, 64, 226, 406, 380, C.ivory);
  text(s, "AYAAN ALI", 104, 300, 290, 32, 24, C.ink, { bold: true });
  text(s, "19 · sole founder\nUndergraduate student\nHouston, Texas", 104, 354, 290, 94, 20, "#37383C");
  text(s, "CURRENT PRODUCT", 540, 236, 270, 22, 14, C.crimson, { bold: true });
  const status = [
    "Working CLI + authenticated dashboard",
    "Controlled runs, rules, inbox, evidence + approval",
    "Run Passport, Run Ledger + revocation",
    "Repo-native workflows for four coding agents",
    "Dogfooded through real Codex development runs",
  ];
  status.forEach((v, i) => {
    rect(s, 544, 296 + i * 58, 9, 9, i === 4 ? C.crimson : C.steel, { geometry: "ellipse" });
    text(s, v, 574, 286 + i * 58, 610, 36, 21, C.paper, { bold: i === 4 });
  });
  text(s, "Functional and actively tested. No external adoption claimed.", 540, 594, 640, 30, 16, C.muted);
}

// 12 — Close
{
  const s = deck.slides.add();
  s.background.fill = C.ink;
  rect(s, 0, 0, 18, 720, C.oxblood);
  await image(s, logo, 1000, 64, 150, 150, "contain", "Official OathLock logo");
  text(s, "WHAT I WANT TO MAKE TRUE", 66, 58, 520, 24, 14, C.crimson, { bold: true });
  text(s, "Teams give coding agents more autonomy because humans keep the rules, intervention, review, and revocation.", 66, 112, 820, 170, 39, C.ivory, { bold: true });
  const targets = [
    "10 serious engineering design partners",
    "1,000 real controlled coding-agent runs",
    "Reliable Codex, Claude Code, Cursor + OpenCode workflows",
    "Run Passports attached to real review + PR workflows",
  ];
  targets.forEach((v, i) => {
    text(s, String(i + 1).padStart(2, "0"), 68, 340 + i * 54, 38, 24, 14, C.crimson, { bold: true });
    text(s, v, 122, 334 + i * 54, 810, 34, 21, C.paper, { bold: true });
  });
  rule(s, 66, 586, 1084, C.line, 1);
  text(s, "Agents work under rules. Humans approve the record. OathLock preserves it.", 66, 616, 930, 34, 23, C.ivory, { bold: true });
  text(s, "oathlock.vercel.app", 942, 654, 208, 22, 15, C.steel, { align: "right" });
}

await fs.mkdir(OUT, { recursive: true });
await fs.mkdir(QA, { recursive: true });

for (const [i, s] of deck.slides.items.entries()) {
  const stem = `slide-${String(i + 1).padStart(2, "0")}`;
  const png = await deck.export({ slide: s, format: "png", scale: 1 });
  await fs.writeFile(`${QA}/${stem}.png`, new Uint8Array(await png.arrayBuffer()));
  const layout = await s.export({ format: "layout" });
  await fs.writeFile(`${QA}/${stem}.layout.json`, await layout.text());
}

const montage = await deck.export({ format: "webp", montage: true, scale: 1 });
await fs.writeFile(`${QA}/deck-montage.webp`, new Uint8Array(await montage.arrayBuffer()));

const pptx = await PresentationFile.exportPptx(deck);
await pptx.save(`${OUT}/OathLock_Thiel_Fellowship_Deck.pptx`);
console.log(`Built ${deck.slides.items.length} slides`);
