// Moves one address to Cloudflare, or back to Vercel: "proxied" on or off for its one DNS record. The Mac program of
// whale/roundhouse runs it as "lucy-address", with a key that ends after an hour (docs/CLOUDFLARE.md, "The move"):
//   node cloudflare/switch.mjs cloudflare www.lesmith.me --go
//   node cloudflare/switch.mjs vercel birds.lesmith.me --go
// Without --go it only looks and says what it would do. With it, it looks at the result like a stranger, and a move to
// Cloudflare that isn't right goes back by itself. The key only has to manage DNS, and is never shown.
// The same way moved travel.whale.fyi on 2026-12-28 (whale/whale-travel, tools/switch.mjs).
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { RECORDS } from "./dns.mjs";
import { get, HOSTS, look } from "./look.mjs";

const ZONE = "lesmith.me", WWW = "www.lesmith.me";
/** Which side gave an answer. Pictures and styles come from Cloudflare without the Worker's word. */
const who = ({ path, version, vercel, proxied }) => vercel ? (proxied ? "Vercel by way of Cloudflare: the Worker has no route" : "vercel")
  : version || (proxied && /^\/(_next\/static|illustrations)\//.test(path)) ? "cloudflare" : "somebody else";

/**
 * `cloudflare(method, path, body)` answers { ok, result, why }, `ask(url, headers)` answers like `get` in look.mjs.
 * Every way out is said, and answers true or false.
 */
export async function move({ to, host, go, cloudflare, ask, say, wait, clock = Date.now }) {
  const stop = (text) => (say(`Nothing was changed. ${text}`), false), proxied = to === "cloudflare";
  if ((to !== "cloudflare" && to !== "vercel") || !Object.hasOwn(HOSTS, host)) return stop(`Say "cloudflare" or "vercel", and one of ${Object.keys(HOSTS).join(", ")}.`);

  const zones = await cloudflare("GET", `/zones?name=${ZONE}`), zone = zones.ok && zones.result.find(({ name }) => name === ZONE);
  if (!zone) return stop(`This key doesn't show ${ZONE} (${zones.why}).`);
  // Only then does "proxied" do anything, and is there a certificate.
  if (zone.status !== "active" || zone.paused || zone.type !== "full") return stop(`${ZONE} isn't active at Cloudflare yet (${zone.status}).`);
  const records = `/zones/${zone.id}/dns_records`, vercels = RECORDS.find((r) => r.name === host);
  const read = async () => { const all = await cloudflare("GET", `${records}?per_page=100&name=${host}`); return all.ok ? all.result.filter(({ name, type }) => name === host && ["A", "AAAA", "CNAME"].includes(type)) : []; };
  const [record, ...more] = await read();
  if (record?.type !== vercels.type || record.content !== vercels.content || more.length) return stop(`Cloudflare doesn't show exactly one address for ${host}, ${vercels.type} ${vercels.content}. Look at its DNS first.`);

  // Is it right for a stranger, and who answers? www has nothing to be right about at Vercel: it never worked there.
  const seen = async (at) => { const now = await look(ask, at); return { wrong: now.wrong, by: [...new Set(now.seen.map(who))] }; };
  const other = ({ wrong, by }, side) => wrong || (by.every((one) => one === side) ? "" : `the answer comes from ${by.join(" and ")}`);
  // Three good looks in a row from the right side. For five minutes, or a bit more, some still have the old address. On the
  // way to Cloudflare Vercel then answers: that is late, not wrong. On the way back there may be errors for as long, and
  // nothing better to do than wait. `first` comes before every look, and says what is still missing.
  const settled = async (side, minutes, first = async () => "") => {
    const end = clock() + minutes * 60_000;
    for (let good = 0, since = 0; ; await wait(5000)) {
      let late = side === "vercel", wrong = await first();
      if (!wrong && side === "vercel" && host === WWW) return "";
      try {
        const now = wrong ? null : await seen(host);
        wrong ||= other(now, side);
        late ||= !now.wrong && now.by.every((one) => one === "cloudflare" || one === "vercel");
      } catch (error) {
        wrong ||= `the address does not answer (${error.cause?.code ?? error.name})`;
        late ||= host === WWW; // Vercel never had a certificate for it. The Worker's is there as soon as the change is.
      }
      good = wrong ? 0 : good + 1;
      since = wrong && !late ? since || clock() : 0;
      if (good === 3) return "";
      // Wrong for a whole minute is wrong.
      if (clock() >= end || (since && clock() - since >= 60_000)) return wrong || "the address keeps changing its answer";
    }
  };
  // An answer can get lost, so what the record says afterwards counts.
  const turn = async (on, looks) => {
    const { why } = await cloudflare("PATCH", `${records}/${record.id}`, { proxied: on });
    let now;
    for (let tries = 0; !now && tries < looks; tries++) { if (tries) await wait(5000); now = (await read()).find(({ id }) => id === record.id); }
    return { done: now?.proxied === on, clear: !!now, why };
  };
  // The way back, as often as it takes: one refusal must not leave people on the wrong side. Answers what is wrong, or "".
  const toVercel = async () => {
    let missing = "yes";
    const wrong = await settled("vercel", 10, async () => {
      if (!missing) return "";
      const { done, why } = await turn(false, 1);
      if (!done && missing === "yes") say(`Cloudflare didn't confirm the way back (${why}). Trying again.`);
      return (missing = done ? "" : why);
    });
    return missing ? `Cloudflare NEVER confirmed the way back (${missing}), so visitors of ${host} may still get the Worker. Give it back again now, until it says "answers from Vercel" (docs/CLOUDFLARE.md, "Going back").`
      : wrong && `${host} is set back to Vercel, but ${wrong}. Look at it now.`;
  };

  if (proxied && !record.proxied) {
    const unready = other(await seen().catch(() => ({ wrong: "it does not answer" })), "cloudflare");
    if (unready) return stop(`The Worker isn't ready at its trial address: ${unready}.`);
    // It shows that the certificate, the route and the domain's own rules are right, before an address moves that people use.
    const shown = host === WWW ? "" : other(await seen(WWW).catch(() => ({ wrong: "it does not answer" })), "cloudflare");
    if (shown) return stop(`${WWW} comes first, and has to answer from Cloudflare: ${shown}.`);
  }
  if (record.proxied !== proxied && !go) return say(`Would turn "proxied" ${proxied ? "on" : "off"} for ${host}. To do it, add --go.`), true;
  if (!proxied) {
    const wrong = record.proxied ? await toVercel() : await settled("vercel", 10);
    return say(wrong ? `NOT RIGHT: ${wrong}` : `${host} answers from Vercel${host === WWW ? ", where it never worked" : ", and a stranger sees what they should"}.`), !wrong;
  }
  let wrong = "";
  if (!record.proxied) {
    const { done, clear, why } = await turn(true, 4);
    if (clear && !done) return stop(`Cloudflare refused (${why}).`);
    if (!clear) wrong = `Cloudflare gave no clear answer (${why})`;
  }
  // Seven minutes, so that a move that isn't right is on its way back well before ten.
  wrong ||= await settled("cloudflare", 7);
  if (!wrong) return say(`${host} answers from Cloudflare, and a stranger sees what they should.`), true;
  // Go back only from a move this run made.
  if (record.proxied) return say(`NOT RIGHT: ${wrong}. Look at ${host} now.`), false;
  say(`This isn't right: ${wrong}. Going back to Vercel.`);
  const after = await toVercel();
  say(after ? `NOT RIGHT: ${wrong}. ${after}` : `Not moved: ${wrong}. ${host} is back at Vercel.`);
  return false;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [to, host, ...rest] = process.argv.slice(2), key = process.env.CLOUDFLARE_API_TOKEN, say = (text) => console.log(text);
  if (!key) { say("Nothing was changed. There is no Cloudflare key here. See docs/CLOUDFLARE.md."); process.exit(1); }
  const cloudflare = async (method, path, body) => {
    try {
      const res = await fetch(`https://api.cloudflare.com/client/v4${path}`, { method, headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: body && JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(20_000) });
      const answer = await res.json().catch(() => ({}));
      return { ok: res.ok && answer.success === true, result: answer.result, why: [res.status, ...(answer.errors ?? []).map((e) => `code ${Number(e.code)}`)].join(", ") };
    } catch { return { ok: false, why: "no answer" }; }
  };
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  process.exit((await move({ to, host, go: rest.includes("--go"), cloudflare, ask: get, say, wait })) ? 0 : 1);
}
