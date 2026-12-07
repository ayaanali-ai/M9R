# M9R fourth browser-tab recovery snapshot

Captured read-only from the Codex browser pane on 2026-11-28. The page was not
refreshed or closed. The fourth shell tab (rightmost `M9R`, localhost:1444) was
selected for inspection. This is a DOM/accessibility snapshot, not a restorable
runtime bundle; keep that tab open until its source/state has been recovered.

## What the fourth tab showed

- Top selector: Claude Code, Codex (selected), OpenCode; accessible label says
  scroll to switch and click the centre to open.
- Left navigation: Chats, Search, Agents, New chat, Settings; chat search and a
  list with Claude Code, Codex, and OpenCode conversations.
- Conversation: `Comparing plans for the summary`; Codex selected.
- Group send controls for Claude Code, Codex, and OpenCode.
- Composer: `Message Codex…`, GPT-5.6-Luna model picker, attachment/recipient
  controls and send action.
- Agent detail panel: Activity, Approvals history, Identity, Inbox.
- Settings panel: General and Appearance; General shows Auto-close choices.
- Visible transient UI: `Agent task stopped with an error`, `Done`, and
  `Updating M9R — It'll restart on its own in a moment.`

## Fourth-tab accessibility snapshot

```text
- button "Minimize pill"
- listbox "Agents — scroll to switch, click the centre to open":
  - option "Claude Code"
  - option "Codex" [selected]
  - option "OpenCode"
  - button "Codex"
- button "Chats"
- button "Search"
- button "Agents"
- button "New chat"
- button "Settings"
- textbox "Search chats"
- listbox "Chats":
  - option "Claude Code: Comparing plans for the summary"
  - option "Codex: Available" [selected]
  - option "OpenCode: Waiting for Claude Code's answer"
- group "Active agents"
- generic "No active agent work yet."
- generic "Agent task stopped with an error."
- generic "Done"
- generic "Recent activity"
- log "Conversation":
  - status: Comparing plans for the summary
- group "Send to":
  - button "Claude Code"
  - button "Codex" [pressed]
  - button "OpenCode"
- textbox "Message your agents" [placeholder: Message Codex…]
- button "codex GPT-5.6-Luna L"
- listbox "Models"
- button "Send message" [disabled]
- complementary "Agent":
  - button "Close panel"
  - button "Edit avatar"
  - tab "Activity"
  - tab "Approvals history"
  - tab "Identity"
  - tab "Inbox"
- complementary "Settings":
  - button "General"
  - button "Appearance"
- generic "General"
- button "Close Settings"
- generic "Auto-close"
- slider "Auto-close": 10s, 15s, 30s
- paragraph "Updating M9R"
- paragraph "It'll restart on its own in a moment."
```

## First-tab comparison

The first M9R tab showed the older/simpler surface: agent selector, composer,
Activity/Approvals history/Identity detail tabs, and Settings. It did not show
the Chats/Search/Agents navigation, chat list, group recipients, or Inbox tab
that are present in the fourth-tab snapshot.

## Recovery caution

This capture preserves the visible structure and labels only. It cannot preserve
JavaScript heap state, event handlers, or code that exists only in the loaded
page. The source of truth must be recovered from the current checkout or the
still-open fourth tab before refreshing it.

## Recovery actions taken

- The fourth tab remains open at `http://localhost:1444/?notch`; it was not
  refreshed, closed, or navigated.
- A read-only page asset inventory found the loaded entry bundle
  `pill-BdKxMjsU.js`, `agent-drum-portraits.js`, and chunks
  `event-CARb4q4A.js`, `state-CHeeSfgL.js`, and `desktop-DsEFxfp7.js`, along
  with `style-CC3OO59B.css` and `agent-drum-portraits.css`.
- The browser's asset exporter cannot export JavaScript. Its CSS download
  returned the app-shell HTML (631 bytes) in place of both stylesheets, so
  those files were deliberately not kept under misleading `.css` names.
- The three loaded character images were exported and copied to
  [`pill-fourth-tab-assets`](./pill-fourth-tab-assets/). Their SHA-256 hashes
  match the same-named current `pill/src/views/agent-character-*.webp` files.
- A source-only safety snapshot was created at
  [`pill-source-20261127-231607.zip`](./pill-source-20261127-231607.zip),
  SHA-256 `53D21478C05DCD31DA519435B22D60D7C1808C6234095B04C3338B6925062093`.
  It contains the current `pill/src` and Vite app/config files; it is a
  recoverable source snapshot, not a claim that its compiled bundle is byte
  identical to the fourth tab.
- Port 1444 reports as occupied, but its owner could not be identified from
  this environment. No process was stopped. A separate source preview server
  on 1445 was started, but the in-app browser timed out connecting to it, so
  that preview is not considered verified; it has since been stopped.

## Source branch recovery

The 1444 listener was subsequently identified read-only as PID 12964, running
Vite Preview with `--outDir ../overlay/dist/pill-next`. It was left running.
That directory's current `index.html` points to `pill-Cbi-KYaV.js`, while the
preserved fourth tab has already loaded `pill-BdKxMjsU.js`. The current
`overlay/dist/pill-next` therefore is not a backup of the code held in the
fourth tab, and refreshing that tab risks replacing its in-memory UI with the
older served build.

The committed branch `codex/pill-workspace-20261125` at `3ed31da1` contains the
matching workspace UI structure (Chats/Search/Agents/New chat, chat list,
group send controls, and Activity/Approvals/Identity/Inbox agent details).
Its full `pill/` source tree has been archived to
[`pill-workspace-3ed31da1-source.zip`](./pill-workspace-3ed31da1-source.zip),
SHA-256 `CCD404A842A25BDE36FE6E3AAD55B1CD4F485B77AEECFBCA65DF75E090BA68A2`.
This is the best recoverable source for the fourth-tab progress found so far.

The checked-out `codex/recovery-build-20261110` source was also archived
separately at [`pill-source-20261127-231607.zip`](./pill-source-20261127-231607.zip).
Its 1454 preview showed an older interface, was stopped after inspection, and
should not be mistaken for the fourth-tab version. Neither the live 1444 tab
nor its process was changed.

Keep the fourth tab open. The branch archive and this DOM/asset inventory are
now a safe source fallback. Do not restart 1444 until the recovered branch is
reviewed and a separate, verified preview is ready.
