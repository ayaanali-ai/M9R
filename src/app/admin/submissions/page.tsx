"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";

interface Submission {
  id: number;
  name: string;
  email: string;
  company: string | null;
  agent_type: string | null;
  spend_range: string | null;
  trace_text: string;
  status: string;
  created_at: string;
}

const STATUS_STYLES: Record<string, string> = {
  new: "bg-blue-900/20 text-blue-400 border-blue-400/30",
  reviewing: "bg-yellow-900/20 text-yellow-400 border-yellow-400/30",
  report_sent: "bg-green-900/20 text-green-400 border-green-400/30",
  rejected: "bg-red-900/20 text-red-400 border-red-400/30",
};

export default function AdminSubmissionsPage() {
  const [password, setPassword] = useState("");
  const [authed, setAuthed] = useState(false);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);

  const fetchSubmissions = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/submissions", {
        headers: { Authorization: `Bearer ${password}` },
      });
      if (!res.ok) throw new Error("Unauthorized");
      const data = await res.json();
      setSubmissions(data.submissions);
      setAuthed(true);
    } catch {
      setAuthed(false);
    }
    setLoading(false);
  }, [password]);

  const updateStatus = async (id: number, status: string) => {
    const res = await fetch("/api/admin/submissions", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${password}`,
      },
      body: JSON.stringify({ id, status }),
    });
    if (res.ok) {
      setSubmissions(prev =>
        prev.map(s => s.id === id ? { ...s, status } : s)
      );
    }
  };

  return (
    <div className="min-h-screen bg-black text-white p-6">
      <div className="mx-auto max-w-6xl">
        <div className="flex items-center justify-between mb-8">
          <div className="flex items-center gap-2">
            <Link href="/" className="flex items-center gap-1.5">
              <span className="w-5 h-5 rounded bg-lime flex items-center justify-center">
                <span className="text-black text-xs font-bold">R</span>
              </span>
              <span className="text-base font-semibold tracking-tight">
                <span className="text-lime">Run</span>Leak
              </span>
            </Link>
            <span className="text-muted text-sm ml-2">/ Admin</span>
          </div>
        </div>

        {!authed ? (
          <div className="max-w-sm mx-auto mt-16">
            <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
              <div className="flex items-center gap-2 text-sm font-semibold mb-4">
                <span className="w-2 h-2 rounded-full bg-lime" />
                Admin Login
              </div>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && fetchSubmissions()}
                className="w-full bg-[#111] border border-[#222] rounded-lg px-4 py-2.5 text-sm mb-4 focus:outline-none focus:border-lime/40 placeholder:text-muted"
                placeholder="Admin password"
              />
              <button
                onClick={fetchSubmissions}
                disabled={loading}
                className="w-full bg-lime text-black px-4 py-2.5 rounded-md font-bold text-sm hover:bg-[#b8e030] transition-colors disabled:opacity-50"
              >
                {loading ? "Checking..." : "Login"}
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between mb-6">
              <div className="text-sm text-muted font-mono">{submissions.length} submission{submissions.length !== 1 ? "s" : ""}</div>
              <button onClick={fetchSubmissions} className="text-xs text-lime hover:underline font-mono">Refresh</button>
            </div>

            {submissions.length === 0 ? (
              <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-8 text-center">
                <p className="text-sm text-muted">No submissions yet.</p>
              </div>
            ) : (
              <div className="grid lg:grid-cols-2 gap-6">
                <div className="space-y-2 max-h-[70vh] overflow-y-auto pr-1 scrollbar-thin">
                  {submissions.map(s => (
                    <div
                      key={s.id}
                      className={`bg-[#0d0d0d] border rounded-lg p-3.5 cursor-pointer transition-colors ${
                        selectedId === s.id ? "border-lime/40" : "border-[#1a1a1a] hover:border-[#333]"
                      }`}
                      onClick={() => setSelectedId(s.id)}
                    >
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="font-semibold text-sm">{s.name}</span>
                        <span className={`text-[10px] font-mono px-2 py-0.5 rounded border ${STATUS_STYLES[s.status] || "bg-zinc-800 text-muted border-zinc-700"}`}>
                          {s.status}
                        </span>
                      </div>
                      <div className="text-xs text-muted">{s.email}</div>
                      <div className="text-[11px] text-muted mt-1 font-mono">{new Date(s.created_at).toLocaleString()}</div>
                    </div>
                  ))}
                </div>

                <div>
                  {selectedId ? (
                    (() => {
                      const s = submissions.find(x => x.id === selectedId);
                      if (!s) return null;
                      return (
                        <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6">
                          <div className="flex items-center gap-2 text-sm font-semibold mb-4">
                            <span className="w-2 h-2 rounded-full bg-lime" />
                            Submission #{s.id}
                          </div>
                          <div className="space-y-2 text-sm mb-5">
                            <div className="flex"><span className="text-muted w-24 shrink-0">Name:</span> {s.name}</div>
                            <div className="flex"><span className="text-muted w-24 shrink-0">Email:</span> {s.email}</div>
                            <div className="flex"><span className="text-muted w-24 shrink-0">Company:</span> {s.company || "—"}</div>
                            <div className="flex"><span className="text-muted w-24 shrink-0">Agent type:</span> {s.agent_type || "—"}</div>
                            <div className="flex"><span className="text-muted w-24 shrink-0">Spend:</span> {s.spend_range || "—"}</div>
                            <div className="flex items-center gap-2">
                              <span className="text-muted w-24 shrink-0">Status:</span>
                              <select
                                value={s.status}
                                onChange={(e) => updateStatus(s.id, e.target.value)}
                                className="bg-[#111] border border-[#222] rounded px-2 py-1 text-xs"
                              >
                                <option value="new">new</option>
                                <option value="reviewing">reviewing</option>
                                <option value="report_sent">report_sent</option>
                                <option value="rejected">rejected</option>
                              </select>
                            </div>
                            <div className="flex"><span className="text-muted w-24 shrink-0">Submitted:</span> <span className="font-mono text-xs">{new Date(s.created_at).toLocaleString()}</span></div>
                          </div>
                          <div>
                            <div className="text-xs text-muted mb-2">Trace:</div>
                            <pre className="bg-[#111] border border-[#222] rounded-lg p-4 text-xs font-mono text-white whitespace-pre-wrap max-h-72 overflow-y-auto scrollbar-thin">{s.trace_text}</pre>
                          </div>
                        </div>
                      );
                    })()
                  ) : (
                    <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-6 flex items-center justify-center h-64">
                      <p className="text-sm text-muted">Select a submission to view details</p>
                    </div>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
