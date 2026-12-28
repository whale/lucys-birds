// Lets Node run the app's own request handlers, with nothing real behind them:
// a pretend database, picture maker and map service, all in memory. Every name
// and place in the tests is made up.

import { registerHooks } from "node:module";

// The app's own import style, for Node: "@/lib/x" and JSON without a label.
const root = new URL("../", import.meta.url);
registerHooks({
  resolve(name, context, next) {
    if (name === "next/server") return next("next/server.js", context);
    const inLib = context.parentURL?.startsWith(new URL("lib/", root).href);
    const file = name.startsWith("@/")
      ? new URL(name.slice(2), root).href
      : name.startsWith("./") && inLib
        ? new URL(name, context.parentURL).href
        : null;
    if (!file) return next(name, context);
    return next(file.endsWith(".json") ? file : `${file}.ts`, context);
  },
  load(url, context, next) {
    if (!url.endsWith(".json")) return next(url, context);
    return next(url, { ...context, importAttributes: { type: "json" } });
  },
});

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

/** The part of Supabase's table API the app uses. Each call lands after a short, random wait. */
export function database(tables) {
  let ids = 1;
  return async (request, url) => {
    const name = url.pathname.split("/").at(-1);
    const prefer = request.headers.get("prefer") ?? "";
    const body = ["POST", "PATCH"].includes(request.method) ? await request.json() : null;
    await pause(Math.random() * 5);
    const fits = (row) =>
      [...url.searchParams].every(([column, value]) => {
        if (["select", "columns", "on_conflict"].includes(column)) return true;
        const [, how, want] = value.match(/^(eq|is|gt)\.(.*)$/s);
        const has = row[column] ?? null;
        return how === "gt" ? has > want : String(has) === want;
      });
    let rows = tables[name].filter(fits);
    if (request.method === "HEAD") return new Response(null, { headers: { "content-range": `*/${rows.length}` } });
    if (request.method === "PATCH") for (const row of rows) Object.assign(row, body);
    if (request.method === "DELETE") tables[name] = tables[name].filter((row) => !rows.includes(row));
    if (request.method === "POST") {
      const now = new Date().toISOString();
      const there = name === "birds" && tables.birds.find((row) => row.sci_name === body.sci_name);
      rows = there ? [] : [{ id: ids++, added_at: now, created_at: now, ...body }];
      tables[name].push(...rows);
    }
    if (request.method !== "GET" && !prefer.includes("return=representation")) return new Response(null, { status: 204 });
    const one = request.headers.get("accept")?.includes("pgrst.object");
    if (one && rows.length !== 1) return Response.json({ message: "not one row" }, { status: 406 });
    return Response.json(one ? rows[0] : rows);
  };
}

/** Everything the app can reach in a test. Set what it answers, look at what it was asked. */
export const world = { tables: {}, map: null, asked: null, draw: null };

process.env.SUPABASE_URL = "https://database.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "pretend";
process.env.GEMINI_API_KEY = "pretend";
process.env.GATE_SECRET = "pretend";
process.env.GATE_PASSCODE = "000000";

globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  if (url.hostname === "database.invalid") {
    if (url.pathname.startsWith("/rest/")) return world.database(request, url);
    return Response.json({ Key: "stored" });
  }
  if (url.hostname === "nominatim.openstreetmap.org") {
    world.asked = url;
    return world.map ? Response.json(world.map) : new Response("", { status: 500 });
  }
  if (url.hostname === "generativelanguage.googleapis.com") {
    const data = (await world.draw()).toString("base64");
    return Response.json({ candidates: [{ content: { parts: [{ inlineData: { data } }] } }] });
  }
  if (url.hostname === "birds.invalid") return new Response("a picture");
  throw new Error(`The test tried to reach ${url.hostname}`);
};

export function empty() {
  world.tables = { birds: [], unlock_attempts: [], bird_recordings: [] };
  world.database = database(world.tables);
}
