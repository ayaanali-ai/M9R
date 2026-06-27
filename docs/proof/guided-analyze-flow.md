# Guided Analyze Flow v0

How a first-time user gets value from OathLock without it becoming a coding
platform, wrapper, silent monitor, or dashboard-heavy product.

## First-time user flow

The front door is [`/analyze`](../../src/app/analyze/page.tsx), powered by
[`GuidedAnalyze`](../../src/components/product/GuidedAnalyze.tsx):

1. **Choose input** — paste a session, upload a session file, or try a sample
   session. No account or setup is required for the first report.
2. **Identify agent** — Claude Code CLI, Claude Desktop / web, Cursor, Codex, or
   Other/unknown. Auto-detected when possible
   ([`detectAgentFromText`](../../src/lib/agent-targets.ts)), always overridable.

   Session intake differs by tool, because export paths differ:

   - **Claude Code CLI** — use `/export [filename]` to export the conversation as
     plain text, or paste the visible terminal session. Advanced users can upload
     a local JSONL session file if they know where Claude Code stores them.
   - **Claude Desktop / web** — manually copy the relevant conversation text and
     paste it, or use Claude's account data export (Settings → Privacy) *only*
     with review/extraction, since it may include broader chat history. There is
     no per-session technical trace export.
   - **Cursor / Codex / Other** — paste or upload the relevant session
     (Agent/Composer/Chat for Cursor, transcript or local session output for
     Codex, any transcript for Other).

   > OathLock should not assume every Claude user is using Claude Code CLI.
   > `/export` is a Claude Code terminal command and is shown only for the
   > Claude Code CLI source.
3. **Redaction preview** — [`redactSession`](../../src/lib/session-redaction.ts)
   runs *before* analysis. The user sees a redaction summary, the redacted
   preview, can copy/download it, and must tick two consent boxes:
   - "I reviewed the redacted session and have permission to analyze it."
   - "I understand automatic redaction may not catch everything."
4. **Analyze** — only the redacted, normalized hand-off is staged and routed
   into the **existing** parser → report → rules pipeline. Analysis logic is not
   forked, so evidence reliability behavior is preserved end to end.
5. **Use these rules in your next run** —
   [`RuleInstallPanel`](../../src/components/report/RuleInstallPanel.tsx) asks
   which agent comes next and shows the right export (CLAUDE.md / Cursor rule +
   AGENTS.md / AGENTS.md / generic copy block) with a short explanation.

The product loop: **paste/upload → redaction preview → evidence-backed report →
generated rules → promote to workspace → choose target agent → export/install →
compare future session.**

## Trust model

- **Preview-first redaction.** Secrets are replaced with typed placeholders
  (`[REDACTED:OPENAI_KEY]`, …) before anything is analyzed. The session
  structure (commands, errors, edits) is preserved so behavioral analysis still
  works.
- **No guaranteed safety.** Redaction returns an honest `confidence` plus
  warnings — including "Automatic redaction helps, but it is not perfect. Review
  before analyzing." We never claim guaranteed protection.
- **Submit only after consent.** [`canRunAnalysis`](../../src/lib/analyze-flow.ts)
  keeps the Analyze action closed until both boxes are ticked.
- **Beside, not instead of.** OathLock reads a session you already produced in
  Claude/Cursor/Codex and hands rules back into them. It is not a coding editor,
  collector, or background monitor.

## Why OathLock does not require coding inside OathLock

The receipt is the report; the **workspace ruleset is the product**. Users keep
working in their own agent and editor. OathLock's job is to turn a session into
durable, evidence-backed rules and to check whether the next run actually
improved — none of which requires writing code inside OathLock.

## Why paste/upload comes before CLI/collector

First value must not require setup. Paste/upload delivers a report in under a
minute with nothing installed. A CLI or collector raises the activation cost and
the trust bar (it touches the user's machine and live sessions), so they come
later, opt-in, and repo-scoped — never as the first thing a new user must do.

## Future ladder

1. **Web flow** (this) — paste/upload, redact, report, rules, export.
2. **CLI** — export a session from a terminal without copy/paste.
3. **Collector** — opt-in capture of sessions for a single repo.
4. **Repo-scoped opt-in automation** — analyze-on-demand inside one repo, with
   the same preview-first, consent-gated, no-background-monitoring guarantees.

Each rung is explicit and opt-in. None of them turn OathLock into a silent
monitor, an auto-uploader, or an enterprise control plane.

## Supported input formats

The upload/paste flow accepts `.json`, `.jsonl`, `.md`, `.txt`, `.log`, and
pasted raw text. The UI copy is format-agnostic ("Drop a session file or paste a
transcript") and shows the detected format, source, and expected quality before
analysis. See [markdown-raw-ingestion](./markdown-raw-ingestion.md) for the
detection/normalization pipeline and
[session-source-quality](./session-source-quality.md) for how source quality
gates rule generation.
