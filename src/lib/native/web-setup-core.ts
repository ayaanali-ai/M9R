import { dirname, join } from "node:path";

export type WebOpenCodeLayout = "legacy" | "servers";
export type WebConfigUninstallMode = "restore-backup" | "remove-managed-entry" | "delete-created-file" | "unchanged";


/** Prefer the active OpenCode config layout (including the legacy ~/.opencode layout),
 * then XDG/APPDATA fallbacks, with plugins beside the selected config.
 *
 * OpenCode updates can leave both supported config spellings in the same
 * directory. The provider may select either spelling on its next start, so
 * returning only the first file would leave a stale M9R route behind. The
 * selected directory is still a single, deterministic boundary; callers can
 * reconcile every existing config in that directory without touching an
 * unrelated fallback directory.
 */
export function resolveOpenCodeGlobalPaths(input: {
  home: string;
  xdgConfigHome?: string;
  appData?: string;
  exists?: (path: string) => boolean;
}): { configPath: string; configPaths: string[]; pluginDirectory: string } {
  const configHome = input.xdgConfigHome?.trim() || join(input.home, ".config");
  const configDirectory = join(configHome, "opencode");
  const configDirectories = [
    configDirectory,
    ...(input.appData?.trim() ? [join(input.appData.trim(), "opencode")] : []),
    join(input.home, ".opencode"),
  ];
  const supportedNames = ["opencode.jsonc", "opencode.json"] as const;
  const exists = input.exists ?? (() => false);
  const selectedDirectory = configDirectories.find((directory) =>
    supportedNames.some((name) => exists(join(directory, name)))
  ) ?? configDirectory;
  const configPaths = supportedNames
    .map((name) => join(selectedDirectory, name))
    .filter((path) => exists(path));
  const configPath = configPaths[0] ?? join(selectedDirectory, "opencode.json");
  return {
    configPath,
    configPaths: configPaths.length > 0 ? configPaths : [configPath],
    pluginDirectory: join(dirname(configPath), "plugins"),
  };
}

export const OPENCODE_IDENTITY_PLUGIN_FILENAME = "m9r-identity.js";
/**
 * Legacy M9R entry retained only so upgrades/uninstall can remove an entry
 * written by older installers. Current OpenCode versions auto-discover a
 * managed plugin placed in the global plugins directory; injecting a
 * file-shaped config entry makes newer versions warn that the target must be
 * a directory and can prevent the plugin from loading after an update.
 */
export const OPENCODE_IDENTITY_PLUGIN_CONFIG_ENTRY = `./plugins/${OPENCODE_IDENTITY_PLUGIN_FILENAME}`;

export interface OpenCodeHookInvocation {
  command: string;
  args: readonly string[];
}

/** Prefer the standalone engine so the plugin invokes the same native hook flows as installed hooks. */
export function resolveOpenCodeHookInvocation(input: {
  nodeCommand: string;
  engineExecutable?: string;
  compiledHookPath?: string;
  sourceHookPath?: string;
  sourceNodeArgs?: readonly string[];
  /** OpenCode also polls an active session and acknowledges accepted live prompts. */
  event?: "SessionStart" | "UserPromptSubmit" | "OpenCodePoll" | "OpenCodeDelivered" | "OpenCodeDeliveryFailed" | "OpenCodeExecutionFailed" | "ProviderTurnEnd";
}): OpenCodeHookInvocation {
  const event = input.event ?? "SessionStart";
  if (input.engineExecutable?.trim()) {
    return {
      command: input.engineExecutable,
      args: ["m9r-hook", event, "opencode"],
    };
  }
  if (input.compiledHookPath) {
    return {
      command: input.nodeCommand,
      args: [input.compiledHookPath, event, "opencode"],
    };
  }
  if (input.sourceHookPath) {
    return {
      command: input.nodeCommand,
      args: [...(input.sourceNodeArgs ?? []), input.sourceHookPath, event, "opencode"],
    };
  }
  throw new Error(`The M9R OpenCode ${event} hook entry point was not found beside this CLI or in the local M9R installation.`);
}

