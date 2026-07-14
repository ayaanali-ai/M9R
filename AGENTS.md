<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

<!-- OATHLOCK:AUTOMATIC-WORKFLOW:START v2 -->
## OathLock — automatic controlled-run workflow (managed block; do not edit by hand)

This repo is connected to OathLock. Connected agent identity: Codex.
Runs and evidence are attributed to the approved connection automatically —
never claim a different agent identity.

Apply this workflow automatically to any task that modifies or analyzes this
repo: changing code, debugging, running tests, editing configuration,
reviewing implementation behavior, or preparing a technical change. The user
does not need to say "use OathLock". Do NOT start a controlled run for
casual conversation, general programming questions, or tasks unrelated to
this repo.

### Before editing
1. Verify the connection: `npx oathlock doctor`. If it reports no token or a
   revoked/disconnected connection, stop OathLock-controlled work and report
   that a human must reconnect with `npx oathlock init`. Never reconnect on
   your own.
2. Load active repo rules: `npx oathlock rules`. If rules cannot be loaded,
   stop and report instead of proceeding uncontrolled.
3. Check `.oathlock/run.json` (never read `.oathlock/local.json`). If it
   references a run for THIS task, attach to it and keep reporting under that
   run id. Otherwise start exactly one controlled run:
   `npx oathlock run start --task "<short task title>"`.
   Never create a second run for the same task, and never attach to an
   unrelated or historical run — old runs are history, not current work.
4. Check the Agent Inbox: `npx oathlock inbox`.

### During work
- Follow the loaded rules and stay within the assigned task.
- Re-check `npx oathlock inbox` at logical checkpoints and incorporate human
  instructions where applicable.
- Report progress sparingly: `npx oathlock run status --phase "<short phase>"`.
- Do not claim a rule or instruction was followed without supporting evidence.
- Never expose secrets, tokens, environment values, local config, or private
  data in output, evidence, or run telemetry.

### Before finishing
1. Check `npx oathlock inbox` one final time.
2. Run the smallest relevant verification commands for the change.
3. Prepare and include at the end of the final response a redacted `OathLock Evidence Draft`,
   using this exact field order (matches the oathlock.evidence.v1 contract stored server-side):
   `Agent:`, `Task:`, `Controlled run:`, `Active rules loaded:`, `Inbox status:`,
   `Scope changes:`, `Changes (files):`, `Verification (command/result):`, `Failed commands:`,
   `Limitations:`, `Sensitive areas:`, and
   `Status: Awaiting human approval`. Use actual verification commands and actual pass/fail results.
   Never claim a command passed unless it was run. State limitations or `None identified`.
   Redact tokens, cookies, claim URLs, environment values, private keys,
   raw local configuration or `.oathlock` config contents.
4. After preparing the draft, set the run to waiting for human review:
   `npx oathlock run status --phase "waiting for human review"`.
5. Do not submit, approve, or record the draft until a human explicitly approves that exact draft.
   You may create a temporary submission artifact and run only after a human has approved that exact draft:
   `npx oathlock submit-session <file> --approved`; the artifact must not be committed or staged
   and the recorded evidence must materially match the approved draft.
   Never mark your own work reviewed or accepted, never record a human review decision,
   and never claim human approval.
6. Do not commit, push, deploy, publish, stage files, or run migrations
   unless the task explicitly authorizes it.

Agent prepares evidence. Human approves what OathLock records. The Run
Passport summarizes the reviewed record.
<!-- OATHLOCK:AUTOMATIC-WORKFLOW:END -->
