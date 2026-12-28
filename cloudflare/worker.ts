// What Cloudflare runs: Lucy's birds as the adapter built them (.open-next), and Lucy's front page, lesmith.me.
import { DurableObject } from "cloudflare:workers";
import birds from "../.open-next/worker.js";
import { visitor } from "../lib/visitor";
import { missing } from "./needs.mjs";

type Fetcher = { fetch(req: Request | string): Promise<Response> };
type Ticket = [period: string, who: string][];
type Tries = { take(ip: string): Promise<{ ticket?: Ticket; words?: string }>; giveBack(ticket: Ticket): Promise<void> };
type Env = Record<string, string> & { ASSETS: Fetcher; CF_VERSION: { id: string }; DRAWING: { newUniqueId(): unknown; idFromName(name: string): unknown; get(id: unknown): Fetcher & Tries } };
type Ctx = { waitUntil(work: Promise<unknown>): void };

/** Headers Next.js and the adapter use among themselves. From a visitor they could only be an attempt to pass the gate. */
const INTERNAL = /^x-(middleware|opennext|open-next|invoke|matched-path|now-route|nextjs|next-|forwarded-)/i;
/** Vercel's own limit for a request. Songs don't come through here, they go straight to storage. */
const MAX_BODY = 4_500_000;
/**
 * Wrong codes. Normally a visitor has ten an hour. Nobody is ever locked out by what others typed: the more wrong ones there
 * were on the whole site that day (UTC), the fewer each visitor has, counted from zero, and the wider the block of addresses
 * that counts as one visitor. So somebody with thousands of addresses in one block gets three, and a right code from anywhere else opens.
 */
const STEPS = [{ from: 300, tries: 3, width: 2 }, { from: 100, tries: 3, width: 3 }, { from: 0, tries: 10, width: 4 }];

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
  const ip = headers.get("cf-connecting-ip") ?? "unknown";
  headers.set("x-real-ip", ip);
  headers.set("host", url.host);
  const inner = new Request(req, { headers, redirect: "manual" });
  // Drawing a new bird takes up to two minutes. It goes on when the phone is locked, as on Vercel.
  // A plain Worker gets 30 seconds for that, an object 15 minutes.
  const path = plain(url.pathname);
  if (path === "/api/add") return env.DRAWING.get(env.DRAWING.newUniqueId()).fetch(inner);
  const typesCode = (req.method === "POST" && path === "/api/unlock") || (req.method === "DELETE" && path.startsWith("/api/bird/"));
  return typesCode ? guess(inner, ip, env, ctx) : birds.fetch(inner, env, ctx);
}

/** The app also answers to "/api/%75nlock", so that has to count as "/api/unlock". */
function plain(path: string): string {
  try { return decodeURIComponent(path); } catch { return path; }
}

/**
 * The six-digit code, where it opens the site and where it removes a bird. A try is taken before the code is looked at, and
 * given back when it was right. The app counts as well (lib/tries.ts), but in the database, which other sites use too:
 * a flood of guesses ends here.
 */
async function guess(req: Request, ip: string, env: Env, ctx: Ctx): Promise<Response> {
  const no = (status: number, error: string) => Response.json({ error }, { status, headers: { "cache-control": "no-store" } });
  const tries = env.DRAWING.get(env.DRAWING.idFromName("tries"));
  const { ticket, words } = await tries.take(ip).catch(() => ({ ticket: undefined, words: undefined }));
  if (!ticket) return words ? no(429, words) : no(503, "Can't check that right now. Try again in a moment.");
  const res = await birds.fetch(req, env, ctx);
  if (res.status !== 401) await tries.giveBack(ticket).catch(() => console.error("a try wasn't given back"));
  return res;
}

/**
 * Two jobs, and never both in one object: a new one for each bird that is drawn, and the one named "tries", which counts.
 * They share a class because publishing uploads a version, and a version can't bring a new class along.
 */
export class Drawing extends DurableObject<Env> {
  fetch(req: Request): Promise<Response> { return birds.fetch(req, this.env, this.ctx); }

  /** One object, and nothing in here waits, so a thousand at once are counted one after the other. */
  take(ip: string): { ticket?: Ticket; words?: string } {
    const { sql } = this.ctx.storage, now = new Date().toISOString(), day = now.slice(0, 10), hour = now.slice(0, 13);
    sql.exec("CREATE TABLE IF NOT EXISTS tries (period TEXT, who TEXT, n INTEGER, PRIMARY KEY (period, who))");
    sql.exec("DELETE FROM tries WHERE period < ?", day); // nothing is kept longer than its day
    const used = (period: string, name: string) => Number(sql.exec("SELECT n FROM tries WHERE period = ? AND who = ?", period, name).toArray()[0]?.n ?? 0);
    const wrong = used(day, "everyone"), { from, tries, width } = STEPS.find((step) => wrong >= step.from)!;
    const mine: Ticket[number] = [from ? day : hour, `${visitor(ip, width)} from ${from}`];
    if (used(...mine) >= tries) return { words: `Too many tries. Wait ${from ? "a day" : "an hour"} and try again.` };
    const ticket: Ticket = [mine, [day, "everyone"]];
    for (const row of ticket) sql.exec("INSERT INTO tries VALUES (?, ?, 1) ON CONFLICT DO UPDATE SET n = n + 1", ...row);
    return { ticket };
  }

  giveBack(ticket: Ticket): void {
    for (const row of ticket) this.ctx.storage.sql.exec("UPDATE tries SET n = n - 1 WHERE period = ? AND who = ?", ...row);
  }
}

/** lessmith-site/, as Vercel serves it. `pnpm cf:build` puts it into this folder. */
async function frontPage(req: Request, url: URL, env: Env): Promise<Response> {
  if (/^\/index(\.html)?$/.test(url.pathname)) return Response.redirect(new URL(`/${url.search}`, url).href, 308);
  if (req.method !== "GET" && req.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
  const file = await env.ASSETS.fetch(new Request(new URL(`/lesmith.me${url.pathname === "/" ? "/index.html" : url.pathname}`, url), req));
  return file.status === 404 ? new Response("The page could not be found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } }) : file;
}
