// A new bird added again while its first drawing still runs.

import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import sharp from "sharp";
import { empty, world } from "./app.mjs";

const { POST } = await import("../app/api/add/route.ts");
const { findSpecies } = await import("../lib/species.ts");

const bird = "Pygoscelis adeliae";
assert.equal(findSpecies(bird).art, false, "the test needs a bird without a picture of its own");
const picture = await sharp({ create: { width: 40, height: 40, channels: 3, background: "#fcfcfb" } })
  .composite([{ input: { create: { width: 10, height: 10, channels: 3, background: "#223344" } }, left: 15, top: 15 }])
  .png()
  .toBuffer();
const add = () =>
  POST(new Request("https://birds.invalid/api/add", { method: "POST", body: JSON.stringify({ sciName: bird, comName: "x" }) }));
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const slow = (then) => async () => (await pause(150), then());
const fails = () => { throw new Error("no picture today"); };

beforeEach(() => {
  empty();
  console.error = () => {}; // the app says each failure, and these are meant to fail
});

test("many at the same moment: one has it drawn, the others are told to wait", async () => {
  let drawn = 0;
  world.draw = slow(() => (drawn++, picture));
  const answers = await Promise.all(Array.from({ length: 8 }, add));
  assert.deepEqual(answers.map((a) => a.status).sort(), [200, ...Array(7).fill(409)]);
  assert.equal(drawn, 2); // perched and in flight
  assert.equal(world.tables.birds.length, 1);
  assert.equal(world.tables.birds[0].art_status, "ready");
});

test("the run that made a bird takes it back when its drawing fails", async () => {
  world.draw = slow(fails);
  assert.equal((await add()).status, 502);
  assert.deepEqual(world.tables.birds, []);
});

test("but not once somebody else has finished it", async () => {
  world.draw = slow(fails);
  const first = add();
  await pause(60);
  // As if the first had been at it for longer than anyone waits.
  world.tables.birds[0].added_at = new Date(Date.now() - 10 * 60_000).toISOString();
  world.draw = async () => picture;
  assert.equal((await add()).status, 200);
  assert.equal((await first).status, 502);
  assert.equal(world.tables.birds.length, 1);
  assert.ok(world.tables.birds[0].art_url);
  assert.equal(world.tables.birds[0].art_status, "ready");
});

test("a run that only came back to a bird never takes it away", async () => {
  world.draw = async () => picture;
  world.tables.birds.push({ id: 7, sci_name: bird, com_name: "x", art_url: null, art_status: "failed", added_at: "2026-01-02T00:00:00Z" });
  world.draw = slow(fails);
  assert.equal((await add()).status, 502);
  assert.equal(world.tables.birds.length, 1);
});
