// The Worker as it is published (same settings, same bundle), on Cloudflare's own runtime on this machine, against
// pretend services. Needs `pnpm cf:build` first.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { pretend, SECRETS } from "./pretend.mjs";

process.env.WRANGLER_SEND_METRICS = "false";
process.env.WRANGLER_LOG = "error";
const { createTestHarness } = await import("wrangler");
const root = fileURLToPath(new URL("../..", import.meta.url)), folder = mkdtempSync(join(tmpdir(), "birds-"));
const birds = "https://birds.lesmith.me", home = "https://lesmith.me";
let world, server, at;

async function start(secrets) {
  const one = createTestHarness({ root, workers: [{ configPath: join(root, "wrangler.jsonc"), prebuiltWorkerDir: folder, secrets }] });
  await one.listen();
  return one;
}
const asker = (one) => (url, init = {}) => one.getWorker().fetch(url, { redirect: "manual", ...init });
const post = (body, headers) => ({ method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const until = async (what, ms = 15_000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise((ok) => setTimeout(ok, 50))) if (await what()) return true; return false; };
const unlock = async (ip = "192.0.2.1") => (await at(`${birds}/api/unlock`, post({ passcode: SECRETS.GATE_PASSCODE }, { "cf-connecting-ip": ip }))).headers.get("set-cookie").split(";")[0];

before(async () => {
  const built = spawnSync("node_modules/.bin/wrangler", ["deploy", "--dry-run", "--outdir", folder], { cwd: root, encoding: "utf8" });
  assert.equal(built.status, 0, `the Worker doesn't build. Run pnpm cf:build first.\n${built.stdout}${built.stderr}`);
  globalThis.fetch = (input, init) => world.answer(new Request(input, init));
  server = await start(SECRETS);
  at = asker(server);
});
beforeEach(() => { world = pretend(); });
after(async () => {
  await Promise.race([server.close(), new Promise((ok) => setTimeout(ok, 10_000).unref())]);
  rmSync(folder, { recursive: true, force: true });
});

test("a stranger sees the birds, with the headers Vercel sends", async () => {
  const front = await at(`${birds}/`), page = await front.text();
  assert.equal(front.status, 200);
  for (const what of ["Golden-crowned Kinglet", "Blue Jay", `${birds}/opengraph-image`]) assert.ok(page.includes(what), what);
  assert.equal(front.headers.get("strict-transport-security"), "max-age=63072000");
  assert.match(front.headers.get("cache-control"), /no-store/);
  assert.ok(front.headers.get("x-birds-version"));
  // These two come without the Worker, so they are asked for at the server in front of it.
  const css = await server.fetch(birds + page.match(/\/_next\/static\/[^"'\\]+\.css/)[0]);
  assert.deepEqual([css.status, css.headers.get("cache-control")], [200, "public, max-age=31536000, immutable"]);
  const picture = await server.fetch(`${birds}/illustrations/regulus-satrapa.png`);
  assert.deepEqual([picture.status, picture.headers.get("content-type"), picture.headers.get("cache-control")], [200, "image/png", "public, max-age=0, must-revalidate"]);
  assert.deepEqual(Buffer.from(await picture.arrayBuffer()), readFileSync(join(root, "public/illustrations/regulus-satrapa.png")));
  for (const [path, status, says] of [["/unlock", 200, ""], ["/bird/blue-jay", 404, ""], ["/bird/cyanocitta-cristata", 200, "All about Cyanocitta_cristata."], ["/collage-masks.json", 200, ""], ["/manifest.webmanifest", 200, "Lucy"], ["/no-such-page", 404, ""]]) {
    const res = await at(birds + path), body = await res.text();
    assert.deepEqual([path, res.status, body.includes(says)], [path, status, true]);
    assert.doesNotMatch(res.headers.get("cache-control") ?? "", /s-maxage/, path);
  }
  world.broken = true;
  assert.match(await (await at(`${birds}/`)).text(), /load the birds right now/);
  assert.deepEqual(world.refused, []);
});

test("the gate is closed to strangers, whatever headers they send", async () => {
  const add = await at(`${birds}/add`);
  assert.deepEqual([add.status, new URL(add.headers.get("location"), birds).href], [307, `${birds}/unlock?next=%2Fadd`]);
  const tricks = [{}, { cookie: "lb_pass=9999999999999.abc" }, { "x-lb-key": "x" }, { "x-lb-key": SECRETS.GATE_PASSCODE }, { "x-middleware-subrequest": Array(5).fill("middleware").join(":") }, { "x-middleware-next": "1" }, { "x-opennext-initial-url": `${birds}/` }, { "x-forwarded-host": "localhost" }];
  for (const headers of tricks) {
    assert.equal((await at(`${birds}/add`, { headers })).status, 307, JSON.stringify(headers));
    assert.equal((await at(`${birds}/api/species`, { headers })).status, 401, JSON.stringify(headers));
    for (const path of ["/api/add", "/api/add/song", "/api/share", `/api/add?key=${SECRETS.GATE_LINK_KEY}`]) assert.equal((await at(birds + path, post({ sciName: "Pavo cristatus", comName: "x" }, headers))).status, 401, path + JSON.stringify(headers));
  }
  assert.equal((await at(`${birds}/api/unlock`, { method: "POST", headers: { "content-type": "application/json" }, body: "x".repeat(4_500_001) })).status, 413);
  assert.deepEqual([world.birds.length, world.drawn.length, world.tries.length], [2, 0, 0]);
});

test("the passcode opens it, and tries are counted by the address Cloudflare names", async () => {
  const wrong = await at(`${birds}/api/unlock`, post({ passcode: "111111" }, { "cf-connecting-ip": "192.0.2.7", "x-real-ip": "198.51.100.1", "x-forwarded-for": "198.51.100.2" }));
  assert.deepEqual([wrong.status, world.tries.map(({ ip, ok }) => [ip, ok])], [401, [["192.0.2.7", false]]]);
  const cookie = await unlock(), headers = { cookie };
  assert.equal((await at(`${birds}/add`, { headers })).status, 200);
  assert.equal((await (await at(`${birds}/api/species?q=jay`, { headers })).text()).includes("Blue Jay"), true);
  // Lucy's own link, and her iPhone Shortcut.
  const link = await at(`${birds}/add?key=${SECRETS.GATE_LINK_KEY}`);
  assert.deepEqual([link.status, new URL(link.headers.get("location"), birds).href], [307, `${birds}/add`]);
  assert.match(link.headers.get("set-cookie"), /^lb_pass=\d+\.[0-9a-f]{64};.*Secure; HttpOnly/i);
  const share = await at(`${birds}/api/share`, post({ text: "look https://merlinbirds.org/species/gockin" }, { "x-lb-key": SECRETS.GATE_LINK_KEY }));
  assert.deepEqual([share.status, (await share.json()).message], [200, "Golden-crowned Kinglet added to Lucy's birds"]);
});

const right = SECRETS.GATE_PASSCODE, elsewhere = (n) => `198.51.${n >> 8}.${n & 255}`;
const doors = {
  unlocking: { opens: 200, knock: (passcode, ip) => at(`${birds}/api/unlock`, post({ passcode }, { "cf-connecting-ip": ip })) },
  removing: { opens: 404, knock: (passcode, ip) => at(`${birds}/api/bird/no-such-bird`, { ...post({ passcode }, { "cf-connecting-ip": ip }), method: "DELETE" }) },
};
for (const [door, { opens, knock }] of Object.entries(doors)) test(`${door}: guessing the code gets nowhere, and doesn't lock anybody else out`, async () => {
  const net = door === "unlocking" ? "a" : "b", home = (n) => `2001:db8:1:${net}:${n.toString(16)}::1`; // one connection, many addresses
  for (let n = 0; n < 15; n++) assert.equal((await knock(right, home(n))).status, opens, "right codes don't use up tries");
  world.asked = [];
  const answers = Object.groupBy(await Promise.all(Array.from({ length: 1000 }, (_, n) => knock("111111", home(n)))), (r) => r.status);
  assert.deepEqual([answers[401]?.length <= 10, answers[401]?.length + answers[429]?.length], [true, 1000], JSON.stringify(Object.entries(answers).map(([k, v]) => [k, v.length])));
  assert.ok(world.asked.length <= 100, `the flood reached the database: ${world.asked.length} calls`);
  assert.match((await (await knock(right, home(1))).json()).error, /Wait an hour/);
  assert.equal((await knock(right, elsewhere(1))).status, opens);
});
test("another way of writing the address is counted too", async () => {
  for (const [i, [method, path]] of [["POST", "/api/%75nlock"], ["DELETE", "/api/%62ird/no-such-bird"], ["DELETE", "/%61pi/bird/no-such-bird"]].entries()) {
    const knock = () => at(birds + path, { ...post({ passcode: "111111" }, { "cf-connecting-ip": `2001:db8:1:c${i}::1` }), method });
    for (let n = 0; n < 10; n++) assert.equal((await knock()).status, 401, path);
    // The app would refuse too, but it asks the database first.
    world.asked = [];
    assert.deepEqual([path, (await knock()).status, world.asked], [path, 429, []]);
  }
});

test("many addresses are no way around it, and a right code and Lucy's link still open", async () => {
  const { knock } = doors.unlocking, looked = async (ips) => (await Promise.all(ips.map((ip) => knock("111111", ip)))).filter((r) => r.status === 401).length;
  const many = (n, ip) => Array.from({ length: n }, (_, i) => ip(i)), hex = (i) => i.toString(16);
  const opens = async (ip) => {
    for (const door of Object.values(doors)) assert.equal((await door.knock(right, ip)).status, door.opens, ip);
    assert.equal((await at(`${birds}/add?key=${SECRETS.GATE_LINK_KEY}`, { headers: { "cf-connecting-ip": "2001:db8:7:1::1" } })).headers.get("set-cookie")?.startsWith("lb_pass="), true);
  };
  // A whole /48, each guess from another /64 in it. Up to 100 on the whole site, some are counted already, then three.
  const first = await looked(many(1000, (i) => `2001:db8:7:${hex(i)}::1`));
  assert.ok(first <= 103, `${first} were looked at`);
  assert.equal(await looked(many(300, (i) => `2001:db8:7:${hex(5000 + i)}::1`)), 0);
  await opens("2001:db8:8:1::1"); await opens("192.0.2.200");
  // A whole /32, each guess from another /48 in it. Up to 300 on the whole site, then three.
  const second = await looked(many(1000, (i) => `2001:db9:${hex(i)}::1`));
  assert.ok(second <= 203, `${second} were looked at`);
  assert.equal(await looked(many(300, (i) => `2001:db9:${hex(5000 + i)}::1`)), 0);
  assert.equal(await looked(many(300, (i) => `198.18.${i % 250}.${i >> 2}`)), 3);
  await opens("2001:dba::1"); await opens("192.0.2.200");
  const late = await doors.removing.knock(right, "2001:db9:1::1");
  assert.deepEqual([late.status, /Wait a day/.test((await late.json()).error)], [429, true]);
});

test("a known bird is added at once, and its song goes straight to storage", async () => {
  const res = await at(`${birds}/api/add`, post({ sciName: "Regulus satrapa", comName: "x", withAudio: true }, { cookie: await unlock() })), said = await res.json();
  assert.deepEqual([res.status, said.comName, world.drawn.length], [200, "Golden-crowned Kinglet", 0]);
  assert.ok(said.signedUrl.startsWith(`${SECRETS.SUPABASE_URL}/storage/v1/object/upload/sign/recordings/1/`));
});

const drawing = () => sharp({ create: { width: 1024, height: 1024, channels: 3, background: "#fcfcfb" } }).composite([{ input: "public/illustrations/regulus-satrapa.png" }]).png().toBuffer();
const penguin = { sciName: "Spheniscus demersus", comName: "x" };

test("the Worker rounds a place too, whatever the phone sends", async () => {
  const fine = { lat: 12.34567, lon: -45.67891 };
  const res = await at(`${birds}/api/add`, post({ sciName: "Regulus satrapa", comName: "x", ...fine, place: "Old Quarter, Sampletown, Samplestate" }, { cookie: await unlock() }));
  assert.equal(res.status, 200);
  assert.deepEqual([world.birds[0].lat, world.birds[0].lon, world.birds[0].place], [12.3, -45.7, "Sampletown, Samplestate"]);
  // The map service isn't in this world, so the name falls back to the grid point.
  assert.deepEqual(await (await at(`${birds}/api/location?lat=${fine.lat}&lon=${fine.lon}`)).json(), { label: "12.3, -45.7" });
  assert.match(world.refused[0], /^https:\/\/nominatim\.openstreetmap\.org\/reverse\?format=jsonv2&lat=12\.3&lon=-45\.7&/);
});

test("a new bird is drawn twice, cut out and stored", async () => {
  world.drawing = await drawing();
  const res = await at(`${birds}/api/add`, post(penguin, { cookie: await unlock() }));
  assert.equal(res.status, 200, await res.text());
  assert.deepEqual(world.drawn.map((d) => d.map(([type]) => type)), Array(2).fill(Array(3).fill("image/png")));
  assert.ok(world.drawn[0].every(([, length]) => length > 10_000));
  for (const name of ["spheniscus-demersus.png", "spheniscus-demersus-2.png"]) {
    const { type, bytes } = world.stored.get(`illustrations/generated/${name}`), { format, width, height, channels } = await sharp(bytes).metadata();
    assert.deepEqual([type, format, channels, Math.max(width, height) <= 600], ["image/png", "png", 4, true]);
  }
  const { com_name, art_status, art_url, flight_art_url } = world.birds.at(-1);
  assert.deepEqual([com_name, art_status, art_url.endsWith("/spheniscus-demersus.png"), flight_art_url.endsWith("/spheniscus-demersus-2.png")], ["African Penguin", "ready", true, true]);
  assert.deepEqual(world.refused, []);
});

test("the drawing goes on when the phone is locked", async () => {
  // This runtime lets a plain Worker finish too. Only the real Cloudflare stops one 30 seconds after the phone is gone.
  world.drawing = await drawing(); world.drawingTakes = 4000;
  const stop = new AbortController(), asked = at(`${birds}/api/add`, { ...post(penguin, { cookie: await unlock() }), signal: stop.signal }).catch((e) => e.name);
  assert.ok(await until(() => world.drawn.length === 2));
  stop.abort();
  assert.equal(await asked, "AbortError");
  assert.ok(await until(() => world.birds.at(-1).art_status === "ready"), JSON.stringify(world.birds.at(-1)));
});

test("a drawing that fails leaves no half bird behind", async () => {
  const res = await at(`${birds}/api/add`, post(penguin, { cookie: await unlock() }));
  assert.deepEqual([res.status, world.birds.length], [502, 2]);
});

test("the share picture shows the birds, from the Worker's own files", async () => {
  const picture = async () => { const res = await at(`${birds}/opengraph-image`); return [res.status, res.headers.get("content-type"), Buffer.from(await res.arrayBuffer())]; };
  const [status, type, full] = await picture(), { width, height } = await sharp(full).metadata();
  assert.deepEqual([status, type, width, height], [200, "image/png", 1200, 630]);
  assert.ok(!world.asked.some((a) => a.includes("illustrations")), world.asked.join());
  world.birds = [];
  assert.ok(full.length > (await picture())[2].length + 50_000);
});

test("a bird's text is asked once, and removing one takes the passcode", async () => {
  const tray = async () => (await at(`${birds}/api/bird/regulus-satrapa`)).json(), wiki = () => world.asked.filter((a) => a.includes("wikipedia")).length;
  assert.equal((await tray()).description, "All about Regulus_satrapa.");
  assert.ok(await until(async () => { const before = wiki(); await tray(); return wiki() === before; }));
  const remove = (passcode) => at(`${birds}/api/bird/cyanocitta-cristata`, { ...post({ passcode }), method: "DELETE" });
  assert.deepEqual([(await remove("111111")).status, world.birds.length], [401, 2]);
  assert.deepEqual([(await remove(SECRETS.GATE_PASSCODE)).status, world.birds.length, world.removed], [200, 1, ["recordings/2/song"]]);
});

test("lesmith.me is the folder lessmith-site, as at Vercel", async () => {
  for (const [path, file, type] of [["/", "index.html", "text/html; charset=utf-8"], ["/styles.css", "styles.css", "text/css; charset=utf-8"], ["/assets/lucy.png", "assets/lucy.png", "image/png"], ["/assets/lucy-og.png?v=5", "assets/lucy-og.png", "image/png"]]) {
    const res = await at(home + path);
    assert.deepEqual([path, res.status, res.headers.get("content-type"), res.headers.get("cache-control"), res.headers.get("strict-transport-security")], [path, 200, type, "public, max-age=0, must-revalidate", "max-age=63072000"]);
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), readFileSync(join(root, "lessmith-site", file)), path);
  }
  for (const path of ["/index", "/index.html"]) assert.deepEqual([(await at(home + path)).status, (await at(home + path)).headers.get("location")], [308, `${home}/`]);
  for (const path of ["/vercel.json", "/add", "/no-such-page", "/api/species", "/lesmith.me/index.html"]) assert.equal((await at(home + path)).status, 404, path);
  for (const [from, to] of [["https://www.lesmith.me/a?b=c", `${home}/a?b=c`], ["http://lesmith.me/", `${home}/`], ["http://birds.lesmith.me/?bird=x", `${birds}/?bird=x`]]) assert.deepEqual([(await at(from)).status, (await at(from)).headers.get("location")], [308, to]);
});

test("without all its values it shows no birds, but the front page stays", async () => {
  const { GATE_SECRET: _, ...rest } = SECRETS, half = await start(rest);
  try {
    const res = await asker(half)(`${birds}/`);
    assert.deepEqual([res.status, !!res.headers.get("x-birds-version"), (await asker(half)(`${home}/`)).status], [503, true, 200]);
  } finally { await Promise.race([half.close(), new Promise((ok) => setTimeout(ok, 5000).unref())]); }
});
