// Guessing the six-digit code, where it opens the site and where it removes a bird.

import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { empty, world } from "./app.mjs";
import { visitor } from "../lib/visitor.ts";

const { POST } = await import("../app/api/unlock/route.ts");
const { DELETE } = await import("../app/api/bird/[sci]/route.ts");

const asks = (method, passcode, ip) =>
  new Request("https://birds.invalid/api", { method, body: JSON.stringify({ passcode }), headers: { "x-real-ip": ip, "x-forwarded-for": "203.0.113.9" } });
const doors = {
  unlocking: (code, ip) => POST(asks("POST", code, ip)),
  removing: (code, ip) => DELETE(asks("DELETE", code, ip), { params: Promise.resolve({ sci: "no-such-bird" }) }),
};
const right = "000000";
const opens = { unlocking: 200, removing: 404 }; // the code was right, and there is no such bird
const count = (answers) => Object.groupBy(answers, (a) => a.status);
const home = (n) => `2001:db8:1:2:${n.toString(16)}::1`; // one connection, many addresses
const elsewhere = (n) => `198.51.${n >> 8}.${n & 255}`;

beforeEach(empty);

for (const [door, knock] of Object.entries(doors)) {
  test(`${door}: a thousand wrong codes at once from one home, and ten at most are looked at`, async () => {
    const answers = count(await Promise.all(Array.from({ length: 1000 }, (_, n) => knock("111111", home(n)))));
    assert.ok((answers[401]?.length ?? 0) <= 10, `${answers[401]?.length} were looked at`);
    assert.equal((answers[401]?.length ?? 0) + answers[429].length, 1000);
    // Nobody else has to wait for that.
    assert.equal((await knock(right, elsewhere(1))).status, opens[door]);
  });

  test(`${door}: one after the other it's ten, then also the right code has to wait`, async () => {
    for (let n = 0; n < 10; n++) assert.equal((await knock("111111", home(n))).status, 401);
    const late = await knock(right, home(11));
    assert.equal(late.status, 429);
    assert.match((await late.json()).error, /Wait an hour/);
    for (const row of world.tables.unlock_attempts) row.created_at = new Date(Date.now() - 61 * 60_000).toISOString();
    assert.equal((await knock(right, home(11))).status, opens[door]);
  });

  test(`${door}: right codes don't use up tries`, async () => {
    for (let n = 0; n < 25; n++) assert.equal((await knock(right, home(n))).status, opens[door]);
  });

  test(`${door}: when the whole site is guessed at, a visitor has three, and a right code still opens`, async () => {
    const created_at = new Date(Date.now() - 5 * 3_600_000).toISOString();
    for (let n = 0; n < 100; n++) world.tables.unlock_attempts.push({ id: `old${n}`, ip: elsewhere(n), ok: false, created_at });
    assert.equal((await knock(right, home(1))).status, opens[door]);
    for (let n = 0; n < 3; n++) assert.equal((await knock("111111", home(n))).status, 401);
    const late = await knock(right, home(4));
    assert.equal(late.status, 429);
    assert.match((await late.json()).error, /Wait a day/);
  });

  test(`${door}: no code is looked at when tries can't be counted`, async () => {
    const said = console.error;
    console.error = () => {};
    world.database = async () => Response.json({ message: "down" }, { status: 500 });
    assert.equal((await knock(right, home(1))).status, 503);
    console.error = said;
  });
}

test("one home is one visitor", () => {
  assert.equal(visitor("2001:db8:1:2:3:4:5:6"), "2001:db8:1:2::/64");
  assert.equal(visitor("2001:0DB8:1:2::9"), "2001:db8:1:2::/64");
  assert.equal(visitor("2001:db8::9"), "2001:db8:0:0::/64");
  assert.equal(visitor("::1"), "0:0:0:0::/64");
  assert.equal(visitor("::ffff:192.0.2.1"), "192.0.2.1");
  assert.equal(visitor("192.0.2.1"), "192.0.2.1");
  assert.notEqual(visitor("2001:db8:1:3::9"), visitor("2001:db8:1:2::9"));
});
