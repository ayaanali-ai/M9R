// A small black-and-white "someone is typing" indicator: three dots that pop in a staggered
// wave. Visual language ported from TentUI's typing-indicator (tentui.com/components/typing-indicator,
// "dots" variant) into plain CSS -- that component is React-only (no vanilla/CSS target exists in its
// registry), and this app is Vite + vanilla TypeScript + Tauri, so the motion is reproduced here with
// CSS animation-delay staggering instead of TentUI's requestAnimationFrame loop.

export type TypingDotsSize = "sm" | "md";

/** Three staggered dots, inheriting `currentColor` so callers tint them via CSS. */
export function typingDots(size: TypingDotsSize = "sm"): HTMLElement {
  const wrap = document.createElement("span");
  wrap.className = `typing-dots typing-dots-${size}`;
  wrap.setAttribute("aria-hidden", "true");
  for (let i = 0; i < 3; i++) {
    const dot = document.createElement("span");
    dot.className = "typing-dot";
    dot.style.animationDelay = `${i * 160}ms`;
    wrap.appendChild(dot);
  }
  return wrap;
}
