"use client";

export default function DashboardError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="workspace-error-state">
      <div className="workspace-error-glyph" aria-hidden>!</div>
      <h1 className="mt-5 text-lg font-semibold tracking-[-0.02em] text-zinc-200">
        Workspace data could not be loaded
      </h1>
      <p className="mt-2 max-w-md text-sm leading-relaxed text-zinc-600">
        {error.message || "The request failed before the dashboard could finish loading."}
      </p>
      <button type="button" onClick={reset} className="product-secondary mt-5">
        Try again
      </button>
    </div>
  );
}
