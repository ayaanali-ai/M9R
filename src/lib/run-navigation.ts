function cleanSegment(value: string): string {
  return encodeURIComponent(value.trim());
}

function addSelection(pathname: string, agentKey?: string | null, runId?: string | null): string {
  const params = new URLSearchParams();
  if (agentKey?.trim() && agentKey !== "all") params.set("agent", agentKey.trim());
  if (runId?.trim()) params.set("run", runId.trim());
  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
}

export function watchfloorHref(agentKey?: string | null, runId?: string | null): string {
  return addSelection("/dashboard/agents", agentKey, runId);
}

export function runPassportHref(runId: string, agentKey?: string | null): string {
  const cleanRunId = runId.trim();
  return addSelection(`/dashboard/runs/${cleanSegment(cleanRunId)}`, agentKey, cleanRunId);
}
