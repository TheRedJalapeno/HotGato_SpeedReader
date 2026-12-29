// Static assets serve the site. Donations are closed, so the old addresses go home.
const CLOSED = new Set(["/donate", "/donate.html", "/go/donate"]);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (CLOSED.has(url.pathname)) return Response.redirect(new URL("/", url).href, 302);
    return env.ASSETS.fetch(request);
  },
};
