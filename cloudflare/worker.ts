// What Cloudflare runs: Lucy's birds as the adapter built them (.open-next), and Lucy's front page, lesmith.me.
import { DurableObject } from "cloudflare:workers";
import birds from "../.open-next/worker.js";
import { missing } from "./needs.mjs";

type Fetcher = { fetch(req: Request | string): Promise<Response> };
type Env = Record<string, string> & { ASSETS: Fetcher; CF_VERSION: { id: string }; DRAWING: { newUniqueId(): unknown; get(id: unknown): Fetcher } };
type Ctx = { waitUntil(work: Promise<unknown>): void };

/** Headers Next.js and the adapter use among themselves. From a visitor they could only be an attempt to pass the gate. */
const INTERNAL = /^x-(middleware|opennext|open-next|invoke|matched-path|now-route|nextjs|next-|forwarded-)/i;
/** Vercel's own limit for a request. Songs don't come through here, they go straight to storage. */
const MAX_BODY = 4_500_000;

export default {
  async fetch(req: Request, env: Env, ctx: Ctx): Promise<Response> {
    const res = await answer(req, env, ctx);
    const out = new Response(res.body, res);
    out.headers.set("strict-transport-security", "max-age=63072000");
    out.headers.set("x-birds-version", env.CF_VERSION.id); // publish.mjs checks which version answered
    // What Vercel tells a browser when Next.js says nothing, or only something for a cache in between.
    if (/^$|s-maxage/.test(out.headers.get("cache-control") ?? "")) out.headers.set("cache-control", "public, max-age=0, must-revalidate");
    return out;
  },
};

async function answer(req: Request, env: Env, ctx: Ctx): Promise<Response> {
  const url = new URL(req.url);
  if (url.protocol === "http:" && url.hostname !== "localhost") return Response.redirect(url.href.replace("http:", "https:"), 308);
  if (url.hostname === "www.lesmith.me") return Response.redirect(`https://lesmith.me${url.pathname}${url.search}`, 308);
  if (url.hostname === "lesmith.me") return frontPage(req, url, env);

  const lacks = missing(env);
  if (lacks.length) {
    console.error(`not answering, missing: ${lacks.join(", ")}`);
    return new Response("Lucy's birds aren't set up here yet.", { status: 503, headers: { "cache-control": "no-store" } });
  }
  if (Number(req.headers.get("content-length")) > MAX_BODY) return Response.json({ error: "That's too big." }, { status: 413 });

  const headers = new Headers(req.headers);
  for (const name of [...headers.keys()]) if (INTERNAL.test(name)) headers.delete(name);
  // Whose tries with the passcode are counted. Only Cloudflare knows, so never what a visitor says.
  headers.set("x-real-ip", headers.get("cf-connecting-ip") ?? "unknown");
  headers.set("host", url.host);
  const inner = new Request(req, { headers, redirect: "manual" });
  // Drawing a new bird takes up to two minutes. It goes on when the phone is locked, as on Vercel.
  // A plain Worker gets 30 seconds for that, an object 15 minutes.
  if (url.pathname === "/api/add") return env.DRAWING.get(env.DRAWING.newUniqueId()).fetch(inner);
  return birds.fetch(inner, env, ctx);
}

export class Drawing extends DurableObject<Env> {
  fetch(req: Request): Promise<Response> { return birds.fetch(req, this.env, this.ctx); }
}

/** lessmith-site/, as Vercel serves it. `pnpm cf:build` puts it into this folder. */
async function frontPage(req: Request, url: URL, env: Env): Promise<Response> {
  if (/^\/index(\.html)?$/.test(url.pathname)) return Response.redirect(new URL(`/${url.search}`, url).href, 308);
  if (req.method !== "GET" && req.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
  const file = await env.ASSETS.fetch(new Request(new URL(`/lesmith.me${url.pathname === "/" ? "/index.html" : url.pathname}`, url), req));
  return file.status === 404 ? new Response("The page could not be found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } }) : file;
}
