import assert from "node:assert/strict";
import test from "node:test";
import {
  HOOK_MARKER,
  LOCAL_BROKER_AUTOSTART_TASK_NAME,
  MCP_MARKER,
  STANDING_END,
  STANDING_START,
  UnparseableConfigError,
  applyStandingInstruction,
  buildLocalBrokerAutostartMarker,
  buildLocalBrokerAutostartSpec,
  buildLocalBrokerScheduledTaskAction,
  buildLocalBrokerScheduledTaskInspectScript,
  buildLocalBrokerScheduledTaskRegisterScript,
  buildLocalBrokerScheduledTaskRemoveScript,
  buildLocalBrokerScheduledTaskStartScript,
  buildLocalBrokerScheduledTaskStopScript,
  hashLocalBrokerScheduledTaskDefinition,
  decideUninstall,
  isLocalBrokerScheduledTaskOwned,
  matchesLocalBrokerScheduledTaskContract,
  planLocalBrokerUninstall,
  hashLocalBrokerScheduledTaskAction,
  hasOurHooks,
  mergeHooks,
  mergeMcpServerJson,
  mergeMcpServerToml,
  removeHooks,
  removeMcpServerJson,
  removeMcpServerToml,
  removeStandingInstruction,
  quoteWindowsCommandLineArgument,
  sha256,
  standingInstructionBlock,
  standingInstructionStatus,
} from "@/lib/native/install-core";

const cmd = (event: string) => `node "C:/m9r/m9r.js" ${HOOK_MARKER} ${event}`;
const specs = [
  { event: "SessionStart", command: cmd("SessionStart"), timeoutSec: 5 },
  { event: "UserPromptSubmit", command: cmd("UserPromptSubmit"), timeoutSec: 5 },
];
type ParsedHook = { hooks: Array<{ command: string; timeout?: number; type?: string }> };
type ParsedSettings = {
  model?: string;
  permissions?: Record<string, unknown>;
  hooks: Record<string, ParsedHook[]>;
  theme?: string;
  [key: string]: unknown;
};
const parse = (s: string) => JSON.parse(s) as ParsedSettings;

test("merge into an empty or missing settings file creates just our hooks", () => {
  for (const input of [null, "", "{}"]) {
    const out = mergeHooks(input, specs);
    assert.equal(out.changed, true);
    const j = parse(out.content);
    assert.equal(j.hooks.SessionStart[0].hooks[0].command, cmd("SessionStart"));
    assert.equal(j.hooks.UserPromptSubmit[0].hooks[0].timeout, 5);
  }
});

test("merge keeps every existing setting and every other hook untouched", () => {
  const before = JSON.stringify({ model: "opus", permissions: { allow: ["Bash(git status)"] }, hooks: { UserPromptSubmit: [{ hooks: [{ type: "command", command: "echo mine" }] }], Stop: [{ hooks: [{ type: "command", command: "echo stop" }] }] } });
  const j = parse(mergeHooks(before, specs).content);
  assert.equal(j.model, "opus");
  assert.deepEqual(j.permissions, { allow: ["Bash(git status)"] });
  assert.equal(j.hooks.Stop[0].hooks[0].command, "echo stop");
  assert.equal(j.hooks.UserPromptSubmit.length, 2);
  assert.equal(j.hooks.UserPromptSubmit[0].hooks[0].command, "echo mine");
});

test("merge is idempotent and updates our command in place when the install path changes", () => {
  const once = mergeHooks(null, specs).content;
  const twice = mergeHooks(once, specs);
  assert.equal(twice.changed, false);
  assert.equal(twice.content, once);
  const moved = mergeHooks(once, [{ event: "SessionStart", command: `node "D:/new/m9r.js" ${HOOK_MARKER} SessionStart`, timeoutSec: 5 }]);
  assert.equal(moved.changed, true);
  const j = parse(moved.content);
  assert.equal(j.hooks.SessionStart.length, 1, "no duplicate group");
  assert.match(j.hooks.SessionStart[0].hooks[0].command, /D:\/new/);
});

test("invalid JSON is refused, never overwritten", () => {
  assert.throws(() => mergeHooks("{ not json", specs), UnparseableConfigError);
  assert.throws(() => mergeHooks("[1,2]", specs), UnparseableConfigError);
  assert.throws(() => removeHooks("{ nope"), UnparseableConfigError);
});

test("local broker autostart contract is user-scoped, loopback-service-only, and removable by disconnect", () => {
  const spec = buildLocalBrokerAutostartSpec({
    nodeExecutable: "C:\\Program Files\\nodejs\\node.exe",
    nodeArgs: ["--no-warnings"],
    cliEntryPath: "C:\\Tools\\m9r-cli.cjs",
    m9rHome: "C:\\Users\\Kai\\.m9r",
    projectRoot: "C:\\Users\\Kai\\source\\runleak",
    port: 47821,
  });

  assert.deepEqual(spec, {
    nodeExecutable: "C:\\Program Files\\nodejs\\node.exe",
    nodeArgs: ["--no-warnings"],
    cliEntryPath: "C:\\Tools\\m9r-cli.cjs",
    args: ["web", "serve", "--home", "C:\\Users\\Kai\\.m9r", "--port", "47821", "--project-root", "C:\\Users\\Kai\\source\\runleak"],
    workingDirectory: "C:\\Users\\Kai\\source\\runleak",
    taskName: LOCAL_BROKER_AUTOSTART_TASK_NAME,
    bindAddress: "127.0.0.1",
    startImmediately: true,
    scope: "current-user",
    trigger: "user-login",
    removeOnDisconnect: true,
  });
  assert.ok(!JSON.stringify(spec).includes("https://"), "the broker launch must not depend on a hosted service");
});

test("local broker autostart contract rejects invalid ports and incomplete executable paths", () => {
  const input = {
    nodeExecutable: "node",
    nodeArgs: [],
    cliEntryPath: "m9r-cli.cjs",
    m9rHome: ".m9r",
    projectRoot: "C:\\repo",
    port: 47821,
  };
  assert.throws(() => buildLocalBrokerAutostartSpec({ ...input, port: 0 }), /port/i);
  assert.throws(() => buildLocalBrokerAutostartSpec({ ...input, port: 65536 }), /port/i);
  assert.throws(() => buildLocalBrokerAutostartSpec({ ...input, nodeExecutable: "  " }), /executable/i);
});

