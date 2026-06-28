"use client";

import { useState } from "react";

/**
 * CopyBlock — a monospace code block with a one-click copy button. Used on
 * /agents for the pasteable agent instruction and curl commands.
 */
export default function CopyBlock({
  text,
  label = "Copy",
  className = "",
}: {
  text: string;
  label?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard can be blocked; the text is selectable as a fallback.
    }
  }

  return (
    <div className={`relative rounded-xl border border-[#222] bg-[#0d0d0d] ${className}`}>
      <pre className="overflow-x-auto px-4 py-3.5 pr-20 font-mono text-[13px] leading-relaxed text-[#e8e2d8] whitespace-pre-wrap break-words">
        {text}
      </pre>
      <button
        type="button"
        onClick={copy}
        className="absolute right-2.5 top-2.5 rounded-md border border-[#333] bg-[#161616] px-2.5 py-1 font-mono text-[11px] uppercase tracking-wider text-muted transition-colors hover:border-lime/40 hover:text-lime"
      >
        {copied ? "Copied" : label}
      </button>
    </div>
  );
}
