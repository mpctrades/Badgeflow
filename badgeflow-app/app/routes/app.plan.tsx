import type { LoaderFunctionArgs } from "react-router";
import { useLoaderData, useSearchParams } from "react-router";
import { useEffect } from "react";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { PLANS, runningWindows, storefrontStatus, type PlanId } from "../lib/campaign";
import { fetchShopInfo, fetchTotalProductCount } from "../lib/shopify-catalog.server";
import { badgedProductCount, syncStorefrontIfStale } from "../lib/storefront-sync.server";
import { formatDateInZone } from "../lib/timezone";
import { useToast } from "../components/toast";
import { pricingAdminLink, refreshPlan } from "../lib/billing.server";
import { shownPlan } from "../lib/shown-plan";
import { parseTags, tagSearchQuery } from "../lib/smart-badges";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);

  // This page must always match Shopify's own plan page (merchants and app
  // reviewers come straight back here from it, often with the back arrow
  // rather than the plan's welcome link), so never show a cached plan.
  const [campaigns, billing, totalProducts, shopInfo] = await Promise.all([
    db.campaign.findMany({ where: { shop: session.shop } }),
    refreshPlan(admin, session.shop, { force: true }),
    fetchTotalProductCount(admin),
    fetchShopInfo(admin),
  ]);
  // After a plan change refreshPlan has already republished the storefront.
  const sync = await syncStorefrontIfStale(admin, session.shop);

  // Campaigns that want to run: live or scheduled by their dates.
  const windows = runningWindows(campaigns, "unlimited");
  const statuses = campaigns.map((c) => storefrontStatus(c, windows));
  const live = statuses.filter((st) => st === "live");
  const scheduledCount = statuses.filter((st) => st === "scheduled").length;

  // Products the live campaigns ask for, before the plan limit trims them, so
  // the page can recommend a plan that really fits. A product in two
  // campaigns may be counted twice; capped at the catalogue size.
  const liveCampaigns = campaigns.filter((_, i) => statuses[i] === "live");
  const targetCounts = await Promise.all(
    liveCampaigns.map(async (c) => {
      if (c.targetType === "all") return totalProducts;
      if (c.targetType === "products") return c.targetRef.split(",").filter(Boolean).length;
      if (c.targetType === "tag") {
        const tags = parseTags(c.targetRef);
        if (!tags.length) return 0;
        try {
          const res = await admin.graphql(
            `#graphql
              query BadgeFlowTagCount($query: String!) { productsCount(query: $query, limit: null) { count } }`,
            { variables: { query: tagSearchQuery(tags) } },
          );
          return (await res.json())?.data?.productsCount?.count ?? 0;
        } catch (error) {
          if (error instanceof Response) throw error;
          return 0;
        }
      }
      if (c.targetType !== "collection" || !c.targetRef) return 0;
      try {
        const res = await admin.graphql(
          `#graphql
            query BadgeFlowCollectionCount($id: ID!) { collection(id: $id) { productsCount { count } } }`,
          { variables: { id: c.targetRef } },
        );
        return (await res.json())?.data?.collection?.productsCount?.count ?? 0;
      } catch (error) {
        if (error instanceof Response) throw error;
        return 0;
      }
    }),
  );
  const badgedNow = badgedProductCount(sync.config, totalProducts);
  const wantedProductCount = Math.max(badgedNow, Math.min(totalProducts, targetCounts.reduce((a, b) => a + b, 0)));

  return {
    liveCampaignCount: live.length,
    scheduledCount,
    // What the storefront shows now, with the current plan's limits applied.
    badgedProductCount: badgedNow,
    wantedProductCount,
    plan: billing.plan,
    billing,
    trialEnds: billing.trialEndsAt ? formatDateInZone(billing.trialEndsAt, shopInfo.ianaTimezone) : null,
    // App Bridge turns shopify:admin links into top-level admin navigation,
    // which is how an embedded app reaches Shopify's plan selection page.
    pricingUrl: pricingAdminLink(),
  };
};

