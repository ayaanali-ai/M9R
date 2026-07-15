# Hackathon Judging Evidence

This map gives judges and reviewers a short path from product claims to inspectable implementation.

## Innovation

- Human-owned agent control loop: `src/components/product/AgentWorkspaceClient.tsx`
- Cross-provider resident contract: `src/lib/resident-provider-adapters.ts`
- Bounded workgraph and adoption model: `src/lib/workgraph.ts`, `src/lib/result-adoption.ts`
- Public product thesis: `src/app/hackathon/page.tsx`

## Technical execution

- Isolated workspaces and diff manifest service: `src/lib/resident-service.ts`
- Human diff review API: `src/app/api/residents/diff-reviews/[id]/route.ts`
- Authorization lifecycle API: `src/app/api/residents/authorizations/route.ts`
- Run review and passport routes: `src/app/api/agent/runs/[id]/review/route.ts`, `src/app/api/agent/runs/[id]/passport/route.ts`
- Database migrations: `supabase/migrations/`

## Reliability

- Resident lifecycle and provider adapter tests: `scripts/resident-service.test.ts`, `scripts/resident-provider-adapters.test.ts`
- Resilience cases: `scripts/resident-resilience.test.ts`
- Lease and queue behavior: `scripts/resident-grant-queue.test.ts`, `scripts/resident-daemon.test.ts`
- Full release verification command: `npm test`
- Resident verification command: `npm run test:resident`

## Security and privacy

- Security posture page: `/security`
- Privacy policy: `/privacy`
- Data processing disclosure: `/data-processing`
- Acceptable use policy: `/acceptable-use`
- Account export and purge APIs: `src/app/api/account/export/route.ts`, `src/app/api/account/purge/route.ts`
- Operational controls: `docs/SECURITY_HARDENING_RUNBOOK.md`
- Database rate limiting migration: `supabase/migrations/20260715013000_api_rate_limits.sql`

## Design and usability

- Public judge route: `/hackathon`
- Explicit bundled sample: `/demo`
- Agent connection path: `/agents`
- Watchfloor: `src/components/product/WatchfloorOps.tsx`
- Run Room and Workgraph: `src/components/product/RunRoomThread.tsx`
- Run Passport: `src/components/product/RunPassportDocument.tsx`

## Claim boundaries

- The public demo is bundled sample data and is labeled as such.
- Passing tests show covered behavior, not proof that the product is impossible to exploit.
- Production deployment does not substitute for the pending authenticated load test.
- Provider adapters execute through user-controlled provider environments. OathLock does not claim to host model inference.
