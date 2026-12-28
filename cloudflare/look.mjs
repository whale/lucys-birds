// Looks at the sites like a stranger. Reads only. Used after every publish and every move of an address.
import { readFileSync } from "node:fs";

const versionHeader = "x-birds-version";
/** The same Worker at Cloudflare's own address: there before the real ones, and still there afterwards. */
export const TRIAL = "https://lucys-birds.label-guide.workers.dev";

/** Asks one address. A connection that stays open would keep asking the old side of a move, so each look makes a new one. */
export async function get(url, headers) {
  const res = await fetch(url, { headers: { ...headers, connection: "close" }, redirect: "manual", signal: AbortSignal.timeout(20_000) });
  return {
    status: res.status, type: res.headers.get("content-type") ?? "", to: res.headers.get("location") ?? "", body: Buffer.from(await res.arrayBuffer()),
    version: res.headers.get(versionHeader) ?? "", vercel: res.headers.has("x-vercel-id"), proxied: res.headers.has("cf-ray"),
  };
}

const wrong = (what, { status, body }) => `${what} answers ${status}${status === 503 && body.includes("set up here yet") ? " (a value is missing, see cloudflare/needs.mjs and the Worker's log)" : ""}`;

/** Lucy's birds at `site`. "" when everything is right. `ask(path, headers)` answers like `get`. */
async function birds(ask) {
  const front = await ask("/"), text = String(front.body);
  if (front.status !== 200 || !text.includes("<title>Lucy&#x27;s Birds</title>")) return wrong("the front page", front);
  if (text.includes("load the birds right now")) return "the front page can't load the birds";
  const css = text.match(/\/_next\/static\/[^"'\\]+\.css/)?.[0];
  if (!css) return "the front page names no styles";
  for (const [path, status, type] of [[css, 200, "text/css"], ["/illustrations/regulus-satrapa.png", 200, "image/png"], ["/opengraph-image", 200, "image/png"], ["/unlock", 200, "text/html"],
    // Only the database knows that there is no such bird.
    ["/api/bird/not-a-bird", 404, "application/json"]]) {
    const res = await ask(path);
    if (res.status !== status || !res.type.startsWith(type)) return wrong(path === css ? "the styles" : path, res);
  }
  // The gate, without a pass and with a made-up one.
  for (const headers of [undefined, { cookie: "lb_pass=9999999999999.made-up", "x-lb-key": "made-up" }]) {
    const page = await ask("/add", headers), api = await ask("/api/species", headers);
    if (page.status !== 307 || !page.to.includes("/unlock")) return `/add is open to a stranger or broken (${page.status})`;
    if (api.status !== 401) return `/api/species is open to a stranger or broken (${api.status})`;
  }
  return "";
}

/** Lucy's front page: the files in lessmith-site/. */
async function home(ask, folder = "") {
  for (const [path, file] of [[folder ? "/index.html" : "/", "index.html"], ["/styles.css", "styles.css"], ["/assets/lucy.png", "assets/lucy.png"]]) {
    const res = await ask(folder + path);
    if (res.status !== 200) return wrong(`lesmith.me${path}`, res);
    if (!res.body.equals(readFileSync(new URL(`../lessmith-site/${file}`, import.meta.url)))) return `lesmith.me${path} isn't lessmith-site/${file}`;
  }
  return "";
}

/** www only leads on to lesmith.me. */
async function www(ask) {
  const res = await ask("/");
  return res.status === 308 && res.to === "https://lesmith.me/" ? "" : wrong("www.lesmith.me", res);
}

/** The real addresses, in the order they move. www first: it never worked at Vercel, so nobody misses it if something is wrong. */
export const HOSTS = { "www.lesmith.me": www, "birds.lesmith.me": birds, "lesmith.me": home };

/** A look at one real address, or at the trial address, which shows both sites. `wrong` is "" when everything is right. `seen` holds each answer. */
export async function look(asker, host) {
  const seen = [], site = host ? `https://${host}` : TRIAL;
  const ask = async (path, headers) => { const res = await asker(site + path, headers); seen.push({ path, ...res }); return res; };
  return { wrong: host ? await HOSTS[host](ask) : await birds(ask) || await home(ask, "/lesmith.me"), seen };
}