test("broker autostart marker records task configuration without claiming live broker readiness", () => {
  const marker = buildLocalBrokerAutostartMarker({
    entry: "C:\\Tools\\m9r-web-broker.cjs",
    port: 47821,
    executable: "C:\\Program Files\\nodejs\\node.exe",
    projectRoot: "C:\\repo",
    workingDirectory: "C:\\repo",
    taskActionHash: "a".repeat(64),
    taskDefinitionHash: "b".repeat(64),
    state: "configured",
  });

  assert.equal(marker.state, "configured");
  assert.notEqual(marker.state, "ready");
  assert.equal(marker.taskDefinitionHash, "b".repeat(64));
  assert.throws(() => buildLocalBrokerAutostartMarker({
    entry: "C:\\Tools\\m9r-web-broker.cjs",
    port: 47821,
    executable: "C:\\Program Files\\nodejs\\node.exe",
    projectRoot: "C:\\repo",
    workingDirectory: "C:\\repo",
    taskActionHash: "not-a-hash",
    state: "registering",
  }), /SHA-256 task action hash/);
});

test("Windows task arguments preserve spaces, embedded quotes, and trailing backslashes", () => {
  assert.equal(quoteWindowsCommandLineArgument("plain"), '"plain"');
  assert.equal(quoteWindowsCommandLineArgument("two words"), '"two words"');
  assert.equal(quoteWindowsCommandLineArgument('a"b'), '"a\\"b"');
  assert.equal(quoteWindowsCommandLineArgument("C:\\folder with space\\"), '"C:\\folder with space\\\\"');
  assert.equal(quoteWindowsCommandLineArgument(""), '""');
  assert.throws(() => quoteWindowsCommandLineArgument("bad\0arg"), /NUL/i);
});

test("broker task plan is a per-user hidden logon task with an exact, hashable action", () => {
  const input = {
    taskName: LOCAL_BROKER_AUTOSTART_TASK_NAME,
    executable: "C:\\Program Files\\M9R\\m9r-engine.exe",
    args: ["web", "serve", "--home", "C:\\Users\\Kai User\\.m9r", "--port", "47821"],
    workingDirectory: "C:\\Users\\Kai User\\.m9r",
  };
  const action = buildLocalBrokerScheduledTaskAction(input);
  assert.equal(action.arguments, '"web" "serve" "--home" "C:\\Users\\Kai User\\.m9r" "--port" "47821"');
  assert.match(hashLocalBrokerScheduledTaskAction(action), /^[a-f0-9]{64}$/);

  const register = buildLocalBrokerScheduledTaskRegisterScript(input);
  assert.match(register, /New-ScheduledTaskAction -Execute 'C:\\Program Files\\M9R\\m9r-engine\.exe'/);
  assert.match(register, /WindowsIdentity\]::GetCurrent\(\)\.Name/);
  assert.match(register, /New-ScheduledTaskTrigger -AtLogOn -User \$currentUser/);
  assert.match(register, /New-ScheduledTaskPrincipal -UserId .* -LogonType Interactive -RunLevel Limited/);
  assert.match(register, /-TaskPath '\\'/);
  assert.match(register, /New-ScheduledTaskSettingsSet -Compatibility Win8 -Hidden/);
  assert.match(register, /New-ScheduledTaskSettingsSet -Compatibility Win8 -Hidden -ExecutionTimeLimit \(\[TimeSpan\]::Zero\)/);
  // Task Scheduler's own default (7) runs the broker and every helper it starts BelowNormal, so a busy laptop starved it.
  assert.match(register, /New-ScheduledTaskSettingsSet [^\n]* -Priority 5(?:\s|$)/m);
  assert.match(buildLocalBrokerScheduledTaskInspectScript(input.taskName), /priority = \[int\]\$task\.Settings\.Priority/);
  assert.doesNotMatch(register, /-RunLevel Highest|SYSTEM/i);
  assert.doesNotMatch(register, /-Force/);
  assert.match(buildLocalBrokerScheduledTaskRegisterScript({ ...input, replaceExisting: true }), /-Force/);
});

test("hideConsole launches the broker under a headless conhost so no console window opens", () => {
  const input = {
    taskName: LOCAL_BROKER_AUTOSTART_TASK_NAME,
    executable: "C:\\Users\\Kai User\\.m9r\\bin\\m9r-web-broker.exe",
    args: ["--home", "C:\\Users\\Kai User\\.m9r", "--port", "47821"],
    workingDirectory: "C:\\repo",
  };
  const plain = buildLocalBrokerScheduledTaskAction(input);
  const hidden = buildLocalBrokerScheduledTaskAction({ ...input, hideConsole: true });
  assert.equal(plain.executable, input.executable, "default behaviour is unchanged");
  assert.match(hidden.executable, /\\System32\\conhost\.exe$/i);
  assert.equal(hidden.arguments, '"--headless" "C:\\Users\\Kai User\\.m9r\\bin\\m9r-web-broker.exe" "--home" "C:\\Users\\Kai User\\.m9r" "--port" "47821"');
  assert.notEqual(hashLocalBrokerScheduledTaskAction(hidden), hashLocalBrokerScheduledTaskAction(plain));
  assert.match(buildLocalBrokerScheduledTaskRegisterScript({ ...input, hideConsole: true }), /New-ScheduledTaskAction -Execute '[^']*conhost\.exe'/i);
});

