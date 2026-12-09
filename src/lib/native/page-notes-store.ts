/** Append-only local event log for page notes. Clear/archive operations add events; they never rewrite note entries. */
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createPageNotesCore, type PageNoteEvent, type PageNotesCoreOptions } from "./page-notes-core";

const LOCK_WAIT_MS = 3_000;
const sleepAsync = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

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
  const eventPath = join(root, "page-notes.jsonl");
  const lockPath = join(root, "page-notes.lock");
  const maxEventLogBytes = Math.min(MAX_PAGE_NOTES_EVENT_LOG_BYTES, Math.max(1, Math.floor(options.maxEventLogBytes ?? MAX_PAGE_NOTES_EVENT_LOG_BYTES)));

  // Several agents each run their own MCP server process against this same root (see
  // webMcpServerCommand() / mcp-server.ts), so this lock is cross-process, not just
  // cross-task. It used to reclaim a lock purely by age (15s) -- the exact mistake
  // local-store.ts's own cross-process lock explicitly rejects ("Age is not evidence
  // of a crash. Never remove another writer's lock."): a holder that is merely slow
  // (disk I/O contention, CPU starvation from other concurrent agents -- the same
  // mechanism that produced the false "broker restarted" bug fixed the same day as
  // this comment) would get its lock stolen mid-critical-section by a second process,
  // corrupting the append-only log's ordering. Fixed the same way local-store.ts
  // already does it: record the owning pid and only reclaim a lock whose owner is
  // verifiably dead (process.kill(pid, 0) -> ESRCH), never by age alone.
  function ownerFilePath(): string { return join(lockPath, "owner.json"); }

  async function acquire(): Promise<void> {
    mkdirSync(root, { recursive: true });
    const deadline = Date.now() + LOCK_WAIT_MS;
    for (;;) {
      try {
        mkdirSync(lockPath);
        writeFileSync(ownerFilePath(), JSON.stringify({ pid: process.pid }), { flag: "wx" });
        return;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        try {
          const owner = JSON.parse(readFileSync(ownerFilePath(), "utf8"));
          if (Number.isSafeInteger(owner.pid) && owner.pid > 0) {
            let dead = false;
            try { process.kill(owner.pid, 0); }
            catch (probeError) { dead = (probeError as NodeJS.ErrnoException).code === "ESRCH"; }
            if (dead) {
              rmSync(lockPath, { recursive: true, force: true });
              continue;
            }
          }
        } catch { /* missing/unreadable owner record is not permission to steal the lock */ }
        if (Date.now() > deadline) throw new Error("The M9R page-notes store is busy; try again.");
        await sleepAsync(15);
      }
    }
  }

  function release(): void {
    rmSync(lockPath, { recursive: true, force: true });
  }

  function readEvents(): PageNoteEvent[] {
    if (!existsSync(eventPath)) return [];
    const fileBytes = statSync(eventPath).size;
    if (fileBytes > maxEventLogBytes) throw new Error(`The M9R page-notes log is at or beyond its safe capacity (${fileBytes}/${maxEventLogBytes} bytes); refusing to read or overwrite it.`);
    const raw = readFileSync(eventPath, "utf8");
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

  async function run<T>(operation: (core: ReturnType<typeof createPageNotesCore>) => T): Promise<T> {
    await acquire();
    try {
      const core = createPageNotesCore({ ...options, events: readEvents() });
      const priorCount = core.events().length;
      const result = operation(core);
      const added = core.events().slice(priorCount);
      if (added.length) {
        const serialized = `${added.map((event) => JSON.stringify(event)).join("\n")}\n`;
        const currentBytes = existsSync(eventPath) ? statSync(eventPath).size : 0;
        const nextBytes = currentBytes + Buffer.byteLength(serialized, "utf8");
        if (nextBytes > maxEventLogBytes) throw new Error(`The M9R page-notes log reached its safe capacity (${nextBytes}/${maxEventLogBytes} bytes); the event was not persisted and existing history was left unchanged.`);
        appendFileSync(eventPath, serialized, "utf8");
      }
      return result;
    } finally {
      release();
    }
  }

  return {
    append: (input: Parameters<ReturnType<typeof createPageNotesCore>["append"]>[0]) => run((core) => core.append(input)),
    list: (room: string, sourceUrl?: string) => run((core) => core.list(room, sourceUrl)),
    clear: (room: string, sourceUrl?: string) => run((core) => core.clear(room, sourceUrl)),
    exportMarkdown: (room: string, sourceUrl?: string) => run((core) => core.exportMarkdown(room, sourceUrl)),
    events: async () => {
      await acquire();
      try { return readEvents(); } finally { release(); }
    },
    filePath: eventPath,
  };
}

export type PageNotesStore = ReturnType<typeof createPageNotesStore>;
