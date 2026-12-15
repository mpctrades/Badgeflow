import type { Config } from "@react-router/dev/config";

// nginx (and the Shopify CLI tunnel in development) serves the app over https
// but forwards plain http, so the request URL React Router sees never has the
// same scheme as the browser's Origin header. Recent 7.18 releases treat that mismatch as cross-site and
// reject every form submission with 400 Bad Request unless the app's own
// host is trusted here. Other sites are still rejected.
const hosts = new Set(["dev.badgeflow.mpctrades.com"]);
const appUrl = process.env.SHOPIFY_APP_URL || process.env.HOST;
if (appUrl && URL.canParse(appUrl)) hosts.add(new URL(appUrl).host);

export default {
  allowedActionOrigins: [...hosts],
} satisfies Config;