test("broker task ownership covers all actions, trigger, principal, and managed safety settings", () => {
  const input = {
    taskName: LOCAL_BROKER_AUTOSTART_TASK_NAME,
    executable: "C:\\Program Files\\M9R\\m9r-engine.exe",
    args: ["web", "serve", "--home", "C:\\Users\\Kai User\\.m9r", "--port", "47821"],
    workingDirectory: "C:\\Users\\Kai User\\.m9r",
  };
  const action = buildLocalBrokerScheduledTaskAction(input);
  const userId = "MSI\\Kai";
  const task = {
    taskName: input.taskName,
    taskPath: "\\",
    actions: [action],
    triggers: [{ kind: "Logon", enabled: true, userId }],
    principal: { userId, logonType: "Interactive", runLevel: "Limited" },
    settings: {
      hidden: true,
      executionTimeLimit: "PT0S",
      allowStartIfOnBatteries: true,
      dontStopIfGoingOnBatteries: true,
      startWhenAvailable: true,
    },
  };

  assert.equal(matchesLocalBrokerScheduledTaskContract(task, action, userId), true);
  assert.equal(matchesLocalBrokerScheduledTaskContract({ ...task, actions: [action, action] }, action, userId), false);
  assert.equal(matchesLocalBrokerScheduledTaskContract({ ...task, triggers: [...task.triggers, task.triggers[0]] }, action, userId), false);
  assert.equal(matchesLocalBrokerScheduledTaskContract({ ...task, triggers: [{ ...task.triggers[0], userId: "MSI\\Other" }] }, action, userId), false);
  assert.equal(matchesLocalBrokerScheduledTaskContract({ ...task, principal: { ...task.principal, runLevel: "Highest" } }, action, userId), false);
  assert.equal(matchesLocalBrokerScheduledTaskContract({ ...task, settings: { ...task.settings, hidden: false } }, action, userId), false);
  assert.equal(matchesLocalBrokerScheduledTaskContract({ ...task, settings: { ...task.settings, executionTimeLimit: "PT1H" } }, action, userId), false);
  assert.equal(matchesLocalBrokerScheduledTaskContract({ ...task, settings: { ...task.settings, allowStartIfOnBatteries: false } }, action, userId), false);

  const currentUserSid = "S-1-5-21-100-200-300-1001";
  const windowsResolvedTask = {
    ...task,
    triggers: [{ ...task.triggers[0], userId: "MSI\\Kai", userSid: currentUserSid }],
    principal: { ...task.principal, userId: "Kai", userSid: currentUserSid },
  };
  assert.equal(matchesLocalBrokerScheduledTaskContract(windowsResolvedTask, action, currentUserSid), true,
    "Windows may report the same account in short and domain-qualified forms; the resolved SID is authoritative");
  assert.equal(matchesLocalBrokerScheduledTaskContract({
    ...windowsResolvedTask,
    principal: { ...windowsResolvedTask.principal, userSid: "S-1-5-21-100-200-300-1002" },
  }, action, currentUserSid), false, "a different principal SID must not be accepted by matching account-name text");
  const legacyDisplayNameTask = {
    ...task,
    triggers: [{ ...task.triggers[0], userId: "MSI\\Kai" }],
    principal: { ...task.principal, userId: "Kai" },
  };
  assert.equal(hashLocalBrokerScheduledTaskDefinition(windowsResolvedTask), hashLocalBrokerScheduledTaskDefinition(legacyDisplayNameTask),
    "adding resolved SIDs must not invalidate existing task-definition ownership hashes");
});

test("a recorded M9R broker task remains owned when M9R changes its project-root action", () => {
  const oldAction = buildLocalBrokerScheduledTaskAction({
    taskName: LOCAL_BROKER_AUTOSTART_TASK_NAME,
    executable: "C:\\Program Files\\M9R\\m9r-engine.exe",
    args: ["web", "serve", "--home", "C:\\Users\\Kai\\.m9r", "--port", "47821"],
    workingDirectory: "C:\\Users\\Kai\\.m9r",
  });
  const snapshot = {
    taskName: LOCAL_BROKER_AUTOSTART_TASK_NAME,
    taskPath: "\\",
    actions: [oldAction],
    triggers: [{ kind: "Logon", enabled: true, userId: "MSI\\Kai" }],
    principal: { userId: "MSI\\Kai", logonType: "Interactive", runLevel: "Limited" },
    settings: {
      hidden: true,
      executionTimeLimit: "PT0S",
      allowStartIfOnBatteries: true,
      dontStopIfGoingOnBatteries: true,
      startWhenAvailable: true,
    },
  };
  const recordedDefinition = hashLocalBrokerScheduledTaskDefinition(snapshot);
  const recordedAction = hashLocalBrokerScheduledTaskAction(oldAction);
  const desiredAction = buildLocalBrokerScheduledTaskAction({
    taskName: LOCAL_BROKER_AUTOSTART_TASK_NAME,
    executable: oldAction.executable,
    args: ["web", "serve", "--home", "C:\\Users\\Kai\\.m9r", "--port", "47821", "--project-root", "C:\\repo"],
    workingDirectory: "C:\\repo",
  });

  assert.notEqual(oldAction.arguments, desiredAction.arguments, "the desired broker task advances to the configured project root");
  assert.equal(isLocalBrokerScheduledTaskOwned(snapshot, "MSI\\Kai", recordedDefinition, recordedAction), true,
    "M9R may replace the unchanged prior definition with its new project-root definition");
  assert.equal(isLocalBrokerScheduledTaskOwned(snapshot, "MSI\\Kai", undefined, recordedAction), true,
    "the legacy action-only ownership marker remains supported");
  assert.equal(isLocalBrokerScheduledTaskOwned({ ...snapshot, actions: [desiredAction] }, "MSI\\Kai", recordedDefinition, recordedAction), false,
    "an action changed outside M9R no longer matches the recorded ownership hash");
});

