# OathLock Claude Code Desktop Smoke Test

This note records a docs-only smoke test for running Claude Code Desktop under OathLock control.

## Controlled Run

Task: Add a short docs note showing how Claude Code Desktop runs under OathLock control.

Active repo rules were loaded with:

```powershell
npx --yes oathlock@latest rules
```

The controlled run used the standard OathLock sequence:

```powershell
npx --yes oathlock@latest doctor
npx --yes oathlock@latest rules
npx --yes oathlock@latest run start --task "Add a short docs note showing how Claude Code Desktop runs under OathLock control."
```

## Change

Changed file:

- `docs/proof/oathlock-claude-desktop-smoke-test.md`

Sensitive areas touched:

- None.

Rule conflicts or uncertainty:

- None.

## Verification

```powershell
npm run lint
npm test
npm run build
```

Results:

- `npm run lint`: passed with 0 errors and 3 existing warnings.
- `npm test`: passed, 577/577.
- `npm run build`: passed with existing warnings only.
- Failed commands: none.

## Review

Human approval: supplied.

Human review note: Evidence prepared for OathLock review. This is a review aid, not proof of correctness.