const ORDER: PlanId[] = ["free", "premium", "unlimited"];

// Feature rows per plan: `true` = included (check), `false` = not included (dash).
const FEATURES: Record<PlanId, { label: string; included: boolean }[]> = {
  free: [
    { label: `${PLANS.free.limit} products with badges`, included: true },
    { label: "Full badge library", included: true },
    { label: "Scheduling included", included: true },
    { label: "One live campaign at a time", included: true },
    { label: "Community support", included: true },
  ],
  premium: [
    { label: `${PLANS.premium.limit} products with badges`, included: true },
    { label: "Unlimited campaigns running together", included: true },
    { label: "Up to 3 badges on one product", included: true },
    { label: "AI assistant with your own Claude or OpenAI key", included: true },
    { label: "Email support", included: true },
  ],
  unlimited: [
    { label: "Unlimited products", included: true },
    { label: "Everything in Premium", included: true },
    { label: "Priority support", included: true },
  ],
};

const TAGLINES: Record<PlanId, string> = {
  free: "Everything you need to run your first badge campaigns.",
  premium: "For growing catalogues running several campaigns at once.",
  unlimited: `For catalogues above ${PLANS.premium.limit} products.`,
};

const CSS = `
.bfp-muted { font-size: 12px; color: #616161; }
.bfp-row { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
.bfp-strip { display: grid; grid-template-columns: 160px minmax(0, 1fr) minmax(0, 1fr); gap: 24px; align-items: start; }
.bfp-eyebrow { font-size: 11px; font-weight: 650; letter-spacing: .04em; text-transform: uppercase; color: #616161; }
.bfp-bar { height: 6px; border-radius: 3px; background: #EBEBEB; overflow: hidden; margin: 6px 0; }
.bfp-bar > div { height: 100%; }
.bfp-cards { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; align-items: stretch; margin-top: 16px; }
.bfp-card { display: flex; flex-direction: column; background: #fff; border: 1px solid #E3E3E3; border-radius: 12px; padding: 20px; box-shadow: 0 1px 0 rgba(0,0,0,.05); }
.bfp-card-rec { border: 2px solid #303030; padding: 19px; }
.bfp-chip { font-size: 11px; font-weight: 600; padding: 2px 8px; border-radius: 10px; background: #F1F1F1; color: #303030; white-space: nowrap; }
.bfp-chip-dark { background: #303030; color: #fff; }
.bfp-price { font-size: 30px; font-weight: 700; line-height: 1.1; margin-top: 12px; }
.bfp-price span { font-size: 13px; font-weight: 500; color: #616161; }
.bfp-list { list-style: none; margin: 14px 0 0; padding: 0; font-size: 13px; }
.bfp-list li { display: flex; gap: 8px; align-items: flex-start; padding: 4px 0; }
.bfp-list li.bfp-off { color: #8A8A8A; }
@media (max-width: 900px) {
  .bfp-cards { grid-template-columns: minmax(0, 1fr); }
  .bfp-strip { grid-template-columns: minmax(0, 1fr); gap: 14px; }
}
`;

function monthlyPrice(id: PlanId): number {
  return Number(PLANS[id].price.replace(/[^0-9.]/g, "")) || 0;
}