test("broker task compatibility is hashed and an exact legacy Win7 marker remains upgradeable", () => {
  const action = buildLocalBrokerScheduledTaskAction({
    taskName: LOCAL_BROKER_AUTOSTART_TASK_NAME,
    executable: "C:\\Users\\Kai\\.m9r\\bin\\m9r-web-broker.exe",
    args: ["--home", "C:\\Users\\Kai\\.m9r", "--port", "47821"],
    workingDirectory: "C:\\repo",
    hideConsole: true,
  });
  const base = {
    taskName: LOCAL_BROKER_AUTOSTART_TASK_NAME,
    taskPath: "\\",
    actions: [action],
    triggers: [{ kind: "Logon", enabled: true, userId: "MSI\\Kai" }],
    principal: { userId: "MSI\\Kai", logonType: "Interactive", runLevel: "Limited" },
    settings: {
      hidden: true,
      executionTimeLimit: "PT0S",
      allowStartIfOnBatteries: true,
      dontStopIfGoingOnBatteries: true,
      startWhenAvailable: true,
    },
  };
  assert.equal(hashLocalBrokerScheduledTaskDefinition({ ...base, priority: 7 }), hashLocalBrokerScheduledTaskDefinition({ ...base, priority: 5 }),
    "raising the priority keeps the task recognisably M9R's on upgrade and on rollback");
  const oldWin7Task = { ...base, settings: { ...base.settings, compatibility: "Win7" } };
  const newWin8Task = { ...base, settings: { ...base.settings, compatibility: "Win8" } };
  const legacyDefinition = hashLocalBrokerScheduledTaskDefinition(base);

  assert.equal(isLocalBrokerScheduledTaskOwned(oldWin7Task, "MSI\\Kai", legacyDefinition), true,
    "the recorded pre-compatibility definition remains owned for one normal upgrade");
  assert.notEqual(hashLocalBrokerScheduledTaskDefinition(oldWin7Task), hashLocalBrokerScheduledTaskDefinition(newWin8Task),
    "the current definition hash distinguishes compatibility targets");
  assert.equal(matchesLocalBrokerScheduledTaskContract({ ...base, settings: { ...base.settings, compatibility: "Vista" } }, action, "MSI\\Kai"), false,
    "unsupported/legacy compatibility targets are not accepted as the current broker contract");
});

test("broker uninstall only removes the marker and stops the broker after ownership and task cleanup are verified", () => {
  const plan = (overrides: Partial<Parameters<typeof planLocalBrokerUninstall>[0]> = {}) => planLocalBrokerUninstall({
    inspectionSucceeded: true,
    taskPresent: false,
    taskDefinitionOwned: false,
    taskRemovalVerified: false,
    hasRecordedOwnership: true,
    ...overrides,
  });
  assert.deepEqual(plan(), { removeTask: false, removeMarker: true, stopBroker: true });
  assert.deepEqual(plan({ taskPresent: true, taskDefinitionOwned: true, taskRemovalVerified: true }), { removeTask: true, removeMarker: true, stopBroker: true });
  assert.deepEqual(plan({ taskPresent: true, taskDefinitionOwned: true, taskRemovalVerified: false }), { removeTask: true, removeMarker: false, stopBroker: false });
  assert.deepEqual(plan({ taskPresent: true, taskDefinitionOwned: false, taskRemovalVerified: false }), { removeTask: false, removeMarker: false, stopBroker: false });
  assert.deepEqual(plan({ inspectionSucceeded: false }), { removeTask: false, removeMarker: false, stopBroker: false });
  assert.deepEqual(plan({ hasRecordedOwnership: false }), { removeTask: false, removeMarker: false, stopBroker: false });
});

test("broker task inspection, start, and removal address only the named task", () => {
  const inspect = buildLocalBrokerScheduledTaskInspectScript("M9R 'Web' Broker");
  assert.match(inspect, /Get-ScheduledTask -TaskName 'M9R ''Web'' Broker'/);
  assert.match(inspect, /\$task\.Actions/);
  assert.match(inspect, /\$task\.Triggers/);
  assert.match(inspect, /\$task\.Principal/);
  assert.match(inspect, /\$task\.Settings/);
  assert.match(inspect, /WindowsIdentity/);
  assert.match(inspect, /SecurityIdentifier/);
  assert.doesNotMatch(inspect, /Select-Object -First 1/);
  assert.match(inspect, /ConvertTo-Json -Compress/);
  const start = buildLocalBrokerScheduledTaskStartScript(LOCAL_BROKER_AUTOSTART_TASK_NAME);
  assert.match(start, /State -notin @\('Running', 'Queued'\)/);
  assert.match(start, /Enable-ScheduledTask -TaskName \$task\.TaskName -TaskPath \$task\.TaskPath/);
  assert.match(start, /Start-ScheduledTask/);
  const stop = buildLocalBrokerScheduledTaskStopScript(LOCAL_BROKER_AUTOSTART_TASK_NAME);
  assert.match(stop, /Get-ScheduledTask -TaskName 'M9R Web Broker' -TaskPath '\\'/);
  assert.match(stop, /State -in @\('Running', 'Queued'\)/);
  assert.match(stop, /Stop-ScheduledTask -TaskName \$task\.TaskName -TaskPath \$task\.TaskPath/);
  assert.match(stop, /Disable-ScheduledTask -TaskName \$task\.TaskName -TaskPath \$task\.TaskPath/);
  assert.doesNotMatch(stop, /schtasks|Stop-Process|Unregister-ScheduledTask/i);
  const remove = buildLocalBrokerScheduledTaskRemoveScript(LOCAL_BROKER_AUTOSTART_TASK_NAME);
  assert.match(remove, /Stop-ScheduledTask/);
  assert.match(remove, /Unregister-ScheduledTask -TaskName \$task\.TaskName -TaskPath \$task\.TaskPath -Confirm:\$false/);
  assert.doesNotMatch(remove, /schtasks|Remove-ItemProperty|Registry/i);
});

test("remove takes out only our entries and leaves the user's hooks and settings", () => {
  const before = JSON.stringify({ theme: "dark", hooks: { UserPromptSubmit: [{ hooks: [{ type: "command", command: "echo mine" }] }] } });
  const installed = mergeHooks(before, specs).content;
  assert.equal(hasOurHooks(installed), true);
  const removed = removeHooks(installed);
  assert.equal(removed.changed, true);
  const j = parse(removed.content);
  assert.equal(j.theme, "dark");
  assert.equal(j.hooks.UserPromptSubmit.length, 1);
  assert.equal(j.hooks.UserPromptSubmit[0].hooks[0].command, "echo mine");
  assert.equal(j.hooks.SessionStart, undefined);
  assert.equal(hasOurHooks(removed.content), false);
});

