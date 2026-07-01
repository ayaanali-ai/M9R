/**
 * OathLock WorkspaceUI primitives (Phase 1 — "Instrument")
 * ----------------------------------------------------------------------------
 * The shared building blocks the redesign is assembled from. They consume the
 * semantic token layer in globals.css (`--ol-*`) and the `.ol-*` classes, so
 * hierarchy comes from surface tier + type + one accent — not from a pile of
 * tinted pills. Phases 2–4 adopt these incrementally; nothing here changes
 * behavior, data, or copy semantics.
 */

/**
 * StatusLozenge — the single pill primitive. `tone` maps to the rule lifecycle
 * (active / draft / review / archived) and to genuine semantic states
 * (ok / warn / danger / info); `neutral` is the quiet default. A `dot` is opt-in
 * so status chips can read as state without shouting.
 */
export type LozengeTone =
  | "neutral"
  | "active"
  | "draft"
  | "review"
  | "archived"
  | "ok"
  | "warn"
  | "danger"
  | "info";

const LOZENGE_CLASS: Record<LozengeTone, string> = {
  neutral: "",
  active: "ol-lozenge--active",
  // A human-authored draft is a calm, neutral state; a review candidate asks for
  // a decision (warn); an archived rule is muted history.
  draft: "",
  review: "ol-lozenge--warn",
  archived: "ol-lozenge--muted",
  ok: "ol-lozenge--ok",
  warn: "ol-lozenge--warn",
  danger: "ol-lozenge--danger",
  info: "ol-lozenge--info",
};

export function StatusLozenge({
  tone = "neutral",
  dot = false,
  children,
  className = "",
}: {
  tone?: LozengeTone;
  dot?: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span className={`ol-lozenge ${LOZENGE_CLASS[tone]} ${className}`.trim()}>
      {dot && <span className="ol-lozenge__dot" aria-hidden />}
      {children}
    </span>
  );
}

/**
 * Surface — a panel / row / elevated container. Elevation reads through surface
 * tier + hairline border; real shadow is reserved for `elevated` (inspector,
 * menus). Renders a plain div and forwards className so callers can add layout.
 */
export function Surface({
  as: Tag = "div",
  variant = "panel",
  className = "",
  children,
  ...rest
}: {
  as?: React.ElementType;
  variant?: "panel" | "row" | "elevated";
  className?: string;
  children: React.ReactNode;
} & React.HTMLAttributes<HTMLElement>) {
  const base = variant === "row" ? "ol-row" : variant === "elevated" ? "ol-elevated" : "ol-panel";
  return (
    <Tag className={`${base} ${className}`.trim()} {...rest}>
      {children}
    </Tag>
  );
}

/**
 * Section — a labelled group header (title · count · description) with optional
 * action, matching the registry's grouped-lane pattern. `count` renders in a
 * quiet mono chip; children are the group body.
 */
export function Section({
  title,
  count,
  description,
  action,
  children,
}: {
  title: string;
  count?: number;
  description?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section>
      <header className="mb-3 flex flex-wrap items-center gap-2">
        <h3 className="text-[color:var(--ol-text-primary)]" style={{ fontSize: "var(--ol-text-base)", fontWeight: 600 }}>
          {title}
        </h3>
        {typeof count === "number" && (
          <span className="ol-mono ol-num rounded bg-white/[0.04] px-1.5 py-0.5 text-[color:var(--ol-text-muted)]" style={{ fontSize: "var(--ol-text-2xs)" }}>
            {count}
          </span>
        )}
        {description && (
          <span className="text-[color:var(--ol-text-muted)]" style={{ fontSize: "var(--ol-text-xs)" }}>
            {description}
          </span>
        )}
        {action && <span className="ml-auto">{action}</span>}
      </header>
      {children}
    </section>
  );
}

/**
 * Meta — a quiet monospace line for identifiers / receipts (run ids, counts,
 * "seen 3m ago"). Muted by default so records read as records.
 */
export function Meta({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <div
      className={`ol-mono ol-num flex flex-wrap items-center gap-x-3 text-[color:var(--ol-text-faint)] ${className}`.trim()}
      style={{ fontSize: "var(--ol-text-2xs)" }}
    >
      {children}
    </div>
  );
}

export function PageHeader({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow?: string;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <header className="workspace-page-header">
      <div>
        {eyebrow && <div className="workspace-eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </header>
  );
}

export function WorkspaceEmpty({
  title,
  body,
  action,
}: {
  title: string;
  body: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="workspace-empty">
      <div className="workspace-empty-glyph" aria-hidden>
        <span />
        <span />
      </div>
      <div className="mt-4 text-sm font-medium text-zinc-300">{title}</div>
      <p className="mt-1 max-w-sm text-xs leading-relaxed text-zinc-600">{body}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
