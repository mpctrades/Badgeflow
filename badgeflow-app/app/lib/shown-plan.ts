import type { PlanId } from "./campaign";

// The plan Shopify's own plan page marks as "Current". After a downgrade or a
// cancellation Shopify already shows the new plan there, while the paid plan
// (`plan`) keeps its features until the billing cycle ends. Every page that
// names the merchant's plan must use this one; limits keep following `plan`.
export function shownPlan(billing: {
  plan: PlanId;
  pendingPlan: PlanId | null;
  cancelAtEndOfCycle: boolean;
}): PlanId {
  if (billing.pendingPlan) return billing.pendingPlan;
  return billing.cancelAtEndOfCycle ? "free" : billing.plan;
}
