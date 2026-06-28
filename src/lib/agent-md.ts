/**
 * agent.md / skill.md content (OathLock Agent Join v0)
 * ----------------------------------------------------------------------------
 * The machine-readable onboarding document an AI coding agent reads when a human
 * says: "Read https://oathlock.vercel.app/agent.md and follow the instructions
 * to connect this repo to OathLock."
 *
 * This is instructions, not marketing copy. It is exported as a string so the
 * /agent.md route can serve it as text/markdown and tests can assert its
 * content (human-approval requirement, baseline first-run explanation, no
 * "rules exist before evidence" claims, no "upload secrets/source" guidance).
 *
 * `baseUrl` is injected so the curl examples point at the live deployment.
 */

export function buildAgentMarkdown(baseUrl: string): string {
  const base = baseUrl.replace(/\/+$/, "");
  return `# OathLock — Agent Join (machine-readable)

You are an AI coding agent connecting a repository/workspace to OathLock.

OathLock is **human-owned, agent-operated**. Follow these instructions exactly.

## Rules (do not violate)

- Do not upload secrets, credentials, API keys, or tokens.
- Do not upload full source code by default.
- Do not submit any session content without explicit human approval.
- Do not create persistent workspace rules without OathLock evidence.
- The first connected run is usually **baseline mode** (no rules yet).
- A claim URL only proves human ownership/approval. It does not create rules.
- Workspace behavior rules appear only after prior session evidence exists.

## Flow

1. Identify the repo/workspace name.
2. Detect your agent kind if possible: \`claude-code\`, \`codex\`, \`cursor\`, or \`other\`.
3. Check for existing rule targets in the repo:
   - \`CLAUDE.md\`
   - \`AGENTS.md\`
   - \`.cursor/rules\`
4. Request a claim URL from OathLock (see \`register\` below).
5. Give the claim URL to the human and ask them to open and approve it.
6. Wait for human approval — poll claim status with your \`setup_code\`.
7. Retrieve the scoped token once approval is granted (returned once).
8. Fetch active rules with the token.
9. If no rules exist, tell the human:
   "No evidence-backed rules exist yet. This run will create the first baseline."
10. Do the work the human asked for.
11. Ask the human before submitting the session.
12. Submit only an approved, redacted session as evidence.
13. Report the OathLock result back to the human.

## API (copyable curl)

These are the only endpoints you need. There is no \`npx oathlock init\` yet —
use curl.

### 1. Register (request a claim)

\`\`\`bash
curl -sS -X POST ${base}/api/agent/register \\
  -H 'content-type: application/json' \\
  -d '{
    "agent_kind": "claude-code",
    "repo_hint": "my-org/my-repo",
    "rule_targets": ["CLAUDE.md", "AGENTS.md", ".cursor/rules"],
    "capabilities": ["rules:read", "session:submit"],
    "consent_mode": "human_required"
  }'
\`\`\`

Response contains \`claim_url\`, \`claim_id\`, \`setup_code\`, and \`expires_at\`.
The \`setup_code\` is **secret** — keep it; you need it to poll status and
retrieve your token. Give only the \`claim_url\` to the human.

### 2. Poll claim status (after the human approves)

\`\`\`bash
curl -sS '${base}/api/agent/claim-status?claim_id=CLAIM_ID&setup_code=SETUP_CODE'
\`\`\`

- \`{"status":"pending"}\` — keep waiting.
- \`{"status":"approved","token":"oak_...","scopes":[...]}\` — store the token.
  The raw token is returned **once**; subsequent polls will not return it again.
- \`{"status":"rejected"}\` or \`{"status":"expired"}\` — request a new claim.

### 3. Fetch active rules

\`\`\`bash
curl -sS ${base}/api/agent/rules -H 'authorization: Bearer oak_YOUR_TOKEN'
\`\`\`

If the workspace has no evidence-backed rules yet, you get:

\`\`\`json
{ "mode": "baseline", "message": "No evidence-backed workspace rules exist yet. ...", "rules": [] }
\`\`\`

The response may also include OathLock **operating instructions** (e.g. "do not
upload secrets"). These are operating guidance, not workspace behavior rules.

### 4. Submit an approved, redacted session (after the work)

\`\`\`bash
curl -sS -X POST ${base}/api/agent/session \\
  -H 'authorization: Bearer oak_YOUR_TOKEN' \\
  -H 'content-type: application/json' \\
  -d '{
    "agent_kind": "claude-code",
    "session_format": "markdown",
    "redaction_status": "redacted",
    "human_approved_submission": true,
    "session_text": "<approved, redacted session text>",
    "rules_loaded": []
  }'
\`\`\`

\`human_approved_submission\` must be \`true\`, or the request is rejected.
The response reports source quality, parser confidence, findings, and any rules
generated from the evidence (or why none were).
`;
}

/** skill.md mirrors agent.md so skill.md-style onboarding resolves to the same contract. */
export function buildSkillMarkdown(baseUrl: string): string {
  const base = baseUrl.replace(/\/+$/, "");
  return `# OathLock — Skill onboarding

This skill mirrors OathLock's agent onboarding contract.

The full, canonical machine-readable instructions live at:

  ${base}/agent.md

Read ${base}/agent.md and follow it to connect this repo to OathLock. The flow
is human-owned and agent-operated: request a claim, have the human approve it,
store a scoped token, fetch rules (baseline on the first run), then submit an
approved, redacted session as evidence after the work.

${buildAgentMarkdown(baseUrl)}
`;
}