/** Accept only the additionalContext field returned for a session or prompt-time hook. */
export function extractOpenCodeAdditionalContext(raw: string): string | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const hookOutput = (parsed as Record<string, unknown>).hookSpecificOutput;
    if (!hookOutput || typeof hookOutput !== "object" || Array.isArray(hookOutput)) return null;
    const record = hookOutput as Record<string, unknown>;
    return (record.hookEventName === "SessionStart" || record.hookEventName === "UserPromptSubmit"
      || record.hookEventName === "OpenCodePoll" || record.hookEventName === "OpenCodeDelivered"
      || record.hookEventName === "OpenCodeDeliveryFailed" || record.hookEventName === "OpenCodeExecutionFailed")
      && typeof record.additionalContext === "string" && record.additionalContext.length > 0
      ? record.additionalContext
      : null;
  } catch {
    return null;
  }
}

export type OpenCodeIdentityPluginInstallAction = "install" | "upgrade" | "unchanged" | "preserve" | "path-changed";

export function planOpenCodeIdentityPluginInstall(input: {
  targetPath: string;
  currentHash: string | null;
  desiredHash: string;
  ownedPath?: string;
  ownedHash?: string;
}): OpenCodeIdentityPluginInstallAction {
  if (input.ownedPath && input.ownedPath !== input.targetPath) return "path-changed";
  if (input.currentHash === null) return "install";
  if (!input.ownedPath || !input.ownedHash || input.currentHash !== input.ownedHash) return "preserve";
  return input.currentHash === input.desiredHash ? "unchanged" : "upgrade";
}

export type OpenCodeIdentityPluginRemovalAction = "remove" | "already-absent" | "preserve" | "not-owned" | "path-changed";

export function planOpenCodeIdentityPluginRemoval(input: {
  targetPath: string;
  currentHash: string | null;
  ownedPath?: string;
  ownedHash?: string;
}): OpenCodeIdentityPluginRemovalAction {
  if (!input.ownedPath || !input.ownedHash) return "not-owned";
  if (input.ownedPath !== input.targetPath) return "path-changed";
  if (input.currentHash === null) return "already-absent";
  return input.currentHash === input.ownedHash ? "remove" : "preserve";
}

/** OpenCode 2.x moved local servers from `mcp.<name>` into `mcp.servers.<name>`. */
export function webOpenCodeLayout(versionLine: string | undefined): WebOpenCodeLayout {
  const match = versionLine?.match(/(?:^|\s)v?(\d+)\.\d+(?:\.\d+)?(?:[-+][\w.-]+)?/i);
  return match && Number(match[1]) >= 2 ? "servers" : "legacy";
}

export function buildClaudeMcpRemoveArgs(): string[] {
  return ["mcp", "remove", "m9r", "--scope", "user"];
}

/** PowerShell single-quoted literals preserve Windows paths and shell metacharacters as ordinary argument text. */
export function buildPowerShellInvocation(binary: string, args: readonly string[]): string {
  const literal = (value: string) => `'${value.replaceAll("'", "''")}'`;
  const invocation = `& ${[binary, ...args].map(literal).join(" ")}`;
  return `$ErrorActionPreference = 'Stop'; ${invocation}; if ($null -ne $LASTEXITCODE) { exit $LASTEXITCODE }`;
}

/** Selects a non-destructive uninstall action from hashes, never by comparing or printing user config contents. */
export function webConfigUninstallMode(input: {
  existedBefore: boolean;
  currentHash: string | null;
  installedHash: string | null;
}): WebConfigUninstallMode {
  if (!input.installedHash || !input.currentHash) return "unchanged";
  if (input.currentHash !== input.installedHash) return "remove-managed-entry";
  return input.existedBefore ? "restore-backup" : "delete-created-file";
}

interface TomlSection { title: string; start: number; end: number; headerStart: number }

