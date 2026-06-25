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
