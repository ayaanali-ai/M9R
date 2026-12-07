/**
 * Minimal ambient types for node:sqlite (built into Node 22.5+/24, used by local-store-sqlite.ts for
 * B4). @types/node in this project is pinned to 20.x, which predates this module's official types;
 * this declares only the surface local-store-sqlite.ts actually calls rather than bumping @types/node
 * project-wide for one module.
 */
declare module "node:sqlite" {
  export interface StatementResultingChanges {
    changes: number | bigint;
    lastInsertRowid: number | bigint;
  }

  export class StatementSync {
    run(...params: unknown[]): StatementResultingChanges;
    get(...params: unknown[]): Record<string, unknown> | undefined;
    all(...params: unknown[]): Array<Record<string, unknown>>;
  }

  export interface DatabaseSyncOptions {
    open?: boolean;
    readOnly?: boolean;
  }

  export class DatabaseSync {
    constructor(location: string, options?: DatabaseSyncOptions);
    open(): void;
    close(): void;
    exec(sql: string): void;
    prepare(sql: string): StatementSync;
  }
}
