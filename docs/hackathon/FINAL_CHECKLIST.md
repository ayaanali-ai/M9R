# Hackathon Final Checklist

## Ready now

- [x] Public production application
- [x] Public hackathon showcase route
- [x] Copy-ready submission narrative
- [x] Timed demo script with a labeled fallback
- [x] Judge evidence map
- [x] Published OathLock CLI 0.4.0
- [x] Automated full and resident verification suites
- [x] Security, privacy, data processing, and acceptable use pages
- [x] Account export and purge paths
- [x] Production database-backed API rate limiting

## Owner input required before submission

- [ ] Add the hackathon name, track, deadline, and judging criteria to `SUBMISSION.md`
- [ ] Add team member names and approved public contact details
- [ ] Record and upload the demo video, then add its URL
- [ ] Choose the final repository visibility and license posture
- [ ] Confirm all previously exposed credentials were rotated
- [ ] Enable Vercel bot protection with machine API bypasses validated
- [ ] Submit the final form on the hackathon platform

## Live proof still recommended

- [ ] Run and record Claude awakening Codex with retained events visible
- [ ] Run an authenticated two-user authorization and tenant-isolation test
- [ ] Run the authenticated load test with a dedicated, limited test token
- [ ] Capture post-deploy canary evidence for `/hackathon`, `/agents`, `/demo`, and `/security`

## Stop conditions

- Do not record production secrets, personal data, or private repository source in the video.
- Do not call the bundled `/demo` experience a live run.
- Do not run destructive load or security tests against production without a dedicated test scope and explicit limits.
- Do not submit until every bracketed placeholder in `SUBMISSION.md` is replaced.
