# Overlay hang diagnostics

When the overlay's UI, renderer, or frame pulse stays stale, the broker captures a bounded Windows minidump before attempting recovery. The capture is tied to the exact installed overlay image hash and process generation; a different process is never dumped or terminated.

## Where to find the evidence

Files are written locally under `%USERPROFILE%\.m9r\overlay-dumps`:

- `overlay-<timestamp>-<runtime-build-id>-<pid>-<generation>.dmp` — at most 16 MiB; contains thread/context/stack information, loaded and recently unloaded module data, and memory-region metadata. Private process memory is filtered out.
- Matching `.incident.json` — build and image hashes, PID/generation, stale-pulse reason, heartbeat and readiness state, optional suspend-gap details, dump SHA-256, verified symbol path/hash, and a bounded list of operational timing/health events.
- The matching `m9r_overlay.pdb` and its receipt live under `%USERPROFILE%\.m9r\overlay-diagnostics\symbols\<runtime-build-id>` for local candidate installs.

The sidecar deliberately omits user prompts, task text, screen images, window titles, and tool output. The minidump contains process thread stacks and module metadata; it does not include private process memory.

## Resolve the stack in WinDbg

Open the `.dmp` in WinDbg, then use the exact PDB path recorded in the sidecar:

```text
.sympath C:\Users\<user>\.m9r\overlay-diagnostics\symbols\<runtime-build-id>
.reload /f
!analyze -v
~* k
```

The PDB must match the `runtimeBuildId` and `pillSha256` in the sidecar. If a dump was created before matching symbols were installed, keep the dump and sidecar; do not substitute a PDB from another build.

## Current limits

This is a diagnostic snapshot, not a live debugger. A dump may fail if Windows denies process access or the bounded capture times out. In that case, `[overlay-hang]` records the failure reason in `%USERPROFILE%\.m9r\broker-stderr.log`. Windows `AppHangB1` events remain available in Event Viewer under **Windows Logs → Application** and should be correlated by timestamp and PID.
