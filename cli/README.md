# OathLock CLI

Connect a workspace to OathLock, fetch evidence-backed workspace rules, and submit
an approved/redacted coding-agent session so OathLock can evaluate **Rule Health**.

The CLI is a thin client over the OathLock Agent Join API. It is **human-owned and
agent-operated**: it never connects without human approval and never submits a
session without an explicit `--approved` flag.

## Usage

```bash
npx oathlock init                                  # connect this workspace (human approves in browser)
npx oathlock doctor                                # check local setup + API reachability
npx oathlock rules                                 # fetch active workspace rules
npx oathlock submit-session session.md --approved  # submit an approved, redacted session
npx oathlock help
```

`submit-session` refuses to send anything unless you pass `--approved`.

## Configuration

| Env var            | Default                       | Notes                                  |
| ------------------ | ----------------------------- | -------------------------------------- |
| `OATHLOCK_API_URL` | `https://oathlock.vercel.app` | Use `http://localhost:3000` for local dev |
| `OATHLOCK_AGENT_KIND` | `claude-code`              | Override the reported agent kind        |
| `OATHLOCK_REPO_HINT`  | current directory name     | Override the repo hint sent on `init`   |

## Local files (created in your current workspace)

The CLI writes to a `.oathlock/` directory in the workspace you run it from:

| File                    | Contents                              | Commit? |
| ----------------------- | ------------------------------------- | ------- |
| `.oathlock/local.json`  | **Secret** scoped token + scopes      | **No — gitignore it** |
| `.oathlock/rules.json`  | Last fetched rules response (transient) | **No — gitignore it** |
| `.oathlock/config.json` | Non-secret workspace metadata         | Optional |

Add to your `.gitignore`:

```gitignore
.oathlock/local.json
.oathlock/rules.json
```

The full token is **never** printed after it is saved (only a masked preview), and
session contents are never printed.
