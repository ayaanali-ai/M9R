/** Join only observed signals. A work acknowledgment, tool and completion are not spoken clauses. */
export function joinTurns(voice, events) {
  const queued = voice.filter(v => v.event === "turn_queued" && v.taskId);
  return queued.map((q, i) => {
    const task = q.taskId;
    const prior = queued.slice(0, i).findLast(r => r.taskId === task)?.ms ?? -Infinity;
    const next = queued.slice(i + 1).find(r => r.id === q.id)?.ms ?? Infinity;
    const marks = voice.filter(v => v.taskId === task && v.ms > prior && v.ms <= q.ms);
    const send = marks.findLast(v => v.stage === "provider_send" &&
      (!q.utteranceId || q.utteranceId === v.utteranceId));
    const at = stage => send && marks.find(v => v.stage === stage && v.ms >= send.ms &&
      v.runId === send.runId && v.utteranceId === send.utteranceId)?.ms;
    const first = at("first_provider_event"), safe = at("first_safe_text");
    const utteranceId = q.utteranceId ?? send?.utteranceId;
    const kind = q.id === task + "-ack" ? "ack" : !task.startsWith("conversation-") ? "completion" :
      !send ? "unknown" : utteranceId ? "answer" : "unattributed";
    const during = ms => ms >= q.ms && ms < next;
    const level = events.find(e => e.kind === "level" && e.id === q.id && during(e.at));
    const release = voice.find(v => v.event === "floor_release" && v.id === q.id && during(v.ms));
    const delta = (a,b) => a != null && b != null && a >= b ? a-b : null;
    const clause = safe ?? (first !== at("first_tool") ? first : undefined);
    return {task, kind, id:q.id, agent:q.agentId, at:q.ms, stream:!!q.streaming, utteranceId,
      runId:send?.runId, provider:delta(first,send?.ms), providerSafe:delta(safe,first),
      providerClause:task.startsWith("conversation-") && clause != null ? delta(q.ms,first) : null,
      safeClause:delta(q.ms,safe), level:delta(level?.at,q.ms), state:release?.reason,
      initialTool:first != null && first === at("first_tool")};
  });
}