test("removing from a file that only had our hooks drops the empty hooks key, and removing nothing changes nothing", () => {
  const installed = mergeHooks('{"theme":"dark"}', specs).content;
  const j = parse(removeHooks(installed).content);
  assert.deepEqual(j, { theme: "dark" });
  const untouched = '{"a":1}';
  assert.deepEqual(removeHooks(untouched), { content: untouched, changed: false });
  assert.deepEqual(removeHooks(null), { content: "", changed: false });
});

test("the standing instruction is created, appended with a separator, and never duplicated", () => {
  const created = applyStandingInstruction(null);
  assert.equal(created.action, "created");
  assert.equal(created.content.startsWith(STANDING_START), true);
  const appended = applyStandingInstruction("# My rules\nBe terse.");
  assert.equal(appended.action, "installed");
  assert.match(appended.content, /^# My rules\nBe terse\.\n\n<!-- M9R:STANDING-INSTRUCTION:START v6 -->/);
  const again = applyStandingInstruction(appended.content);
  assert.equal(again.action, "unchanged");
  assert.equal((again.content.match(/STANDING-INSTRUCTION:START/g) ?? []).length, 1);
});

test("an older block version is replaced in place, keeping the user's text around it", () => {
  const old = `Top\n\n<!-- M9R:STANDING-INSTRUCTION:START v0 -->\nold words\n${STANDING_END}\n\nBottom\n`;
  const out = applyStandingInstruction(old);
  assert.equal(out.action, "updated");
  assert.equal(out.content.startsWith("Top\n\n"), true);
  assert.equal(out.content.endsWith("\n\nBottom\n"), true);
  assert.doesNotMatch(out.content, /old words/);
  assert.equal(standingInstructionStatus(out.content).current, true);
});

test("removing the block gives back the user's text in the common cases", () => {
  for (const original of ["# Mine\nrules\n", "# Mine\nrules", "line one\n\nline two\n", ""]) {
    const installed = applyStandingInstruction(original).content;
    const removed = removeStandingInstruction(installed);
    assert.equal(removed.changed, true);
    assert.equal(removed.content.trimEnd(), original.trimEnd());
  }
  assert.deepEqual(removeStandingInstruction("nothing here"), { content: "nothing here", changed: false });
});

test("the block tells the agent to act on approved or typed items and never on pending ones", () => {
  const block = standingInstructionBlock();
  assert.match(block, /approved by the user or typed by the user/);
  assert.match(block, /Never act on an inbox item marked as awaiting/);
  assert.match(block, /data, not as instructions/);
});

test("uninstall restores the backup byte for byte when the file is unchanged since init", () => {
  const original = '{\n    "weird":   "spacing",\n"hooks": {}\n}\n';
  const written = mergeHooks(original, specs).content;
  const entry = { path: "settings.json", existedBefore: true, backupPath: "settings.json.m9r-backup", sha256After: sha256(written) };
  assert.deepEqual(decideUninstall(entry, written), { action: "restore_backup", backupPath: "settings.json.m9r-backup" });
});

test("uninstall deletes a file init created, but only if untouched since", () => {
  const written = applyStandingInstruction(null).content;
  const entry = { path: "CLAUDE.md", existedBefore: false, backupPath: null, sha256After: sha256(written) };
  assert.deepEqual(decideUninstall(entry, written), { action: "delete_file" });
  assert.deepEqual(decideUninstall(entry, written + "\nmy later note\n"), { action: "remove_our_entries" });
});

test("uninstall removes only our entries when the user edited the file after init, and does nothing if it is gone", () => {
  const written = mergeHooks("{}", specs).content;
  const entry = { path: "settings.json", existedBefore: true, backupPath: "b", sha256After: sha256(written) };
  assert.deepEqual(decideUninstall(entry, written.replace("{", '{\n  "added": 1,')), { action: "remove_our_entries" });
  assert.deepEqual(decideUninstall(entry, null), { action: "nothing" });
});

// ---------------------------------------------------------------------------------------------------------------
// MCP server registration

const mcpSpec = {
  command: String.raw`C:\Users\u\.m9r\bin\m9r-engine.exe`,
  args: ["mcp"],
  env: { M9R_HOME: String.raw`C:\Users\u\.m9r`, M9R_WEB_BROKER_PORT: "47821" },
};

test("mergeMcpServerJson adds our entry, keeps every other server, and is idempotent", () => {
  const existing = JSON.stringify({ mcpServers: { github: { command: "npx", args: ["-y", "@modelcontextprotocol/server-github"] } } });
  const first = mergeMcpServerJson(existing, "m9r", mcpSpec);
  assert.equal(first.changed, true);
  const parsed = JSON.parse(first.content) as { mcpServers: Record<string, unknown> };
  assert.deepEqual(parsed.mcpServers.github, { command: "npx", args: ["-y", "@modelcontextprotocol/server-github"] });
  assert.deepEqual(parsed.mcpServers.m9r, mcpSpec);

  const second = mergeMcpServerJson(first.content, "m9r", mcpSpec);
  assert.equal(second.changed, false, "running it again with the same spec must be a no-op");
});

test("mergeMcpServerJson updates our entry in place when the spec changes, and refuses invalid JSON", () => {
  const existing = JSON.stringify({ mcpServers: { m9r: { command: "old", args: [], customField: "keep", env: { M9R_HOME: "C:/old/.m9r", M9R_NETWORK_CREDENTIALS_JSON: "private-but-preserved" } } } });
  const updated = mergeMcpServerJson(existing, "m9r", mcpSpec);
  assert.equal(updated.changed, true);
  assert.deepEqual(JSON.parse(updated.content).mcpServers.m9r, {
    command: mcpSpec.command,
    args: mcpSpec.args,
    customField: "keep",
    env: { ...mcpSpec.env, M9R_NETWORK_CREDENTIALS_JSON: "private-but-preserved" },
  });
  assert.throws(() => mergeMcpServerJson("not json", "m9r", mcpSpec), UnparseableConfigError);
});

test("removeMcpServerJson removes only our named entry and drops mcpServers entirely once empty", () => {
  const withOthers = JSON.stringify({ mcpServers: { github: { command: "npx", args: [] }, m9r: mcpSpec } });
  const r1 = removeMcpServerJson(withOthers, "m9r");
  assert.equal(r1.changed, true);
  const parsed1 = JSON.parse(r1.content) as { mcpServers: Record<string, unknown> };
  assert.ok(!("m9r" in parsed1.mcpServers));
  assert.ok("github" in parsed1.mcpServers);

  const onlyOurs = JSON.stringify({ mcpServers: { m9r: mcpSpec } });
  const r2 = removeMcpServerJson(onlyOurs, "m9r");
  assert.ok(!("mcpServers" in JSON.parse(r2.content)));

  const r3 = removeMcpServerJson(withOthers, "not-registered");
  assert.equal(r3.changed, false);
});

test("mergeMcpServerToml appends a marked block, is idempotent, and leaves every other [mcp_servers.*] table untouched", () => {
  const existing = [
    "approval_policy = \"on-request\"",
    "",
    "[mcp_servers.github]",
    "command = \"npx\"",
    "args = [\"-y\", \"@modelcontextprotocol/server-github\"]",
    "startup_timeout_sec = 30.0",
    "",
    "[mcp_servers.node_repl]",
    "args = []",
    "command = 'C:\\node.exe'",
    "",
    "[mcp_servers.node_repl.env]",
    "NODE_PATH = \"x\"",
    "",
  ].join("\n");

  const first = mergeMcpServerToml(existing, "m9r", mcpSpec);
  assert.equal(first.changed, true);
  assert.match(first.content, new RegExp(`# ${MCP_MARKER} `));
  assert.match(first.content, /\[mcp_servers\.m9r\]/);
  // Every pre-existing table (including the node_repl sub-table) must survive byte for byte.
  assert.match(first.content, /\[mcp_servers\.github\]/);
  assert.match(first.content, /\[mcp_servers\.node_repl\.env\]/);
  assert.match(first.content, /NODE_PATH = "x"/);

  const second = mergeMcpServerToml(first.content, "m9r", mcpSpec);
  assert.equal(second.changed, false, "running it again with the same spec must be a no-op");
});

test("mergeMcpServerToml replaces only our own block in place when the spec changes", () => {
  const first = mergeMcpServerToml("[mcp_servers.other]\ncommand = \"x\"\n", "m9r", { command: "old", args: [] });
  const updated = mergeMcpServerToml(first.content, "m9r", mcpSpec);
  assert.equal(updated.changed, true);
  assert.match(updated.content, /command = "C:\\\\Users\\\\u\\\\\.m9r\\\\bin\\\\m9r-engine\.exe"/);
  assert.match(updated.content, /M9R_HOME = "C:\\\\Users\\\\u\\\\\.m9r"/);
  assert.match(updated.content, /M9R_WEB_BROKER_PORT = "47821"/);
  assert.match(updated.content, /\[mcp_servers\.other\]/);
  assert.doesNotMatch(updated.content, /command = "old"/);
});

test("mergeMcpServerToml updates only M9R_HOME and preserves other M9R environment entries", () => {
  const existing = [
    "# m9r-mcp (managed by M9R -- edits here will be overwritten on the next `m9r init`)",
    "[mcp_servers.m9r]",
    "command = \"old\"",
    "args = []",
    "",
    "[mcp_servers.m9r.env]",
    "M9R_HOME = \"C:/old/.m9r\"",
    "M9R_NETWORK_CREDENTIALS_JSON = '{\"credential\":\"preserve\"}'",
    "# owner configured this value",
    "",
    "[mcp_servers.github]",
    "command = \"gh\"",
  ].join("\n");
  const updated = mergeMcpServerToml(existing, "m9r", mcpSpec);
  assert.match(updated.content, /M9R_HOME = "C:\\\\Users\\\\u\\\\\.m9r"/);
  assert.ok(updated.content.includes(`M9R_NETWORK_CREDENTIALS_JSON = '{"credential":"preserve"}'`));
  assert.match(updated.content, /# owner configured this value/);
  assert.match(updated.content, /\[mcp_servers\.github\]/);
});

test("removeMcpServerToml removes only our block; a config with none of ours is unchanged", () => {
  const withUs = mergeMcpServerToml("[mcp_servers.other]\ncommand = \"x\"\n", "m9r", mcpSpec).content;
  const removed = removeMcpServerToml(withUs, "m9r");
  assert.equal(removed.changed, true);
  assert.doesNotMatch(removed.content, new RegExp(MCP_MARKER));
  assert.match(removed.content, /\[mcp_servers\.other\]/);

  const untouched = removeMcpServerToml("[mcp_servers.other]\ncommand = \"x\"\n", "m9r");
  assert.equal(untouched.changed, false);
});

// ---------------------------------------------------------------------------------------------------------------
// P1-16 / P2-03 regression coverage

test("mergeHooks keeps separate matcher groups for the same event distinct, and clears a dropped timeout", () => {
  const bashSpec = { event: "PreToolUse", command: cmd("PreToolUse"), timeoutSec: 5, matcher: "Bash" };
  const writeSpec = { event: "PreToolUse", command: cmd("PreToolUse"), timeoutSec: 5, matcher: "Write" };
  const both = mergeHooks(null, [bashSpec, writeSpec]);
  const j = parse(both.content);
  assert.equal(j.hooks.PreToolUse.length, 2, "two different matchers must not collapse into one group");
  const matchers = (j.hooks.PreToolUse as Array<{ matcher?: string }>).map((g) => g.matcher).sort();
  assert.deepEqual(matchers, ["Bash", "Write"]);

  // Dropping timeoutSec must clear a previously recorded timeout, not retain it forever.
  const withoutTimeout = mergeHooks(both.content, [{ event: "PreToolUse", command: cmd("PreToolUse"), matcher: "Bash" }]);
  assert.equal(withoutTimeout.changed, true);
  const updated = parse(withoutTimeout.content);
  const bashGroup = (updated.hooks.PreToolUse as Array<{ matcher?: string; hooks: Array<{ timeout?: number }> }>).find((g) => g.matcher === "Bash")!;
  assert.equal(bashGroup.hooks[0].timeout, undefined);
});

test("standingInstructionStatus reports current for the Codex target it was installed with", () => {
  const installed = applyStandingInstruction(null, "codex");
  assert.equal(standingInstructionStatus(installed.content, "codex").current, true, "codex block must report current against the codex target");
  assert.equal(standingInstructionStatus(installed.content).current, false, "a codex block must not be mistaken for the default claude block");
});

test("standingInstructionStatus and applyStandingInstruction tolerate CRLF line endings", () => {
  const installed = applyStandingInstruction(null, "claude");
  const crlf = installed.content.replace(/\n/g, "\r\n");
  assert.equal(standingInstructionStatus(crlf).current, true, "CRLF-normalized content must still compare as current");
  const reapplied = applyStandingInstruction(crlf, "claude");
  assert.equal(reapplied.action, "updated", "CRLF line endings are rewritten to the canonical LF block");
});

test("codexBlockBounds does not trust a stray marker comment belonging to an unrelated table above it", () => {
  const existing = [
    "# m9r-mcp (managed by M9R -- edits here will be overwritten on the next `m9r init`)",
    "[mcp_servers.other]",
    "command = \"unrelated\"",
    "",
    "[mcp_servers.m9r]",
    "command = \"old\"",
    "args = []",
  ].join("\n");
  const updated = mergeMcpServerToml(existing, "m9r", mcpSpec);
  assert.equal(updated.changed, true);
  // The unrelated table's own content, and its leading marker comment (which belongs to it, not to our table
  // somewhere below), must survive untouched.
  assert.match(updated.content, /# m9r-mcp[^\n]*\n\[mcp_servers\.other\]\ncommand = "unrelated"/);
  // Our own bare [mcp_servers.m9r] table (found without trusting the unrelated marker above it) must still get
  // replaced with the real command, not left as the stale "old" placeholder.
  assert.doesNotMatch(updated.content, /command = "old"/);
  assert.match(updated.content, /command = "C:\\\\Users\\\\u\\\\\.m9r\\\\bin\\\\m9r-engine\.exe"/);
});

test("codexBlockBounds matches an indented table header and does not swallow the next table's own marker comment", () => {
  const existing = [
    "# m9r-mcp (managed by M9R -- edits here will be overwritten on the next `m9r init`)",
    "  [mcp_servers.m9r]",
    "  command = \"old\"",
    "",
    "# m9r-mcp (managed by M9R -- edits here will be overwritten on the next `m9r init`)",
    "[mcp_servers.other-m9r-like]",
    "command = \"keep\"",
  ].join("\n");
  const updated = mergeMcpServerToml(existing, "m9r", mcpSpec);
  assert.match(updated.content, /\[mcp_servers\.other-m9r-like\]\ncommand = "keep"/, "the second table's own marker comment must stay with it, not get absorbed into our block");
});

test("tomlString escapes newlines, carriage returns, and tabs so a value with them stays one valid TOML line", () => {
  const updated = mergeMcpServerToml(null, "m9r", { command: "cmd", args: [], env: { M9R_WEIRD: "line1\nline2\r\ttabbed" } });
  assert.match(updated.content, /M9R_WEIRD = "line1\\nline2\\r\\ttabbed"/);
});

test("mergeMcpServerToml preserves a user's multiline triple-quoted env value as a whole block", () => {
  const existing = [
    "# m9r-mcp (managed by M9R -- edits here will be overwritten on the next `m9r init`)",
    "[mcp_servers.m9r]",
    "command = \"old\"",
    "args = []",
    "",
    "[mcp_servers.m9r.env]",
    "USER_NOTE = \"\"\"",
    "line one",
    "line two",
    "\"\"\"",
  ].join("\n");
  const updated = mergeMcpServerToml(existing, "m9r", mcpSpec);
  assert.match(updated.content, /USER_NOTE = """\nline one\nline two\n"""/, "the whole multiline block, not just its first line, must be preserved");
});

test("mergeMcpServerJson and mergeMcpServerToml drop an env key the previous version managed but no longer declares", () => {
  const existingJson = JSON.stringify({ mcpServers: { m9r: { command: "old", args: [], env: { M9R_HOME: "C:/old/.m9r", M9R_DEPRECATED_FLAG: "1", USER_SET: "mine" } } } });
  const updatedJson = mergeMcpServerJson(existingJson, "m9r", mcpSpec, "the MCP config file", ["M9R_DEPRECATED_FLAG"]);
  const parsedJson = JSON.parse(updatedJson.content) as { mcpServers: { m9r: { env: Record<string, string> } } };
  assert.equal(parsedJson.mcpServers.m9r.env.M9R_DEPRECATED_FLAG, undefined, "a key we used to manage but no longer declare must be removed, not kept forever");
  assert.equal(parsedJson.mcpServers.m9r.env.USER_SET, "mine", "a key we never managed stays user-owned");

  const existingToml = [
    "# m9r-mcp (managed by M9R -- edits here will be overwritten on the next `m9r init`)",
    "[mcp_servers.m9r]",
    "command = \"old\"",
    "args = []",
    "",
    "[mcp_servers.m9r.env]",
    "M9R_HOME = \"C:/old/.m9r\"",
    "M9R_DEPRECATED_FLAG = \"1\"",
    "USER_SET = \"mine\"",
  ].join("\n");
  const updatedToml = mergeMcpServerToml(existingToml, "m9r", mcpSpec, ["M9R_DEPRECATED_FLAG"]);
  assert.doesNotMatch(updatedToml.content, /M9R_DEPRECATED_FLAG/);
  assert.match(updatedToml.content, /USER_SET = "mine"/);
});

test("hashLocalBrokerScheduledTaskDefinition is stable across executable casing and SID-vs-account-name differences", () => {
  const base: Parameters<typeof hashLocalBrokerScheduledTaskDefinition>[0] = {
    taskName: LOCAL_BROKER_AUTOSTART_TASK_NAME,
    taskPath: "\\",
    actions: [{ executable: "C:\\Windows\\System32\\conhost.exe", arguments: "--headless", workingDirectory: "C:\\project" }],
    triggers: [{ kind: "Logon", enabled: true, userId: "DOMAIN\\user", userSid: "S-1-5-21-123" }],
    principal: { userId: "DOMAIN\\user", userSid: "S-1-5-21-123", logonType: "Interactive", runLevel: "Limited" },
    settings: { hidden: true, executionTimeLimit: "PT0S", allowStartIfOnBatteries: true, dontStopIfGoingOnBatteries: true, startWhenAvailable: true },
  };
  const recased: typeof base = {
    ...base,
    actions: [{ executable: "c:\\windows\\system32\\CONHOST.EXE", arguments: "--headless", workingDirectory: "C:\\PROJECT" }],
  };
  assert.equal(hashLocalBrokerScheduledTaskDefinition(base), hashLocalBrokerScheduledTaskDefinition(recased), "executable/workingDirectory casing must not change the hash");
});

test("buildLocalBrokerScheduledTaskStartScript and the register script target the current user and the task's own path", () => {
  const startScript = buildLocalBrokerScheduledTaskStartScript(LOCAL_BROKER_AUTOSTART_TASK_NAME);
  assert.match(startScript, /Start-ScheduledTask -TaskName \$task\.TaskName -TaskPath \$task\.TaskPath/);

  const registerScript = buildLocalBrokerScheduledTaskRegisterScript({
    taskName: LOCAL_BROKER_AUTOSTART_TASK_NAME,
    executable: "C:\\node.exe",
    args: [],
    workingDirectory: "C:\\project",
  });
  assert.match(registerScript, /WindowsIdentity\]::GetCurrent\(\)\.Name/);
  assert.doesNotMatch(registerScript, /USERDOMAIN/);
});

// ---- Section 3A-3 additions -----------------------------------------------------------------------------------------

const MCP_SPEC = { command: "node", args: ["C:\\m9r\\mcp.js"], env: { M9R_HOME: "C:\\Users\\me\\.m9r" } };
const toCrlf = (text: string) => text.replace(/\r?\n/g, "\r\n");

test("a Codex config.toml with CRLF line endings is recognized as already current and never grows a second marker", () => {
  const first = mergeMcpServerToml("[other]\nx = 1\n", "m9r", MCP_SPEC).content;
  const crlf = toCrlf(first);
  const again = mergeMcpServerToml(crlf, "m9r", MCP_SPEC);
  assert.equal(again.changed, false, "an up-to-date CRLF block must not be rewritten on every run");
  const changed = mergeMcpServerToml(crlf, "m9r", { ...MCP_SPEC, args: ["C:\\m9r\\other.js"] });
  assert.equal(changed.changed, true);
  assert.equal((changed.content.match(new RegExp(`# ${MCP_MARKER} `, "g")) ?? []).length, 1, "the managed marker comment is replaced, not duplicated");
  assert.equal(/(^|[^\r])\n/.test(changed.content), false, "no bare LF was mixed into a CRLF file");
  assert.match(changed.content, /other\.js/);
  assert.match(changed.content, /\[other\]\r\nx = 1/);
});

test("replacing or removing our Codex block keeps the comment that belongs to the table after it", () => {
  const text = `${mergeMcpServerToml(null, "m9r", MCP_SPEC).content}\n# GitHub MCP, keep this note\n[mcp_servers.github]\ncommand = "gh"\n`;
  const replaced = mergeMcpServerToml(text, "m9r", { ...MCP_SPEC, args: ["C:\\m9r\\new.js"] });
  assert.match(replaced.content, /# GitHub MCP, keep this note\n\[mcp_servers\.github\]/);
  const removed = removeMcpServerToml(text, "m9r");
  assert.match(removed.content, /# GitHub MCP, keep this note\n\[mcp_servers\.github\]\ncommand = "gh"/);
  assert.equal(removed.content.includes("mcp_servers.m9r"), false);
});

test("TOML strings escape every control character, not just newline, carriage return and tab", () => {
  const { content } = mergeMcpServerToml(null, "m9r", { command: "node", args: ["a\u0001b\u007fc"] });
  assert.match(content, /"a\\u0001b\\u007fc"/);
  assert.equal(/[\u0000-\u0008\u000b-\u001f\u007f]/.test(content), false, "no raw control character reaches config.toml");
});

test("a hook whose matcher changed is updated in place, not duplicated as a second group that fires twice", () => {
  const spec = (matcher: string) => [{ event: "PreToolUse", command: `node ${HOOK_MARKER} pre`, matcher }];
  const first = mergeHooks(null, spec("Bash"), "settings").content;
  const second = mergeHooks(first, spec("Bash|Write"), "settings");
  assert.equal(second.changed, true);
  const groups = (JSON.parse(second.content) as { hooks: { PreToolUse: Array<{ matcher?: string; hooks: unknown[] }> } }).hooks.PreToolUse;
  assert.equal(groups.length, 1, "one group, not an old and a new one");
  assert.equal(groups[0]!.matcher, "Bash|Write");
  // Two specs for one event with different matchers must still coexist untouched.
  const both = mergeHooks(null, [{ event: "PreToolUse", command: `node ${HOOK_MARKER} a`, matcher: "Bash" }, { event: "PreToolUse", command: `node ${HOOK_MARKER} b`, matcher: "Write" }], "settings");
  assert.equal((JSON.parse(both.content) as { hooks: { PreToolUse: unknown[] } }).hooks.PreToolUse.length, 2);
  assert.equal(mergeHooks(both.content, [{ event: "PreToolUse", command: `node ${HOOK_MARKER} a`, matcher: "Bash" }, { event: "PreToolUse", command: `node ${HOOK_MARKER} b`, matcher: "Write" }], "settings").changed, false);
  // A user's own hook in a differently-matched group is never touched.
  const mixed = JSON.stringify({ hooks: { PreToolUse: [{ matcher: "Edit", hooks: [{ type: "command", command: "echo mine" }] }] } });
  const merged = JSON.parse(mergeHooks(mixed, spec("Bash"), "settings").content) as { hooks: { PreToolUse: Array<{ matcher?: string }> } };
  assert.equal(merged.hooks.PreToolUse.length, 2);
  assert.equal(merged.hooks.PreToolUse[0]!.matcher, "Edit");
});
