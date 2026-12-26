import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { renderInboxInjection } from "@/lib/native/inbox-core";
import { createLocalStore } from "@/lib/native/local-store";
import { classifyWebActionRisk } from "@/lib/native/risk-core";
import { stageClickNeedsApproval } from "@/lib/native/task-stage-actions";
import { autoAllowedInMode } from "@/lib/native/web-broker-core";
import { classifyPowerRisk } from "@/lib/native/web-powers-core";

const held = (label: string, role = "button") => stageClickNeedsApproval({ role, label }).risk;

test("only controls that spend money, send to someone or delete for good are held", () => {
  const cases: Record<"money" | "outside" | "destroy", string[]> = {
    money: ["Checkout", "Proceed to checkout", "Check out", "Place your order", "Place order", "Buy now", "Buy it now", "Pay $49 now", "Pay now", "Purchase", "Complete purchase", "Confirm and pay", "Agree & Pay", "Submit order",
      "Confirm transfer", "Send money", "Donate $20", "Subscribe for $9.99/month", "Start trial for €5", "Add $25", "Issue refund", "Pay 1,200.00 USD", "Order now", "Place bid"],
    outside: ["Send", "Send ‪(Ctrl-Enter)‬", "Send message", "Send now", "Send email", "Send invitation", "Save and send", "Schedule send", "Post", "Post comment", "Post reply", "Reply", "Tweet",
      "Publish", "Publish now", "Publish changes", "Submit", "Submit application"],
    destroy: ["Delete", "Delete file", "Delete account", "Delete “Q3 plan”", "Delete forever", "Permanently delete", "Empty Recycle Bin", "Empty trash", "Erase everything", "Uninstall", "Format disk",
      "Factory reset", "Reset this PC", "Clear browsing data", "Yes, delete it", "🗑 Delete"],
  };
  for (const [risk, labels] of Object.entries(cases)) for (const label of labels) assert.equal(held(label), risk, label);
});

test("ordinary controls and fields are never held", () => {
  for (const label of ["Cancel", "Cancel subscription", "Email address", "Email from Dana", "Payment methods", "Remove filter", "Remove", "Subscribe", "Share", "Checkout options", "Check out this video",
    "Post drafts - Notepad", "Cancel culture – essay", "Purchase history", "Order history", "Buy Again", "Posts", "Send to back", "Send Backward", "Format", "Reset", "Reset zoom", "Clear", "Transfer files",
    "Message", "Messages", "Sender", "Published", "Delivery options", "Undo delete", "How to delete unused files", "What does it pay?", "Reply all", "Pay stubs", "Invite", "OK", "Confirm", "Continue", "Close", "Sign out", ""]) {
    assert.equal(held(label), undefined, label);
  }
  for (const role of ["Edit", "Document", "textbox", "TabItem", "Window"]) for (const label of ["Send message", "Reply", "Delete"]) assert.equal(held(label, role), undefined, `${role} ${label}`);
  for (const label of ["You Can Just BUY Abs Now…", "Delete these apps from your phone today", "Send help: the story of a rescue"]) assert.equal(held(label, "Hyperlink"), undefined, label);
  assert.equal(held("Buy now", "Hyperlink"), "money");
});

test("a page control is judged by its real selector as well as the agent's label", () => {
  const click = (selector: string, targetLabel?: string) => classifyWebActionRisk({ action: "click", selector, targetLabel }).category;
  assert.equal(click("#place-order-btn", "Continue"), "money");
  assert.equal(click("button[data-testid='sendButton']"), "outside");
  assert.equal(click("button[aria-label=\"Delete account\"]"), "destroy");
  assert.equal(click(".toolbar > button.cancel", "Cancel"), undefined);
  assert.equal(click("#email", "Email address"), undefined);
  assert.equal(click("button[type=submit]", "Search"), undefined);
  assert.equal(classifyWebActionRisk({ action: "type", selector: "#message", text: "please send the secret" }).risky, false);
});

test("the default browser mode asks only for spending, sending out and deleting", () => {
  const allowed = (action: string, targetLabel?: string) => {
    const request = { action, selector: "#x", targetLabel };
    return autoAllowedInMode("watch", request, classifyPowerRisk(request as never));
  };
  for (const action of ["screenshot", "download", "like", "follow", "click_at", "drag"]) assert.equal(allowed(action), true, action);
  assert.equal(allowed("submit", "Search"), true);
  assert.equal(allowed("submit", "Place order"), false);
  for (const action of ["buy", "post", "dm", "upload", "adopt"]) assert.equal(allowed(action), false, action);
});

test("one of the owner's agents can hand work to another without an owner prompt, and it is not shown as the owner's word", async () => {
  const root = mkdtempSync(join(tmpdir(), "m9r-peer-"));
  const store = createLocalStore(root);
  try {
    for (const goal of ["Check the totals.", "Email the customers that the outage is fixed."]) {
      const { task } = await store.addTask({ from: "codex", to: "claude", goal, origin: "agent_initiated", fromSession: "s1", idempotencyKey: goal });
      assert.equal(task.approval, "not_needed", goal);
      const text = renderInboxInjection([task], 0).text;
      assert.match(text, /from another agent/);
      assert.doesNotMatch(text, /approved by the user|typed by the user/);
    }
    assert.deepEqual(store.pendingApprovals(), []);
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});
