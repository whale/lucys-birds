// Publishing, the moves of the addresses and the comparison of the DNS, with a pretend Cloudflare, Vercel and clock. No real address is touched.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { compare, HOVER, RECORDS } from "../dns.mjs";
import { TRIAL } from "../look.mjs";
import { publish, runner } from "../publish.mjs";
import { move } from "../switch.mjs";

const id = (n) => `${String(n).repeat(8)}-1111-4111-8111-${String(n).repeat(12)}`;
const file = (name) => readFileSync(new URL(`../../lessmith-site/${name}`, import.meta.url));
/** What a side shows a stranger. `broken` changes the answer to one path. */
function shows(url, headers = {}, broken = {}) {
  const { host, pathname } = new URL(url), at = pathname.replace(/^\/lesmith\.me/, "");
  const res = (status, type, body = "", to = "") => ({ status, type, to, body: Buffer.from(body), version: "", vercel: false, proxied: false, ...broken[pathname] });
  if (host === "www.lesmith.me") return res(308, "", "", "https://lesmith.me/");
  if (host === "lesmith.me" || pathname !== at) return res(200, "text/html", file(at === "/" || at === "/index.html" ? "index.html" : at.slice(1)));
  return {
    "/": () => res(200, "text/html", '<title>Lucy&#x27;s Birds</title><link href="/_next/static/a.css">'), "/_next/static/a.css": () => res(200, "text/css"), "/unlock": () => res(200, "text/html"),
    "/illustrations/regulus-satrapa.png": () => res(200, "image/png"), "/opengraph-image": () => res(200, "image/png"), "/api/bird/not-a-bird": () => res(404, "application/json"),
    "/add": () => (headers.cookie && broken.open ? res(200, "") : res(307, "", "", "/unlock?next=%2Fadd")), "/api/species": () => res(401, "application/json"),
  }[pathname]();
}
const byWorker = (url, headers, version, broken) => { const said = shows(url, headers, broken); return { ...said, proxied: true, version: /_next|illustrations/.test(url) ? "" : version }; };

// ---- publishing ----

/** `spread`: how long the earlier version still answers. `now(version)`: what is broken in it. */
async function publishing({ start = id(1), empty = false, moved = [], spread = 12, broken = () => ({}), refuse = [], meanwhile } = {}) {
  let live = start, at = 0, until = 0, was = start;
  const said = [], done = [], [old, fresh] = [start, id(2)];
  const wrangler = (args) => {
    const what = args.slice(0, 2).join(" "); done.push(what === "versions deploy" ? args[2] : what);
    if (refuse.includes(what) || refuse.includes(args[2])) return { ok: false, out: "", version: "", switched: false };
    if (what === "deployments status") return { ok: true, out: JSON.stringify({ versions: [{ version_id: live, percentage: 100 }] }) };
    if (what === "versions upload") { if (meanwhile) live = meanwhile; return { ok: true, version: fresh }; }
    was = live; live = args[2].split("@")[0]; until = at + spread * 1000;
    return { ok: true, switched: true };
  };
  const ask = async (url, headers) => {
    const version = at < until ? was : live, here = url.startsWith(TRIAL) || moved.some((host) => url.startsWith(`https://${host}/`));
    if (!here) return { ...shows(url, headers), vercel: true };
    if (empty && version === old) return { status: 503, type: "", to: "", body: Buffer.from(""), version, vercel: false, proxied: true };
    return byWorker(url, headers, version, broken(version));
  };
  const good = await publish({ wrangler, ask, say: (text) => said.push(text), wait: async (ms) => void (at += ms), commit: "abc" });
  return { good, live, done, said: said.join("\n"), old, fresh, seconds: at / 1000 };
}

