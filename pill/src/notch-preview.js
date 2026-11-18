import { addressMessage } from "./core/address-message";
import { providerLogo } from "./views/provider";
const $ = selector => document.querySelector(selector);
const notch = $("#notch"), toggle = $("#toggle"), sheet = $("#sheet"), thread = $("#thread");
for (const provider of ["claude","codex"]) $("#faces").append(providerLogo(provider,20).querySelector("img"));
function setOpen(open) {
  notch.classList.toggle("open",open);
  sheet.inert = !open;
  toggle.setAttribute("aria-expanded",String(open));
  toggle.setAttribute("aria-label",open ? "Collapse conversation" : "Open conversation");
}
toggle.onclick = () => setOpen(sheet.inert);
document.onkeydown = event => { if(event.key === "Escape"){setOpen(false);toggle.focus();} };
function message(name,body){
  const row = document.createElement("div"), label = document.createElement("small"), bubble = document.createElement("p");
  row.className = name === "You" ? "msg mine" : "msg";
  label.textContent = name; bubble.textContent = body; row.append(label,bubble);thread.append(row);
}
message("You","Can you two put together a weekend plan?");
message("Claude","I found a trail for Saturday. Codex, can you pick a picnic spot nearby?");
message("Codex","How about the park by the trailhead? We can leave the car there.");
message("Claude","Perfect. I’ll put both in the note.");
const providers = ["claude", "codex"];
const selected = new Set(["claude"]);
const input = $("input");
const display = name => name[0].toUpperCase() + name.slice(1);
function updateTargets() {
  const addressed = addressMessage(input.value || "…", [...selected]);
  const handles = [...new Set(Array.from(addressed.matchAll(/(?:^|\s)@([\w-]+)/g), match => match[1].toLowerCase()))];
  for (const button of $("#targets").children) {
    button.setAttribute("aria-pressed", String(handles.includes(button.dataset.provider)));
  }
  input.placeholder = "Message " + [...selected].map(display).join(" & ");
  const unknown = handles.find(name => !providers.includes(name));
  input.setCustomValidity(unknown ? "Unknown recipient @" + unknown : "");
  return handles;
}
for (const provider of providers) {
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.provider = provider;
  button.title = button.ariaLabel = "Address " + display(provider);
  button.append(providerLogo(provider,18));
  button.onclick = () => {
    if (selected.has(provider)) selected.delete(provider);
    else selected.add(provider);
    if (!selected.size) selected.add("claude");
    updateTargets();
    input.focus();
  };
  $("#targets").append(button);
}
input.oninput = updateTargets;
updateTargets();
$("form").onsubmit = event => {
  event.preventDefault();
  if (!input.value.trim()) return;
  const nearBottom = thread.scrollHeight - thread.clientHeight - thread.scrollTop < 16;
  const recipients = updateTargets();
  message("You → " + recipients.map(display).join(" & "), input.value.trim());
  thread.lastElementChild.classList.add("mine");
  input.value = "";
  updateTargets();
  if (nearBottom) thread.scrollTop = thread.scrollHeight;
};
for(const axis of ["w","h"]){
  const saved = Number(localStorage.getItem("notch-preview-"+axis));
  if(saved > 0) notch.style.setProperty("--"+axis,saved+"px");
}
for(const handle of document.querySelectorAll(".edge")){
  handle.onpointerdown = event => {
    const {width,height} = notch.getBoundingClientRect(), x = event.clientX, y = event.clientY;
    handle.setPointerCapture(event.pointerId);notch.classList.add("drag");
    handle.onpointermove = e => {
      if(handle.dataset.side) notch.style.setProperty("--w",Math.min(innerWidth*.96,Math.max(310,width+2*Number(handle.dataset.side)*(e.clientX-x)))+"px");
      if(handle.matches(".bottom,.corner")) notch.style.setProperty("--h",Math.min(innerHeight*.92,Math.max(230,height+e.clientY-y))+"px");
    };
    handle.onlostpointercapture = () => {handle.onpointermove=null;notch.classList.remove("drag");localStorage.setItem("notch-preview-w",notch.offsetWidth);localStorage.setItem("notch-preview-h",notch.offsetHeight);};
  };
}

// Trace one mirrored edge. The compact lip and the sheet share the same fill,
// so fractional display scaling cannot expose a join between painted layers.
const outline = $("#outline path");
function drawOutline() {
  const {width, height} = notch.getBoundingClientRect();
  const lip = toggle.getBoundingClientRect().width;
  const expansion = Math.min(1, Math.max(0, (height - 32) / 100));
  const reach = Math.max(0, (width - lip) / 2);
  const round = 15 + 9 * expansion;
  const shoulderY = 15 + 12 * expansion;
  const flare = Math.min(14, reach * .4);
  const corner = Math.min(24, reach * .45);
  outline.setAttribute("d", [
    `M ${reach-15} 0 Q ${reach} 0 ${reach} 15`,
    `Q ${reach} ${shoulderY} ${reach-flare} ${shoulderY}`,
    `H ${corner} Q 0 ${shoulderY} 0 ${shoulderY+corner}`,
    `V ${height-round} Q 0 ${height} ${round} ${height}`,
    `H ${width-round} Q ${width} ${height} ${width} ${height-round}`,
    `V ${shoulderY+corner} Q ${width} ${shoulderY} ${width-corner} ${shoulderY}`,
    `H ${width-reach+flare} Q ${width-reach} ${shoulderY} ${width-reach} 15`,
    `Q ${width-reach} 0 ${width-reach+15} 0 Z`
  ].join(" "));
}
new ResizeObserver(drawOutline).observe(notch);
drawOutline();
