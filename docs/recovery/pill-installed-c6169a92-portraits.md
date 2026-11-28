# Installed pill portrait update

The editable preview at `http://127.0.0.1:1458/?notch` uses
`docs/recovery/pill-installed-c6169a92/pill`. The installed M9R build
metadata identifies the source as clean commit
`c6169a92f2166aee391104ee8c267535fc403c9d` (Nov 25, 2026).

Claude Code, Codex and OpenCode use the recovered orange, blue and green
portraits in the top selector, Chats/Search list and agent details. The
details panel retains Activity, Approvals history and Identity. The
installed baseline supplies the chat layout, composer and provider names.

## Saved files

| File | SHA-256 |
| --- | --- |
| [Original source](./pill-installed-c6169a92-baseline.zip) | `7E712355764619F4AAECB846238450CD452941A1FEFCF80710E20C75471C9E53` |
| [Updated source](./pill-installed-c6169a92-portraits.zip) | `FBC35D399FBA720679C47F4CC24B8F8033BAEA8B252F07D1A24F5E538316AB97` |
| [Patch, including image assets](./pill-installed-c6169a92-portraits.patch) | `FA22FADF2595D7A488806158CE0C8E07A59DFF090100811A7E4DE4EBB32F20AB` |

The updated ZIP contains the complete preview source without dependencies.
The patch reapplied to a fresh extraction of the original source on
Windows with Git's `core.autocrlf=true`. Its three image assets match the
[recovered fourth-tab portraits](./pill-fourth-tab-assets/) byte for byte.

To bring up a restored copy of the preview, extract the updated source and
run these commands from its `pill` directory:

```powershell
npm ci
npm run dev -- --host 127.0.0.1 --port 1458 --strictPort
```
