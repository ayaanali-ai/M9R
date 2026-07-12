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
 * Button — the single button primitive. Four roles, one accent:
 *  - `primary`   maroon; reserved for promote / brand (at most one per view)
 *  - `secondary` quiet surface + hairline (the default action)
 *  - `ghost`     text-only (cancel / dismiss)
 *  - `danger`    destructive; only ever rendered inside <DestructiveZone/>
 * Press-scale and motion are token-driven so every button feels the same.
 * `icon` / `iconRight` take a ReactNode (the app uses inline SVGs, not a
 * webfont). Behaviorally a plain <button>, so it drops into existing handlers.
 */
export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

export function Button({
  variant = "secondary",
  size,
  icon,
  iconRight,
  className = "",
  children,
  type = "button",
  ...rest
}: {
  variant?: ButtonVariant;
  size?: "sm";
  icon?: React.ReactNode;
  iconRight?: React.ReactNode;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const cls = ["ol-btn", `ol-btn--${variant}`, size === "sm" ? "ol-btn--sm" : "", className]
    .filter(Boolean)
    .join(" ");
  return (
    <button type={type} className={cls} {...rest}>
      {icon}
      {children}
      {iconRight}
    </button>
  );
}

/**
 * DestructiveZone — a bordered, labelled region that is the ONLY place a
 * hard-delete action is allowed to live (Option C: delete is gated to draft
 * rules). Wrapping the delete button here makes the consequence read as weighty
 * and keeps destructive actions out of the normal action row.
 */
export function DestructiveZone({
  label = "Destructive — drafts only",
  children,
}: {
  label?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="ol-destructive-zone">
      <p className="ol-destructive-zone__label">{label}</p>
      {children}
    </div>
  );
}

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
  | "info"
  | "stale";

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
  // Stale is an absence of freshness, not a warning — it gets a dead, muted
  // tone distinct from "warn" (which stays reserved for "needs your decision").
  stale: "ol-lozenge--stale",
};

/* Icon-only glyphs: one character per state; the word moves to the tooltip
   and screen-reader text so the UI stays quiet without losing meaning. */
const LOZENGE_GLYPH: Record<LozengeTone, string> = {
  neutral: "○",
  active: "●",
  draft: "◇",
  review: "◐",
  archived: "○",
  ok: "●",
  warn: "◐",
  danger: "⚠",
  info: "◍",
  stale: "○",
};

export function StatusLozenge({
  tone = "neutral",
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
      <span aria-hidden>{LOZENGE_GLYPH[tone]}</span>
      <span className="ol-lozenge__text">{children}</span>
    </span>
  );
}

/**
 * AgentMark — the real brand logo for an agent kind, in a small squircle tile.
 * Marks live in /public/logos (mono-tinted to the workspace gray). "other"
 * falls back to a neutral glyph.
 */
export function AgentMark({ agentKey, size = 28 }: { agentKey: string; size?: number }) {
  const known = ["claude-code", "codex", "cursor", "opencode"].includes(agentKey);
  const mark = size - 10;
  return (
    <span
      className="ol-agentmark flex shrink-0 items-center justify-center rounded-md"
      style={{ width: size, height: size, background: "var(--ol-surface-3)", border: "1px solid var(--ol-border-subtle)" }}
      aria-hidden
    >
      {known ? (
        <span className="relative flex" style={{ width: mark, height: mark }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="ol-agentmark-mono" src={`/logos/${agentKey}.svg`} alt="" width={mark} height={mark} />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="ol-agentmark-color absolute inset-0" src={`/logos/${agentKey}-color.svg`} alt="" width={mark} height={mark} />
        </span>
      ) : (
        <span style={{ color: "var(--ol-text-muted)", fontSize: size / 2.4, lineHeight: 1 }}>◆</span>
      )}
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
