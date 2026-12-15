import assert from "node:assert/strict";
import { test } from "node:test";
import { shownPlan } from "./shown-plan.ts";

test("shown plan follows a downgrade or cancellation right away", () => {
  const base = { plan: "unlimited", pendingPlan: null, cancelAtEndOfCycle: false } as const;
  assert.equal(shownPlan(base), "unlimited");
  assert.equal(shownPlan({ ...base, pendingPlan: "free" }), "free");
  assert.equal(shownPlan({ ...base, pendingPlan: "premium" }), "premium");
  assert.equal(shownPlan({ ...base, cancelAtEndOfCycle: true }), "free");
  assert.equal(shownPlan({ ...base, plan: "free" }), "free");
});