export default function Plan() {
  const { liveCampaignCount, scheduledCount, badgedProductCount, wantedProductCount, plan, billing, trialEnds, pricingUrl } =
    useLoaderData<typeof loader>();
  // Shopify redirects to /app/plan?plan_handle=… after the merchant approves a plan.
  const { show } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    if (!searchParams.has("plan_handle")) return;
    show(`You're on ${PLANS[shown].label} — thanks for choosing BadgeFlow`);
    const next = new URLSearchParams(searchParams);
    next.delete("plan_handle");
    setSearchParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The plan Shopify's plan page marks as "Current". After a downgrade Shopify
  // already shows the new plan there while the paid plan's features stay on
  // until the billing cycle ends, so show that plan here too and keep the
  // limits of the plan still in effect (`plan`).
  const shown: PlanId = shownPlan(billing);
  const current = PLANS[plan];
  const limit = current.limit;
  const liveLimit = current.liveCampaignLimit;
  const wantedCampaigns = liveCampaignCount + scheduledCount;

  // The cheapest plan that fits today's usage: every badged product shows, and
  // every live + scheduled campaign can run at the same time.
  // Only ever recommends an upgrade: if the current plan already fits, nothing
  // is recommended (never suggest a cheaper plan as "fits your store").
  const fitting =
    ORDER.find((id) => PLANS[id].limit >= wantedProductCount && PLANS[id].liveCampaignLimit >= wantedCampaigns) ??
    "unlimited";
  const recommended: PlanId | null = ORDER.indexOf(fitting) > ORDER.indexOf(shown) ? fitting : null;

  const pct = (n: number, max: number) => (max === Infinity ? 100 : Math.min(100, (n / Math.max(max, 1)) * 100));
  const barColor = (n: number, max: number) => (n > max ? "#C70A24" : n / max >= 0.8 ? "#B98900" : "#303030");

  function planPitch(id: PlanId): string {
    if (id !== recommended || id === shown) return TAGLINES[id];
    const p = PLANS[id];
    const parts: string[] = [];
    if (limit !== Infinity) {
      const more = p.limit === Infinity ? "unlimited products" : `${p.limit - limit} more`;
      parts.push(
        wantedProductCount > limit
          ? `Your live campaigns target ${wantedProductCount} products but only ${limit} can carry a badge — this gives you ${more}`
          : `You're using ${badgedProductCount} of ${limit} slots — this gives you ${more}`,
      );
    }
    if (wantedCampaigns > liveLimit) parts.push(`lets all ${wantedCampaigns} campaigns run together`);
    return parts.length ? `${parts.join(" and ")}.` : TAGLINES[id];
  }

  function priceLine(id: PlanId) {
    if (monthlyPrice(id) === 0) return { amount: "$0", period: "for life" };
    return { amount: PLANS[id].price, period: PLANS[id].period };
  }

  return (
    <s-page heading="Plan & billing" inlineSize="large">
      <style>{CSS}</style>
      <div className="bfp-row" style={{ marginTop: -4, marginBottom: 16, flexWrap: "wrap" }}>
        <div className="bfp-muted" style={{ fontSize: 13 }}>
          Change or cancel any time — billed through Shopify with your store invoice.
        </div>
      </div>

      <s-section>
        <div className="bfp-strip">
          <div>
            <div className="bfp-eyebrow">Current plan</div>
            <div style={{ fontSize: 20, fontWeight: 700, marginTop: 6 }}>
              {PLANS[shown].label}{" "}
              <span className="bfp-muted" style={{ fontWeight: 500 }}>
                {monthlyPrice(shown) === 0 ? "$0 for life" : `${PLANS[shown].price}${PLANS[shown].period}`}
              </span>
            </div>
            {trialEnds && <div className="bfp-muted">Free trial until {trialEnds}</div>}
            {billing.cancelAtEndOfCycle && shown === plan && <div className="bfp-muted">Cancels at the end of this billing cycle</div>}
            {shown !== plan && (
              <div className="bfp-muted">
                {current.label} features stay on until the end of this billing cycle, then {PLANS[shown].label} limits apply.
              </div>
            )}
            {billing.error && <div className="bfp-muted" style={{ color: "#8E1F0B" }}>{billing.error}</div>}
          </div>
          <div>
            <div className="bfp-row" style={{ fontSize: 12 }}>
              <span>Products carrying a badge</span>
              <span style={{ fontWeight: 600 }}>{badgedProductCount} / {limit === Infinity ? "∞" : limit}</span>
            </div>
            <div className="bfp-bar">
              <div style={{ width: `${pct(badgedProductCount, limit)}%`, background: barColor(badgedProductCount, limit) }} />
            </div>
            <div className="bfp-muted">
              {limit !== Infinity && badgedProductCount >= limit
                ? "Limit reached — any other targeted products show no badge until you upgrade."
                : "Products past the limit simply show no badge — nothing breaks."}
              {" A product in two live campaigns counts once."}
            </div>
          </div>
          <div>
            <div className="bfp-row" style={{ fontSize: 12 }}>
              <span>Campaigns live at once</span>
              <span style={{ fontWeight: 600 }}>{liveCampaignCount} / {liveLimit === Infinity ? "∞" : liveLimit}</span>
            </div>
            <div className="bfp-bar">
              <div style={{ width: `${pct(liveCampaignCount, liveLimit)}%`, background: barColor(liveCampaignCount, liveLimit) }} />
            </div>
            <div className="bfp-muted">
              {scheduledCount > 0 && liveLimit !== Infinity && wantedCampaigns > liveLimit
                ? `Your ${scheduledCount} scheduled campaign${scheduledCount === 1 ? "" : "s"} will queue behind the live one.`
                : scheduledCount > 0
                  ? `${scheduledCount} scheduled campaign${scheduledCount === 1 ? "" : "s"} can go live on time.`
                  : "No campaigns waiting to go live."}
            </div>
          </div>
        </div>
      </s-section>

      <div className="bfp-cards">
        {ORDER.map((id) => {
          const p = PLANS[id];
          const isCurrent = id === shown;
          const isRec = id === recommended && !isCurrent;
          const price = priceLine(id);
          return (
            <div key={id} className={`bfp-card${isRec ? " bfp-card-rec" : ""}`}>
              <div className="bfp-row">
                <s-heading>{p.label}</s-heading>
                {isCurrent && <span className="bfp-chip">Your plan</span>}
                {isRec && <span className="bfp-chip bfp-chip-dark">Fits your store</span>}
              </div>
              <div className="bfp-price">
                {price.amount} <span>{price.period}</span>
              </div>
              <div className="bfp-muted" style={{ marginTop: 8, fontSize: 13 }}>{planPitch(id)}</div>
              <ul className="bfp-list">
                {FEATURES[id].map((f) => (
                  <li key={f.label} className={f.included ? undefined : "bfp-off"}>
                    <s-icon type={f.included ? "check" : "minus"} size="small" tone={f.included ? "success" : "neutral"} />
                    <span>{f.label}</span>
                  </li>
                ))}
              </ul>
              <div style={{ marginTop: "auto", paddingTop: 20 }}>
                {isCurrent ? (
                  <s-button inlineSize="fill" disabled>Current plan</s-button>
                ) : (
                  // Shopify's plan selection page handles approval, decline,
                  // proration and trials.
                  <s-button href={pricingUrl} target="_top" inlineSize="fill" variant={isRec ? "primary" : "secondary"}>
                    {ORDER.indexOf(id) > ORDER.indexOf(shown) ? `Upgrade to ${p.label}` : `Switch to ${p.label}`}
                  </s-button>
                )}
                <div className="bfp-muted" style={{ textAlign: "center", marginTop: 8, minHeight: 16 }}>
                  {isRec && !isCurrent ? "You'll approve the charge on Shopify's next screen." : id === "unlimited" && recommended !== "unlimited" ? "Most stores don't need this yet." : ""}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="bfp-muted" style={{ marginTop: 16 }}>
        Downgrading keeps every campaign — badges beyond the new limit stop showing until you upgrade again. Nothing is deleted.
      </div>
      <div className="bfp-muted" style={{ marginTop: 6 }}>
        Charges appear on your Shopify invoice. Shopify&apos;s plan page shows every billing option, including any
        annual pricing. Declining there keeps you on your current plan.
      </div>
    </s-page>
  );
}
