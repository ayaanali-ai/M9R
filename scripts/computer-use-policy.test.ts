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
