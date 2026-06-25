export default function DashboardLoading() {
  return (
    <div className="dashboard-loading" role="status" aria-label="Loading workspace">
      <div className="h-2 w-28 rounded bg-white/[0.05]" />
      <div className="mt-4 h-8 w-64 rounded-md bg-white/[0.07]" />
      <div className="mt-2 h-4 w-96 max-w-full rounded bg-white/[0.04]" />
      <div className="mt-8 grid gap-3 sm:grid-cols-3">
        {[0, 1, 2].map((item) => <div key={item} className="h-16 rounded-xl bg-white/[0.035]" />)}
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-[1.5fr_0.8fr]">
        <div className="h-80 rounded-2xl bg-white/[0.035]" />
        <div className="space-y-4">
          <div className="h-40 rounded-2xl bg-white/[0.035]" />
          <div className="h-32 rounded-2xl bg-white/[0.025]" />
        </div>
      </div>
      <span className="sr-only">Loading workspace</span>
    </div>
  );
}
