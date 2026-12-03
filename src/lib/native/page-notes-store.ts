/** Append-only page-note event history stored in the LocalStore SQLite WAL database. */
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { createPageNotesCore, type PageNoteEvent, type PageNotesCoreOptions } from "./page-notes-core";
import { createSqliteStateEngine } from "./local-store-sqlite";

export type PageNotesStoreOptions = Omit<PageNotesCoreOptions, "events"> & { maxEventLogBytes?: number };

/** The append-only event log rejects writes before crossing this whole-file limit. */
export const MAX_PAGE_NOTES_EVENT_LOG_BYTES = 8 * 1024 * 1024;

function isEvent(value: unknown): value is PageNoteEvent {
  if (!value || typeof value !== "object") return false;
  const event = value as Record<string, unknown>;
  if (event.type === "note.appended") {
    const note = event.note as Record<string, unknown> | null;
    return Boolean(note && typeof note === "object" && typeof note.id === "string" && typeof note.room === "string" && typeof note.agent === "string" && typeof note.text === "string" && (note.source === "agent" || note.source === "page") && note.untrusted === (note.source === "page") && typeof note.sourceUrl === "string" && typeof note.origin === "string" && typeof note.path === "string" && typeof note.createdAt === "number");
  }
  if (event.type === "note.archived") return typeof event.noteId === "string" && typeof event.at === "number" && ["retention", "page_cap", "room_cap"].includes(String(event.reason));
  if (event.type === "notes.cleared") return typeof event.room === "string" && typeof event.at === "number" && (event.origin === undefined || typeof event.origin === "string") && (event.path === undefined || typeof event.path === "string");
  return false;
}

export function createPageNotesStore(root: string, options: PageNotesStoreOptions = {}) {
  mkdirSync(root, { recursive: true });
  const eventPath = join(root, "page-notes.jsonl");
  const sqlite = createSqliteStateEngine(root, { busyTimeoutMs: 3_000, migrateLegacyState: false });
  const namespace = "page-notes.events";
  const maxEventLogBytes = Math.min(MAX_PAGE_NOTES_EVENT_LOG_BYTES, Math.max(1, Math.floor(options.maxEventLogBytes ?? MAX_PAGE_NOTES_EVENT_LOG_BYTES)));

  function parseEvents(raw: string): PageNoteEvent[] {
    const fileBytes = Buffer.byteLength(raw, "utf8");
    if (fileBytes > maxEventLogBytes) throw new Error(`The M9R page-notes log is at or beyond its safe capacity (${fileBytes}/${maxEventLogBytes} bytes); refusing to read or overwrite it.`);
    const events: PageNoteEvent[] = [];
    for (const [index, line] of raw.split(/\r?\n/).entries()) {
      if (!line.trim()) continue;
      let parsed: unknown;
      try { parsed = JSON.parse(line); } catch { throw new Error(`The M9R page-notes log is corrupt at line ${index + 1}; refusing to overwrite it.`); }
      if (!isEvent(parsed)) throw new Error(`The M9R page-notes log has an invalid event at line ${index + 1}; refusing to overwrite it.`);
      events.push(parsed);
    }
    return events;
  }

  function readEvents(): PageNoteEvent[] {
    const raw = sqlite.readNamespace(namespace);
    return raw === null ? [] : parseStoredEvents(raw);
  }

  function parseStoredEvents(raw: string): PageNoteEvent[] {
    let parsed: unknown;
    try { parsed = JSON.parse(raw); } catch { throw new Error("The M9R page-notes database is corrupt; refusing to overwrite it."); }
    if (!Array.isArray(parsed) || !parsed.every(isEvent)) throw new Error("The M9R page-notes database has invalid event history; refusing to overwrite it.");
    if (Buffer.byteLength(raw, "utf8") > maxEventLogBytes) throw new Error("The M9R page-notes database is at or beyond its safe capacity; refusing to read or overwrite it.");
    return parsed;
  }

  // Migrate the old append-only log once, preserving it as a readable backup.
  // Parsing remains fail-closed: malformed history is never replaced by an empty database row.
  try {
    if (sqlite.readNamespace(namespace) === null && existsSync(eventPath)) {
      const legacyBytes = statSync(eventPath).size;
      if (legacyBytes > maxEventLogBytes) throw new Error(`The M9R page-notes log is at or beyond its safe capacity (${legacyBytes}/${maxEventLogBytes} bytes); refusing to read or overwrite it.`);
      const legacy = parseEvents(readFileSync(eventPath, "utf8"));
      const nextRaw = JSON.stringify(legacy);
      if (Buffer.byteLength(nextRaw, "utf8") > maxEventLogBytes) throw new Error("The M9R page-notes history exceeds its safe SQLite capacity; refusing to migrate it.");
      sqlite.transactNamespace(namespace, (current) => ({
        ...(current === null ? { nextRaw } : {}),
        result: undefined,
      }));
    }
  } catch (error) { sqlite.close(); throw error; }

  async function run<T>(operation: (core: ReturnType<typeof createPageNotesCore>) => T): Promise<T> {
    return sqlite.transactNamespaceAsync(namespace, (raw) => {
      const events = raw === null ? [] : parseStoredEvents(raw);
      const core = createPageNotesCore({ ...options, events });
      const priorCount = core.events().length;
      const result = operation(core);
      const added = core.events().slice(priorCount);
      if (added.length) {
        const nextEvents = [...events, ...added];
        const nextRaw = JSON.stringify(nextEvents);
        const nextBytes = Buffer.byteLength(nextRaw, "utf8");
        if (nextBytes > maxEventLogBytes) throw new Error(`The M9R page-notes log reached its safe capacity (${nextBytes}/${maxEventLogBytes} bytes); the event was not persisted and existing history was left unchanged.`);
        events.push(...added);
      }
      return { ...(added.length ? { nextRaw: JSON.stringify(events) } : {}), result };
    });
  }

  return {
    append: (input: Parameters<ReturnType<typeof createPageNotesCore>["append"]>[0]) => run((core) => core.append(input)),
    list: (room: string, sourceUrl?: string) => run((core) => core.list(room, sourceUrl)),
    // Prompt assembly only needs the current projection. Expired entries are
    // hidden by the core, while the ordinary list/write paths record archival.
    listSnapshot: (room: string) => createPageNotesCore({ ...options, events: readEvents() }).list(room),
    clear: (room: string, sourceUrl?: string) => run((core) => core.clear(room, sourceUrl)),
    exportMarkdown: (room: string, sourceUrl?: string) => run((core) => core.exportMarkdown(room, sourceUrl)),
    events: async () => readEvents(),
    filePath: eventPath,
    close: () => sqlite.close(),
    closeAndWait: () => sqlite.closeAndWait(),
  };
}

export type PageNotesStore = ReturnType<typeof createPageNotesStore>;