test("publishing puts the new version on, also for the first time and where an address has moved", async () => {
  for (const what of [{}, { empty: true }, { spread: 60 }, { empty: true, spread: 200 }, { moved: ["www.lesmith.me", "birds.lesmith.me", "lesmith.me"] }]) {
    const r = await publishing(what);
    assert.deepEqual([r.good, r.live], [true, r.fresh], r.said);
    assert.match(r.said, what.moved ? /seen at .*workers\.dev, www\.lesmith\.me, birds\.lesmith\.me, lesmith\.me\./ : /seen at .*workers\.dev\./);
  }
});
test("a new version that isn't right goes, and the earlier one comes back", async () => {
  const wrong = { "/opengraph-image": { status: 500 }, "/": { status: 503, body: Buffer.from("Lucy's birds aren't set up here yet.") }, "/api/bird/not-a-bird": { status: 502 }, "/_next/static/a.css": { status: 404 }, "/lesmith.me/index.html": { body: Buffer.from("other") }, open: true };
  for (const [path, bad] of Object.entries(wrong)) for (const empty of [false, true]) {
    const r = await publishing({ empty, broken: (version) => (version === id(2) ? { [path]: bad } : {}) });
    assert.deepEqual([r.good, r.live, r.done.filter((d) => d.includes("@"))], [false, r.old, [`${r.fresh}@100%`, `${r.old}@100%`]], `${path}: ${r.said}`);
    assert.match(r.said, empty ? /empty Worker is back/ : /is back and works/);
    assert.ok(r.seconds < 180);
  }
});
test("nothing is published when something is wrong before, and nobody else's version is undone", async () => {
  for (const [what, says] of [[{ broken: () => ({ "/unlock": { status: 500 } }) }, /Before any change/], [{ refuse: ["deployments status"] }, /Check the key/], [{ refuse: ["versions upload"] }, /upload was refused/], [{ meanwhile: id(3) }, /Someone else/]]) {
    const r = await publishing(what);
    assert.deepEqual([r.good, r.done.some((d) => d.includes("@"))], [false, false], r.said);
    assert.match(r.said, says);
  }
  const r = await publishing({ refuse: [`${id(1)}@100%`], broken: (version) => (version === id(2) ? { "/unlock": { status: 500 } } : {}) });
  assert.match(r.said, /^NOT RIGHT.*Tried to put/);
});
test("the public log holds nothing Cloudflare said", async () => {
  const uuid = /[0-9a-f]{8}-[0-9a-f]{4}/;
  for (const what of [{}, { empty: true }, { broken: (version) => (version === id(2) ? { "/unlock": { status: 500 } } : {}) }, { meanwhile: id(3) }, { refuse: [`${id(1)}@100%`], broken: (version) => (version === id(2) ? { "/unlock": { status: 500 } } : {}) }]) assert.doesNotMatch((await publishing(what)).said, uuid);
  // A pretend Wrangler that says who the account belongs to, as the real one does when a key is refused.
  const folder = mkdtempSync(join(tmpdir(), "birds-")), command = join(folder, "wrangler");
  try {
    for (const [words, why] of [["Authentication error [code: 10000] for Jane Sample's Account (jane@sample.invalid)", /Cloudflare refused the key/], ["Something else about Jane Sample", /the log|log is public/]]) {
      writeFileSync(command, `#!/bin/sh\necho "${words}"; echo "${words}" >&2; exit 1\n`, { mode: 0o755 });
      const said = [], run = runner({ command, folder, say: (text) => said.push(text) })(["versions", "upload"]);
      assert.equal(run.ok, false); assert.match(said.join(), why); assert.doesNotMatch(said.join(), /Jane|sample|10000/i);
    }
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

// ---- the addresses ----

const [WWW, BIRDS, HOME] = ["www.lesmith.me", "birds.lesmith.me", "lesmith.me"];
/** `on`: what is on Cloudflare already. `spread`: seconds that everyone keeps the old address. `answer(proxied, nth)`: true, "refused" or "lost" (done, but no answer). */
async function moving({ to = "cloudflare", host = BIRDS, go = true, on = [WWW], zone = {}, records, spread = 30, route = true, certificate = true, trial = {}, real = {}, answer = () => true } = {}) {
  let now = 1e9, nth = 0;
  const dns = records ?? [...RECORDS.map((r, i) => ({ id: `r${i}`, ...r, proxied: on.includes(r.name) }))], used = Object.fromEntries(dns.map((r) => [r.name, [{ at: 0, proxied: r.proxied }]])), said = [], changes = [];
  const good = await move({
    to, host, go, say: (text) => said.push(text), wait: async (ms) => void (now += ms), clock: () => now,
    cloudflare: async (method, path, body) => {
      const yes = (result) => ({ ok: true, result, why: "200" });
      if (method === "GET" && path === "/zones?name=lesmith.me") return yes([{ id: "z", name: "lesmith.me", status: "active", type: "full", paused: false, ...zone }]);
      if (method === "GET" && path.startsWith("/zones/z/dns_records?")) return yes(structuredClone(dns.filter((r) => path.endsWith(`name=${r.name}`))));
      // It may do nothing else, and never touches the mail records.
      const one = dns.find((r) => path === `/zones/z/dns_records/${r.id}`);
      assert.deepEqual([method, one?.name, ["A", "CNAME"].includes(one?.type), Object.keys(body)], ["PATCH", host, true, ["proxied"]]);
      const says = answer(body.proxied, ++nth);
      if (says === "refused") return { ok: false, why: "403" };
      one.proxied = body.proxied; changes.push(body.proxied); used[host].push({ at: now + spread * 1000, proxied: body.proxied });
      return says === "lost" ? { ok: false, why: "no answer" } : yes(one);
    },
    ask: async (url, headers) => {
      if (url.startsWith(TRIAL)) return byWorker(url, headers, id(1), trial);
      const { host: at } = new URL(url), proxied = used[at].findLast((u) => u.at <= now).proxied;
      if (!proxied) { if (at === WWW) throw new Error("no certificate"); return { ...shows(url, headers), vercel: true }; }
      if (!certificate || !dns.find((r) => r.name === at).proxied) throw new Error("no certificate");
      return route ? byWorker(url, headers, id(1), at === host ? real : {}) : { ...shows(url, headers), vercel: true, proxied: true };
    },
  });
  return { good, changes, said: said.join("\n"), end: said.at(-1) };
}

test("each address moves with one change, and back with one", async () => {
  for (const spread of [0, 30, 300]) for (const host of [WWW, BIRDS, HOME]) {
    const there = await moving({ host, spread, on: host === WWW ? [] : [WWW] }), back = await moving({ to: "vercel", host, spread, on: [WWW, host] });
    assert.deepEqual([there.good, there.changes, back.good, back.changes], [true, [true], true, [false]], there.said + back.said);
    assert.match(there.end, /answers from Cloudflare/); assert.match(back.end, /answers from Vercel/);
  }
  const lost = await moving({ answer: () => "lost" });
  assert.deepEqual([lost.good, lost.changes], [true, [true]]);
  for (const what of [{}, { to: "vercel", on: [WWW, BIRDS] }]) { const r = await moving({ ...what, go: false }); assert.deepEqual([r.good, r.changes], [true, []]); assert.match(r.said, /^Would turn/); }
});
test("a move that isn't right goes back by itself, however often that takes", async () => {
  for (const bad of [{ route: false, host: WWW, on: [] }, { certificate: false, host: WWW, on: [] }, { real: { "/": { status: 503 } } }, { real: { open: true } }, { real: { "/opengraph-image": { status: 500 } } }, { host: HOME, real: { "/styles.css": { status: 404 } } }]) {
    for (const answer of [() => true, (proxied, nth) => proxied || nth > 20 || "refused"]) {
      const r = await moving({ ...bad, answer });
      assert.deepEqual([r.good, r.changes], [false, [true, false]], r.said);
      assert.match(r.end, /^Not moved.*is back at Vercel/);
    }
  }
  const never = await moving({ real: { "/": { status: 503 } }, answer: (proxied) => proxied || "refused" });
  assert.match(never.end, /^NOT RIGHT.*NEVER confirmed the way back.*visitors of birds\.lesmith\.me may still get.*Give it back again now/);
});
test("nothing changes when something isn't as expected", async () => {
  const all = RECORDS.map((r, i) => ({ id: `r${i}`, ...r, proxied: r.name === WWW })), other = (content) => all.map((r) => (r.name === BIRDS ? { ...r, content } : r));
  for (const bad of [{ zone: { status: "pending" } }, { zone: { paused: true } }, { zone: { name: "other.me" } }, { on: [] }, { route: false }, { trial: { "/unlock": { status: 503 } } }, { trial: { "/lesmith.me/index.html": { status: 404 } } },
    { records: other("elsewhere.example") }, { records: [...all, { ...all[1], id: "x" }] }, { records: all.filter((r) => r.name !== BIRDS) }, { answer: () => "refused" }, { to: "back" }, { host: "mail.lesmith.me" }]) {
    const r = await moving(bad);
    assert.deepEqual([r.good, r.changes], [false, []], JSON.stringify(bad));
    assert.match(r.said, /^Nothing was changed/, JSON.stringify(bad));
  }
});

// ---- the DNS ----

test("the name servers may only change when both sides say the same", async () => {
  const servers = ["ada.ns.cloudflare.com", "bob.ns.cloudflare.com"];
  /** A name server with these records: a name that has any doesn't get the one for "any other". */
  const server = (records) => (name, type) => { const own = records.filter((r) => r.name === name); return (own.length ? own : records.filter((r) => r.name.startsWith("*"))).filter((r) => r.type === type).map((r) => (r.type === "MX" ? `${r.priority} ${r.content}` : r.content)).sort(); };
  const hover = RECORDS.filter((r) => r.name !== WWW); // It has no record of its own there.
  const chief = (at) => (HOVER.includes(at) ? HOVER[0] : servers[0]); // Each side names its first server, also when the second is asked.
  const run = async (there, here = hover, inCharge = chief) => { const said = []; const good = await compare({ servers, say: (text) => said.push(text), ask: async (at, name, type) => { if (type === "SOA") return [inCharge(at)].filter(Boolean); const has = HOVER.includes(at) ? here : at === servers[0] ? RECORDS : there; if (!has) throw Object.assign(new Error(), { code: "ETIMEOUT" }); return server(has)(name, type); } }); return { good, said: said.join("\n") }; };
  const same = await run(RECORDS);
  assert.equal(same.good, true, same.said); assert.match(same.said, /^THE SAME/);
  for (const [gone, says] of RECORDS.filter((r) => r.name !== WWW).map((r) => [r, new RegExp(`Cloudflare \\(bob.*${r.type}: nothing`)])) {
    const r = await run(RECORDS.filter((x) => x !== gone));
    assert.equal(r.good, false); assert.match(r.said, /Hover is as in the list, Cloudflare isn't yet/); if (gone.name[0] !== "*" && gone.type !== "CNAME") assert.match(r.said, says);
  }
  const added = { type: "TXT", name: "_dmarc.lesmith.me", content: "v=dmarc1" };
  for (const [there, here] of [[RECORDS, [...hover, added]], [RECORDS, hover.filter((r) => r.type !== "MX")], [RECORDS, null]]) { const r = await run(there, here); assert.equal(r.good, false); assert.match(r.said, /Hover itself has something else/); }
  for (const there of [[...RECORDS, added], RECORDS.map((r) => (r.name === HOME && r.type === "A" ? { ...r, content: "104.16.0.1" } : r)), null]) assert.equal((await run(there)).good, false);
  // The network answers in the servers' place, with what is remembered from Hover, or from a server of its own. Everything would look right.
  for (const [inCharge, says] of [[() => HOVER[0], /^CAN'T TELL. Asked ada.*comes from ns1\.hover\.com/], [() => "ns.some-network.example", /^CAN'T TELL. Asked ns1\.hover\.com.*some-network/], [() => servers[0], /^CAN'T TELL. Asked ns1/], [(at) => (at === servers[1] ? HOVER[0] : chief(at)), /^CAN'T TELL. Asked bob/], [(at) => (at === servers[1] ? "" : chief(at)), /doesn't say who looks after lesmith\.me/]]) {
    const r = await run(RECORDS, hover, inCharge);
    assert.equal(r.good, false); assert.match(r.said, says); assert.doesNotMatch(r.said, /THE SAME/);
  }
});
