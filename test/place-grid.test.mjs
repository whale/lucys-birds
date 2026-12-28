// Fails when a place finer than the 0.1-degree grid gets through. Runs the two
// real request handlers with a pretend database and a pretend map service, so
// nothing here reaches the live ones. Every place in this file is made up.
//
//   pnpm test        (Node 22.18 or newer)

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";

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

process.env.SUPABASE_URL = "https://database.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "pretend";

let stored; // what the add form's handler wrote to the database
let asked; // the link the map service was asked
let mapAnswer;
globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  if (url.hostname === "nominatim.openstreetmap.org") {
    asked = url;
    return mapAnswer ? Response.json(mapAnswer) : new Response("", { status: 500 });
  }
  if (url.hostname === "database.invalid" && request.method === "POST") {
    stored = await request.json();
    return Response.json({ id: "1", com_name: "Blue Jay", art_url: null });
  }
  if (url.hostname === "database.invalid" && request.method === "GET") return Response.json([]);
  throw new Error(`The test tried to reach ${url.hostname}`);
};

const { POST } = await import("../app/api/add/route.ts");
const { GET } = await import("../app/api/location/route.ts");

async function add(where) {
  stored = undefined;
  const response = await POST(
    new Request("https://birds.invalid/api/add", {
      method: "POST",
      body: JSON.stringify({ sciName: "Cyanocitta cristata", comName: "Blue Jay", ...where }),
    }),
  );
  assert.equal(response.status, 200);
  assert.ok(stored, "nothing was written");
  return stored;
}

async function nameOf(lat, lon) {
  asked = undefined;
  const response = await GET(new Request(`https://birds.invalid/api/location?lat=${lat}&lon=${lon}`));
  return (await response.json()).label;
}

test("coordinates are stored on the grid, whatever the phone sends", async () => {
  for (const [lat, lon, gridLat, gridLon] of [
    [12.34567, -45.67891, 12.3, -45.7],
    [-12.35, 45.649999, -12.3, 45.6],
    [12.3, -45.7, 12.3, -45.7],
    [0.04, -179.96, 0, -180],
  ]) {
    const row = await add({ lat, lon });
    assert.deepEqual([row.lat, row.lon], [gridLat, gridLon]);
  }
});

test("a place name is stored no finer than a town", async () => {
  for (const [typed, kept] of [
    ["12.34567, -45.67891", "12.3, -45.7"],
    ["12.34567 -45.67891", undefined],
    [`12°20'44.4"N 45°40'44.1"W`, undefined],
    ["N12 20.740, W45 40.735", undefined],
    ["87G8+2X Sampletown, Samplestate", "Sampletown, Samplestate"],
    ["https://maps.invalid/?q=12.34567,-45.67891", undefined],
    ["12 Example Street, Sampletown, Samplestate 01234, USA", "Sampletown, Samplestate"],
    ["12 Example Street", undefined],
    ["12 Example Place, Sampletown", "Sampletown"],
    ["Example Street Apt 2, Sampletown", "Sampletown"],
    ["Example Rd. NW, Sampletown", "Sampletown"],
    ["Old Quarter, Sampletown, Samplestate", "Sampletown, Samplestate"],
    ["Sampletown, Samplestate 01234-5678", "Sampletown, Samplestate"],
  ]) {
    assert.equal((await add({ place: typed })).place, kept, typed);
  }
});

test("ordinary names stay as she typed them", async () => {
  for (const name of ["Sampletown, Samplestate", "St. Sample, Samplestate", "Grandma’s house", "Grandma's place", "2nd Sample Pond", "Sample Pond 2"]) {
    assert.equal((await add({ place: name })).place, name);
  }
});

test("adding a bird again without a place leaves the old one alone", async () => {
  const row = await add({ place: "  " });
  assert.deepEqual(Object.keys(row).sort(), ["com_name", "sci_name"]);
});

test("the map service is only asked about a point on the grid", async () => {
  mapAnswer = { address: { town: "Sampletown", state: "Samplestate" } };
  assert.equal(await nameOf(12.34567, -45.67891), "Sampletown, Samplestate");
  assert.equal(asked.searchParams.get("lat"), "12.3");
  assert.equal(asked.searchParams.get("lon"), "-45.7");
});

test("a looked-up name is a town and state, never a street or neighbourhood", async () => {
  mapAnswer = {
    display_name: "12, Example Street, Old Quarter, Sampletown, Samplestate, 01234",
    address: { road: "Example Street", neighbourhood: "Old Quarter", suburb: "Old Quarter", city: "Sampletown", state: "Samplestate" },
  };
  assert.equal(await nameOf(12.34567, -45.67891), "Sampletown, Samplestate");
  mapAnswer = { display_name: mapAnswer.display_name, address: {} };
  assert.equal(await nameOf(12.34567, -45.67891), "12.3, -45.7");
  mapAnswer = null;
  assert.equal(await nameOf(12.34567, -45.67891), "12.3, -45.7");
});

test("the add page rounds before it sends", () => {
  const page = readFileSync(new URL("app/add/page.tsx", root), "utf8");
  const uses = page.match(/.*position\.coords\..*/g);
  assert.equal(uses.length, 2);
  for (const line of uses) assert.match(line, /toGrid\(position\.coords\.(latitude|longitude)\)/);
});
