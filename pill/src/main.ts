import template from "../notch-preview.html?raw";


async function start() {
  if (location.search === "?controls") { await import("./classic-main"); return; }
  await import("./notch-preview.css");
  const parsed = new DOMParser().parseFromString(template, "text/html");
  const notch = parsed.querySelector("main");
  if (!notch) throw new Error("Missing notch interface");
  document.body.replaceChildren(notch);
  await import("./notch-preview.js");
}
void start();
