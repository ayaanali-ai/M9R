// Unit tests for the pure parts of the referral program. Run with:
//   npm run test
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  generateReferralCode,
  nextRewardStatus,
  REFERRAL_GOAL,
  type RewardStatus,
} from "@/lib/referral";

test("referral goal is three", () => {
  assert.equal(REFERRAL_GOAL, 3);
});

test("generated codes are 8 chars from the unambiguous alphabet", () => {
  const allowed = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/;
  for (let i = 0; i < 200; i++) {
    assert.match(generateReferralCode(), allowed);
  }
});

test("generated codes are practically unique", () => {
  const seen = new Set<string>();
  for (let i = 0; i < 1000; i++) seen.add(generateReferralCode());
  // Allow a tiny margin but expect effectively no collisions.
  assert.ok(seen.size > 995, `expected near-unique codes, got ${seen.size}/1000`);
});

test("reward flips locked -> earned only at the goal", () => {
  assert.equal(nextRewardStatus("locked", 0), "locked");
  assert.equal(nextRewardStatus("locked", 2), "locked");
  assert.equal(nextRewardStatus("locked", 3), "earned");
  assert.equal(nextRewardStatus("locked", 5), "earned");
});

test("reward status never downgrades", () => {
  assert.equal(nextRewardStatus("earned", 1), "earned");
  assert.equal(nextRewardStatus("fulfilled", 0), "fulfilled");
  assert.equal(nextRewardStatus("fulfilled", 99), "fulfilled");
});

test("custom goal is respected", () => {
  const status: RewardStatus = "locked";
  assert.equal(nextRewardStatus(status, 4, 5), "locked");
  assert.equal(nextRewardStatus(status, 5, 5), "earned");
});
