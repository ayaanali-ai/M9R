# frontend-ux-audit (emulated subagent)

Role: implement the visible product update in the dark technical infrastructure style.

## Logo / brand

- The approved `[ RL ]` bracket mark (`logo.png`, blue letters / white brackets on
  near-black) was copied to `public/logo.png` and wrapped in a new `Logo` component
  (`src/components/Logo.tsx`) using `next/image`.
- Replaced the previous lime "R" chip + wordmark in `Nav` and `Footer` with `Logo`.
- No running-man logo exists or was introduced.
- Brand accent repointed from lime (`#C8F135`) to the logo blue (`#1E5BFF`) via the
  `--lime` CSS variable and the `.text-lime/.bg-lime/.border-lime` utilities, plus a
  sweep of the hardcoded lime hover `#b8e030` → `#1648cc` and `bg-lime text-black` →
  `bg-lime text-white` for button contrast. Class names were intentionally left named
  "lime" to avoid a churny sitewide rename; they now render brand blue.

## Components created

- `MassEnergyLedger.tsx` (client): editable joules/1k input, deployment selector,
  reset-assumptions button, 6 metric cards (Token Waste, Dollar Waste, Latency Waste,
  Estimated Energy, Estimated Avoidable Heat, Modeled Infrastructure Burden Index), a
  simple stacked useful-vs-waste bar, per-mode interpretation copy, required caveat.
- `RootCauseDiagnosis.tsx`: renders `WasteFinding[]` into likely cause, evidence,
  affected steps, recommended fix, confidence, implementation difficulty.
- `PreventionPlan.tsx`: six prevention items (cache, compress, retry limits, model
  routing, deltas, budget gates) each with trigger/fix/impact/confidence/difficulty;
  highlights items triggered by the supplied findings.

## Pages touched

- `/` homepage: new hero positioning ("RunLeak is the resource ledger for AI agents."),
  support line ("Today AI waste costs money. Tomorrow it costs mass and energy."), four
  proof cards, "Evidence before narrative." block, "From Analyzer to Governor" roadmap.
  Kept existing honest sections (detector status, terminal proof, FAQ).
- `/report/sample`: added Root-Cause Diagnosis, Prevention Plan, Mass & Energy Ledger,
  and a Caveats section. Existing summary/finding sections unchanged.
- `/bench`: new Benchmark Mode page (no fabricated numbers).

## Visual direction

Near-black background, white primary text, gray secondary, subtle `#1a1a1a`/`#222`
borders, technical cards, terminal-style proof blocks retained. No rockets, planets,
gradients, or sci-fi dashboard aesthetics.

## Unresolved UX risks

- The "lime"-named utilities now render blue; a future contributor reading class names
  could be confused. Documented in `globals.css` with a comment.
- `next/image` with a PNG logo is fine on dark bg (logo's own bg is black). A
  transparent SVG would be crisper at small sizes but the user supplied the PNG.

Status: PASS.
