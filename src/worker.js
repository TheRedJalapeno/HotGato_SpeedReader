// Gates the Stripe donation link behind Cloudflare Turnstile.
// GET  /go/donate  -> interstitial page with the Turnstile widget
// POST /go/donate  -> siteverify, then 302 to Stripe
// Everything else is served from static assets.

const SITEKEY = "0x4AAAAAAG26d_CfbPSg4btp";
const ACTION = "donate";
const STRIPE_URL = "https://donate.stripe.com/6oU5kC1BgcAf5CS1C79IQ09";

const page = (msg = "") => `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="robots" content="noindex">
<title>Donate to HotGato Speed Reader</title>
<link rel="icon" href="/assets/favicon.ico">
<link rel="stylesheet" href="/style.css">
<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>
</head><body class="light-theme"><div class="donateContainer"><section class="hero"><div class="container">
<h1>One quick check</h1>
<p>${msg || "Confirming you're human, then sending you to Stripe."}</p>
<form id="f" method="POST" action="/go/donate">
<div class="cf-turnstile" data-sitekey="${SITEKEY}" data-action="${ACTION}" data-callback="go"></div>
<noscript><p>JavaScript is required for this check.</p></noscript>
<button type="submit">Continue to Stripe</button>
</form>
<p><a href="/">Back to HotGato</a></p>
</div></section></div>
<script>function go(){document.getElementById("f").submit()}</script>
</body></html>`;

const html = (body, status = 200) =>
  new Response(body, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });

async function verify(token, request, env) {
  const hostnames = new Set(
    (env.TURNSTILE_HOSTNAMES ?? "").split(",").map((h) => h.trim()).filter(Boolean),
  );
  if (typeof token !== "string" || !token || token.length > 2048 || hostnames.size === 0 || !env.TURNSTILE_SECRET) {
    return false;
  }
  try {
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      signal: AbortSignal.timeout(10_000),
      body: new URLSearchParams({
        secret: env.TURNSTILE_SECRET,
        response: token,
        remoteip: request.headers.get("CF-Connecting-IP") ?? "",
      }),
    });
    if (!r.ok) return false;
    const result = await r.json();
    return result.success === true && result.action === ACTION && hostnames.has(result.hostname);
  } catch {
    return false;
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/go/donate") {
      if (request.method === "GET") return html(page());
      if (request.method === "POST") {
        const form = await request.formData().catch(() => null);
        const token = form?.get("cf-turnstile-response");
        if (await verify(token, request, env)) {
          return new Response(null, { status: 302, headers: { Location: STRIPE_URL, "Cache-Control": "no-store" } });
        }
        return html(page("Verification failed. Please try again."), 403);
      }
      return new Response("Method Not Allowed", { status: 405, headers: { Allow: "GET, POST" } });
    }
    return env.ASSETS.fetch(request);
  },
};
