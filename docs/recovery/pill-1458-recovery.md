# Pill preview recovery — 2026-11-28

## Live build provenance

- Installed application: `C:\Users\kaina\.m9r\bin\m9r-overlay.exe`
- Installed executable timestamp: 2026-11-25 17:56:02 local
- Build receipt: `C:\Users\kaina\.m9r\bin\m9r-build-info.json`
- Receipt build ID: `f4e4e926854998fc0938a2b967c08c054f57c6c6b949d7bfd6d99ec42de8f3f7`
- Source commit: `c6169a92f2166aee391104ee8c267535fc403c9d`
- Source marked clean in receipt: `true`

## Recovery copy

- Exact source archive: `docs/recovery/pill-installed-c6169a92-baseline.zip`
- SHA256: `7E712355764619F4AAECB846238450CD452941A1FEFCF80710E20C75471C9E53`
- Working preview source: `docs/recovery/pill-installed-c6169a92/pill`
- Local preview: `http://127.0.0.1:1458/?notch`
- Matching comparison preview: `http://127.0.0.1:1431/?notch`

The working preview is isolated from the installed executable, the main `pill/` source tree, and the separate 1444 reference. Apply design changes here first. Preserve this archive if changes are revised; record the patch separately so approved work can be reapplied without reconstructing it.

## Current preview state — 2026-11-28

Port 1431 was started from the same recovery directory as 1458. Both previews
serve `docs/recovery/pill-installed-c6169a92/pill`; no source files were copied
over or edited to make them match. Their expanded island dimensions were
visually aligned and verified at 880 × 465 CSS pixels. Keep the baseline ZIP,
portrait ZIP, portrait patch, and the separate 2026-11-27 pill source snapshot
as recovery points. Do not reset the dirty main checkout: it contains newer
pill, native dictation, and computer-use work that is separate from these
localhost previews.
