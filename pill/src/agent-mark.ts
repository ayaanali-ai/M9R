import claude from "./assets/providers/claude.svg";
import codex from "./assets/providers/codex.svg";
import opencode from "./assets/providers/opencode.svg";
import agent from "./assets/providers/agent.svg";
// LobeHub icons-static-svg, Gemini Color and Hermes Agent.
import gemini from "./assets/providers/gemini-color.svg";
import hermes from "./assets/providers/hermesagent.svg";

const logos = new Map(Object.entries({ claude, codex, opencode, gemini, hermes }));

export function agentMark(handle:string) {
  const logo=document.createElement("img");
  const name = handle.toLowerCase().replace(/^agent-/, "").replace("open-code", "opencode").replace(/-code$/, "");
  logo.src = logos.get(name) ?? agent;
  logo.alt = handle;
  logo.className = name === "gemini" ? "color" : "mono";
  return logo;
}