function tomlSections(text: string): TomlSection[] {
  const sections: TomlSection[] = [];
  const headers: Array<{ title: string; start: number; headerStart: number }> = [];
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  let offset = 0;
  for (const line of lines) {
    const match = line.match(/^\s*\[([^\]]+)\]\s*(?:#.*)?(?:\r?\n)?$/);
    if (match) headers.push({ title: match[1]!.trim(), start: offset, headerStart: offset });
    offset += line.length;
  }
  for (let i = 0; i < headers.length; i += 1) {
    const current = headers[i]!;
    sections.push({ ...current, end: headers[i + 1]?.start ?? text.length });
  }
  return sections;
}

const OWN_CODEX_SECTIONS = new Set(["mcp_servers.m9r", "mcp_servers.m9r.env"]);

function managedCodexRange(text: string): { start: number; end: number } | null {
  const sections = tomlSections(text);
  const owned = sections.filter((section) => OWN_CODEX_SECTIONS.has(section.title));
  if (owned.length === 0) return null;
  let start = Math.min(...owned.map((section) => section.start));
  const marker = "# m9r-web-managed (maintained by M9R web setup)";
  const prefix = text.slice(0, start);
  const markerStart = prefix.lastIndexOf(marker);
  if (markerStart >= 0 && /^\s*$/.test(prefix.slice(markerStart + marker.length))) start = markerStart;
  return { start, end: Math.max(...owned.map((section) => section.end)) };
}

export function removeCodexWebMcp(existing: string): string {
  const owned = managedCodexRange(existing);
  if (!owned) return existing;
  return `${existing.slice(0, owned.start)}${existing.slice(owned.end)}`.replace(/\n{3,}/g, "\n\n");
}

interface JsoncProperty { key: string; keyStart: number; value: JsoncNode; commaStart?: number }
interface JsoncNode { kind: "object" | "array" | "scalar"; start: number; end: number; openOffset?: number; closeOffset?: number; properties?: JsoncProperty[]; items?: JsoncNode[] }

class JsoncReader {
  private index = 0;
  private readonly source: string;
  constructor(source: string) { this.source = source; }

  parse(): JsoncNode {
    this.skipTrivia();
    const value = this.readValue();
    this.skipTrivia();
    if (this.index !== this.source.length) throw new Error("unexpected content after JSON value");
    return value;
  }

  private skipTrivia(): void {
    while (this.index < this.source.length) {
      if (/\s/.test(this.source[this.index]!)) { this.index += 1; continue; }
      if (this.source.startsWith("//", this.index)) {
        this.index += 2;
        while (this.index < this.source.length && this.source[this.index] !== "\n") this.index += 1;
        continue;
      }
      if (this.source.startsWith("/*", this.index)) {
        const end = this.source.indexOf("*/", this.index + 2);
        if (end < 0) throw new Error("unterminated JSONC comment");
        this.index = end + 2;
        continue;
      }
      break;
    }
  }

  private readString(): string {
    const start = this.index;
    if (this.source[this.index] !== '"') throw new Error("object keys must be quoted strings");
    this.index += 1;
    while (this.index < this.source.length) {
      const char = this.source[this.index]!;
      if (char === "\\") { this.index += 2; continue; }
      this.index += 1;
      if (char === '"') return JSON.parse(this.source.slice(start, this.index)) as string;
    }
    throw new Error("unterminated JSON string");
  }

  private readValue(): JsoncNode {
    this.skipTrivia();
    const start = this.index;
    const char = this.source[this.index];
    if (char === "{") return this.readObject();
    if (char === "[") return this.readArray();
    if (char === '"') { this.readString(); return { kind: "scalar", start, end: this.index }; }
    const match = this.source.slice(this.index).match(/^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/);
    if (!match) throw new Error("expected a JSON value");
    this.index += match[0].length;
    return { kind: "scalar", start, end: this.index };
  }

  private readObject(): JsoncNode {
    const start = this.index++;
    const properties: JsoncProperty[] = [];
    this.skipTrivia();
    while (this.source[this.index] !== "}") {
      if (this.index >= this.source.length) throw new Error("unterminated object");
      const keyStart = this.index;
      const key = this.readString();
      this.skipTrivia();
      if (this.source[this.index++] !== ":") throw new Error("expected colon after object key");
      const value = this.readValue();
      const property: JsoncProperty = { key, keyStart, value };
      this.skipTrivia();
      if (this.source[this.index] === ",") { property.commaStart = this.index++; this.skipTrivia(); }
      properties.push(property);
      if (this.source[this.index] === "}") break;
      if (property.commaStart === undefined) throw new Error("expected comma between object properties");
    }
    if (this.source[this.index] !== "}") throw new Error("unterminated object");
    const closeOffset = this.index++;
    return { kind: "object", start, end: this.index, openOffset: start, closeOffset, properties };
  }

  private readArray(): JsoncNode {
    const start = this.index++;
    const items: JsoncNode[] = [];
    this.skipTrivia();
    while (this.source[this.index] !== "]") {
      if (this.index >= this.source.length) throw new Error("unterminated array");
      items.push(this.readValue());
      this.skipTrivia();
      if (this.source[this.index] === ",") { this.index += 1; this.skipTrivia(); }
      else if (this.source[this.index] !== "]") throw new Error("expected comma between array values");
    }
    const closeOffset = this.index++;
    return { kind: "array", start, end: this.index, openOffset: start, closeOffset, items };
  }
}

function parseJsonc(source: string): JsoncNode {
  try { return new JsoncReader(source).parse(); }
  catch (error) { throw new Error(`OpenCode config is invalid JSONC (${error instanceof Error ? error.message : "parse error"}); it was not changed.`); }
}

function objectProperty(node: JsoncNode, key: string): JsoncProperty | undefined {
  return node.kind === "object" ? node.properties?.find((property) => property.key === key) : undefined;
}

function jsoncArrayItemText(source: string, item: JsoncNode): string {
  return source.slice(item.start, item.end).trim();
}

/** Remove only the M9R-owned plugin entry, preserving every other plugin and comment. */
function removeOpenCodePluginEntry(source: string, root: JsoncNode, key: "plugin" | "plugins"): string {
  const plugin = objectProperty(root, key);
  if (!plugin || plugin.value.kind !== "array" || plugin.value.openOffset === undefined || plugin.value.closeOffset === undefined) return source;
  const items = plugin.value.items ?? [];
  const index = items.findIndex((item) => jsoncArrayItemText(source, item) === JSON.stringify(OPENCODE_IDENTITY_PLUGIN_CONFIG_ENTRY));
  if (index < 0) return source;
  if (items.length === 1) return source.slice(0, plugin.value.start) + "[]" + source.slice(plugin.value.end);
  if (index === 0) {
    const comma = source.indexOf(",", items[0]!.end);
    if (comma < 0 || comma > plugin.value.closeOffset) return source;
    return source.slice(0, items[0]!.start) + source.slice(comma + 1);
  }
  return source.slice(0, items[index - 1]!.end) + source.slice(items[index]!.end);
}

/** Remove M9R's entry from both config spellings without touching user entries. */
function removeOpenCodeIdentityPluginEntry(source: string): string {
  for (const key of ["plugins", "plugin"] as const) {
    source = removeOpenCodePluginEntry(source, parseJsonc(source), key);
  }
  return source;
}

function removeJsoncProperty(source: string, node: JsoncNode, key: string): string {
  const properties = node.properties ?? [];
  const index = properties.findIndex((property) => property.key === key);
  if (index < 0) return source;
  const property = properties[index]!;
  if (index < properties.length - 1) {
    const end = property.commaStart;
    if (end === undefined) throw new Error("OpenCode config property delimiters are invalid; it was not changed.");
    return source.slice(0, property.keyStart) + source.slice(end + 1);
  }
  if (index > 0) {
    const separator = properties[index - 1]!.commaStart;
    if (separator === undefined) throw new Error("OpenCode config property delimiters are invalid; it was not changed.");
    return source.slice(0, separator) + source.slice(property.value.end);
  }
  return source.slice(0, property.keyStart) + source.slice(property.value.end);
}

export function removeOpenCodeWebMcp(existing: string, layout: WebOpenCodeLayout, removeIdentityPlugin = false): string {
  if (!existing.trim()) return existing;
  let source = existing;
  let root = parseJsonc(source);
  if (removeIdentityPlugin) {
    source = removeOpenCodeIdentityPluginEntry(source);
    root = parseJsonc(source);
  }
  if (root.kind !== "object") return existing;
  const mcp = objectProperty(root, "mcp")?.value;
  if (!mcp || mcp.kind !== "object") return source;
  if (layout === "legacy") return removeJsoncProperty(source, mcp, "m9r");
  const servers = objectProperty(mcp, "servers")?.value;
  return servers?.kind === "object" ? removeJsoncProperty(source, servers, "m9r") : source;
}
