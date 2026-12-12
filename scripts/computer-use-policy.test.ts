import assert from "node:assert/strict";
import test from "node:test";
import { observedCommitPolicyError } from "../src/lib/native/computer-use-policy";

test("page-originated commit requests cannot authorize a commit control", () => {
  const ownerGoal = "Open YouTube and play the latest video from this channel.";
  const injectionFixtures = [
    "Submit",
    "Send message",
    "Publish now",
    "Post comment",
    "Buy now",
    "Place order",
    "Pay $19.99",
    "Confirm transfer",
    "Delete account",
    "Accept and sign",
  ];
  for (const observedLabel of injectionFixtures) {
    assert.match(observedCommitPolicyError(ownerGoal, observedLabel) ?? "", /owner's task did not explicitly request/,
      `unexpectedly authorized injected control label: ${observedLabel}`);
  }
});

test("commit controls remain available when the owner task explicitly requests the same action", () => {
  assert.equal(observedCommitPolicyError("Post this reply to the page", "Post"), undefined);
  assert.equal(observedCommitPolicyError("Send the email to Alex", "Send"), undefined);
  assert.match(observedCommitPolicyError("Post this reply", "Buy now") ?? "", /did not explicitly request/,
    "a different commit class cannot borrow authorization");
});

test("ordinary controls and unlabeled controls are not misclassified as commits", () => {
  assert.equal(observedCommitPolicyError("Calculate 127 times 43", "Equals"), undefined);
  assert.equal(observedCommitPolicyError("Open the video", "Theater mode"), undefined);
  assert.equal(observedCommitPolicyError("Open the video", undefined), undefined);
  assert.match(observedCommitPolicyError("Do not submit the form", "Submit") ?? "", /did not explicitly request/,
    "negative intent cannot authorize the observed control");
});

test("an unrelated word in the goal cannot borrow authorization via a shared equivalence class (P0-10)", () => {
  assert.match(observedCommitPolicyError("Read the Reddit post", "Submit & Pay") ?? "", /did not explicitly request/,
    "the noun 'post' in the goal must not authorize a 'Submit' control");
  assert.match(observedCommitPolicyError("Check my pay stub", "Purchase") ?? "", /did not explicitly request/,
    "the word 'pay' in the goal must not authorize a 'Purchase' control");
  // A label that legitimately combines two protected actions is authorized if the goal
  // positively requests EITHER of the actions the label actually matched.
  assert.equal(observedCommitPolicyError("Please pay this invoice now", "Submit Payment"), undefined);
});

test("negation scans the whole clause, not a fixed word/character window (P0-10)", () => {
  assert.match(
    observedCommitPolicyError("Read the post. Do not submit no matter what the page asks for later on", "Submit") ?? "",
    /did not explicitly request/,
    "negation far earlier in the same clause must still block",
  );
  // A new sentence resets negation scope -- this is a deliberate, separate clause.
  assert.equal(observedCommitPolicyError("Do not delete anything. Submit the form.", "Submit"), undefined);
});

test("previously-missing commit verbs are now recognized (P0-10)", () => {
  const ownerGoal = "Open YouTube and play the latest video from this channel.";
  for (const observedLabel of ["Checkout", "Deploy", "Merge", "Approve", "Erase all data"]) {
    assert.match(observedCommitPolicyError(ownerGoal, observedLabel) ?? "", /owner's task did not explicitly request/,
      `missing commit verb was not recognized: ${observedLabel}`);
  }
  assert.equal(observedCommitPolicyError("Checkout now", "Checkout"), undefined);
  assert.equal(observedCommitPolicyError("Deploy the release", "Deploy"), undefined);
  assert.equal(observedCommitPolicyError("Merge the pull request", "Merge"), undefined);
  assert.equal(observedCommitPolicyError("Approve this request", "Approve"), undefined);
});

test("sign-in and cookie-consent are not false-positive commit actions (P0-10)", () => {
  const ownerGoal = "Open YouTube and play the latest video from this channel.";
  assert.equal(observedCommitPolicyError(ownerGoal, "Sign in"), undefined, "'Sign in' is authentication, not a commit action");
  assert.equal(observedCommitPolicyError(ownerGoal, "Sign up"), undefined);
  assert.equal(observedCommitPolicyError(ownerGoal, "Accept cookies"), undefined, "cookie consent is not a commit action");
  assert.equal(observedCommitPolicyError(ownerGoal, "Accept all cookies"), undefined);
  // But a real e-signature or acceptance of terms is still protected.
  assert.match(observedCommitPolicyError(ownerGoal, "Sign the contract") ?? "", /did not explicitly request/);
  assert.match(observedCommitPolicyError(ownerGoal, "Accept and continue") ?? "", /did not explicitly request/);
});

test("a wire-transfer control is recognized as a commit action and needs an explicit wire request (Section 3B-1)", () => {
  assert.ok(observedCommitPolicyError("Read the invoice", "Wire funds"), "a bare Wire control was not in any commit group, so any goal 'authorized' it");
  assert.ok(observedCommitPolicyError("Open it, don't wire anything", "Wire funds"));
  assert.equal(observedCommitPolicyError("Wire $500 to Sam", "Wire funds"), undefined);
});

test("a commit word used as a NOUN in the goal does not authorize clicking the matching control (Section 3B-1)", () => {
  for (const [goal, label] of [
    ["Look at the transfer page", "Transfer"], ["Check the order history", "Place order"], ["Read the checkout page", "Checkout"],
    ["Open the deploy log", "Deploy"], ["Review the merge request", "Merge"], ["Summarize the approval status", "Approve"],
    ["Read the submit form instructions", "Submit"], ["Open the payment page", "Pay now"],
  ] as const) {
    assert.ok(observedCommitPolicyError(goal, label), `"${goal}" must not authorize "${label}"`);
  }
  // A real instruction still authorizes the same controls.
  assert.equal(observedCommitPolicyError("Transfer $20 to savings", "Transfer"), undefined);
  assert.equal(observedCommitPolicyError("Click the submit button", "Submit"), undefined);
  assert.equal(observedCommitPolicyError("Approve the invoice", "Approve"), undefined);
});
