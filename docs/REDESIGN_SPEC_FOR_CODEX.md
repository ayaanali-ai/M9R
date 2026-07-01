# OathLock Redesign — "Instrument of Record" (Codex / GPT‑5.5 handoff spec)

You are continuing a website redesign for **OathLock**, a chain‑of‑custody layer
for AI coding agents (it seals what an agent did into tamper‑evident,
human‑approved evidence, then turns that evidence into rules the next run is bound
by). Stack: **Next.js (App Router) + Tailwind v4 + a semantic CSS token layer in
`src/app/globals.css`**. Read `AGENTS.md` first — this Next.js has breaking
changes; check `node_modules/next/dist/docs/` before using unfamiliar APIs.

## Design direction (do not drift from this)

Aesthetic: **Linear/Cursor precision + defense/forensic seriousness.** Dark,
crisp, generous spacing, hairline borders, restrained motion. Spend all visual
boldness on ONE signature object — the **sworn seal** (an engraved wax/notary
emblem). Everything else stays quiet.

Avoid the three AI defaults: cream‑serif‑terracotta, neon‑on‑black, and
newspaper‑broadsheet. This is oxblood **wax** + aged **brass** ledger voice.

### Tokens (already defined in `globals.css` under `:root`, prefix `--lp-`)

```
--lp-bg:#09090b  --lp-panel:#0e0d10  --lp-panel-2:#131217
--lp-hair:rgb(233 225 210/.08)  --lp-hair-strong:rgb(233 225 210/.14)
--lp-ink:#f2ede4 (headings)  --lp-text:#a7a09a (body)  --lp-muted:#6f6862  --lp-faint:#4c4640
--lp-oxblood:#8f1d2c  --lp-oxblood-lit:#c23a50   (brand wax; buttons/accents)
--lp-brass:#b9975b  --lp-brass-dim:#7c6743       (data‑plate/ledger voice)
```

Fonts already wired in `src/app/layout.tsx`: `--font-display` = Bricolage
Grotesque (headings), `--font-geist-sans` (body), `--font-geist-mono` (labels,
hashes, code — the "instrument" voice). Do NOT add new fonts.

### Signature: the sworn seal

An SVG emblem, `viewBox="0 0 340 340"`, `transform-origin:170px 170px`:
- outer brass bezel + 60 tick marks (long every 5th), slow rotation (`70s`);
- arced mono text on a circle path: `· OATHLOCK · SWORN RECORD · TAMPER-EVIDENT · CHAIN OF CUSTODY` counter‑rotating (`100s reverse`);
- embossed oxblood core (radial gradient `#d24a60→#8f1d2c→#380b12`);
- centre monogram = a **padlock inside an O** (oath + lock);
- **`prefers-reduced-motion` disables all rotation.**
Reference implementation lives in `Seal()` in `src/app/page.tsx` (ticks are
pre‑computed server‑side, not via client JS).

## STATUS — what is already done (DONE, verify, don't redo)

1. **`src/app/globals.css`** — appended a full `.lp-*` landing system at the end
   (after `.ambient-vignette`): tokens, header, buttons (`.lp-btn`,
   `-primary`/`-ghost`/`-sm`), eyebrow, hero, the framed **Sworn Record** card
   (`.lp-record`), custody chain (`.lp-chain`), rule card, seal (`.lp-seal`),
   trust band, sections, steps, capability cards, quote, final CTA, footer,
   focus states, reduced‑motion.
2. **`src/app/page.tsx`** — fully rewritten as a server component wrapped in
   `.lp`. Sections in order: Header → Hero (centered headline + framed Sworn
   Record visual with the seal) → TrustBand → Problem (4 cards) → Custody (3
   steps: Observe/Seal/Bind) → Capabilities (6 cards) → Assurance (quote) →
   FinalCTA → Footer. No `Nav`/`Footer`/`HomeDemo` imports anymore.

Verified: `tsc` 0 errors in `src/`, `eslint` clean, renders with no console
errors; primary button is the oxblood gradient, H1 is bone Bricolage, hero
centered.

## TODO — remaining scope to finish the full‑site redesign

Do these in order. After each, run `npx tsc --noEmit`, `npx eslint <files>`, and
`npm test`, and confirm the page renders.

### 1. Restyle the shared marketing chrome to match (Nav + Footer)
Other public pages (`/pricing`, `/security`, `/report/sample`, `/analyze`,
`/agents`, legal pages) still render the OLD `src/components/Nav.tsx` and
`src/components/Footer.tsx`. Bring them onto the `.lp-*` language:
- Nav → the `.lp-header` pattern: sticky, `backdrop-filter: blur(12px)`,
  hairline bottom border, `.lp-brand` with the `.lp-brand-seal` dot, `.lp-nav`
  links, a `.lp-btn.lp-btn-ghost.lp-btn-sm` "Enter workspace →".
- Footer → the `.lp-foot` pattern already in `globals.css`.
Keep all existing links/routes and any auth state logic; only change presentation.

### 2. Apply the identity to the auth page (`src/app/auth/page.tsx` + `AuthForm`)
The auth screen uses its own `.auth-*` CSS. Re‑skin the left "story" panel with
the oxblood bloom + faint guilloché grid (mirror `.lp-atmos`) and drop the sworn
seal into it as the hero mark. Keep the maroon accent = `#8f1d2c`. Do not touch
auth logic, Supabase calls, or copy semantics.

### 3. (Optional, larger) Carry the seal identity into the product shell
`src/components/product/ProductShell.tsx` renders the sidebar/topbar/brand. The
product UI already uses the `--ol-*` token system (Phases 1–4). Do NOT rip that
out. Only: replace the brand mark with the seal‑dot, and warm the topbar. Keep
`--ol-*` everywhere else.

### 4. Motion polish (optional)
Add a scroll‑reveal: a tiny client component using `IntersectionObserver` that
adds `.lp-in` to `.lp-reveal` elements when they enter view (the CSS for
`.lp-reveal`/`.lp-in` already exists). IMPORTANT: because `.lp-reveal` is
`opacity:0` by default, only add the class in a `"use client"` wrapper that is
guaranteed to hydrate, OR gate it behind a `useEffect` that also reveals on
no‑JS. Simplest safe option: skip `.lp-reveal` and keep the CSS `animate-fade-in`
load animations already used on the hero.

## Non‑negotiables (copy + product)
- No "failed run" as the primary phrase; no guaranteed savings/prevention; no
  cryptographic or real‑time‑supervision overclaims. `FORBIDDEN_PROOF_PHRASES`
  in `src/lib/agent-run-core.ts` lists banned words — do not use them.
- Keep the conservative assurance line: "OathLock evaluates evidence; it does not
  guarantee improvement…". Auth/RLS/redaction/human‑approval never bypassed.

## Voice for copy
Active voice, sentence case, plain verbs. Name things by what the user controls
(a "sworn record", "bound rules", "seal a session"), never DB nouns. Actions keep
the same verb through the flow ("Seal a session" → "Sealed"). Forensic/custody
vernacular used with restraint.

## Acceptance checklist
- [ ] `npx tsc --noEmit -p tsconfig.json` → 0 errors under `src/`
- [ ] `npx eslint <changed files>` → clean
- [ ] `npm test` → all pass (502+ currently)
- [ ] Homepage, Nav, Footer, and auth share ONE visual language
- [ ] Reduced‑motion disables seal rotation and entrance animations
- [ ] Keyboard focus visible on all links/buttons; responsive to 375px
- [ ] No overclaim phrases; assurance line intact
```
