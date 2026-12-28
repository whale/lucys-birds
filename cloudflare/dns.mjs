// The DNS of lesmith.me as Hover has it (looked up 2026-12-28), and whether Cloudflare has the same.
// Before the name servers change at Hover, a chat on Whale's Mac runs this in this folder. It only asks, and needs no key:
//   node cloudflare/dns.mjs <the two name servers Cloudflare gave lesmith.me>
// It asks both sides' own servers, not what is remembered in between. "THE SAME" is the go for Hover, anything else is a stop.
// Some networks answer in a server's place. So each one first says who is in charge of the domain. If that isn't its own side, it's "CAN'T TELL".
import { Resolver } from "node:dns/promises";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Every record. All of them unproxied at Cloudflare, so that nothing changes with the name servers. */
export const RECORDS = [
  { type: "A", name: "lesmith.me", content: "76.76.21.21" },
  { type: "CNAME", name: "birds.lesmith.me", content: "cname.vercel-dns.com" },
  // Any other name, www too, leads to Vercel. www gets a record of its own at Cloudflare, because it moves first (switch.mjs).
  { type: "A", name: "*.lesmith.me", content: "76.76.21.21" },
  { type: "A", name: "www.lesmith.me", content: "76.76.21.21" },
  // Hover's mail. With both, mail to lesmith.me arrives as before. Without the MX it is lost from the first minute.
  { type: "MX", name: "lesmith.me", content: "mx.hover.com.cust.hostedemail.com", priority: 10 },
  { type: "CNAME", name: "mail.lesmith.me", content: "mail.hover.com.cust.hostedemail.com" },
];
export const HOVER = ["ns1.hover.com", "ns2.hover.com"];

const TYPES = ["A", "AAAA", "CNAME", "MX", "TXT", "CAA", "SRV"];
/** The names with a record, a made-up one for "any other", and the usual places of mail settings, should there be new ones since. */
const NAMES = [
  ...new Set(RECORDS.map(({ name }) => name.replace("*", "not-there-3f7a"))),
  ...["_dmarc", "default._domainkey", "dkim._domainkey", "mail._domainkey", "google._domainkey", "selector1._domainkey", "selector2._domainkey", "s1._domainkey", "s2._domainkey",
    "k1._domainkey", "autodiscover", "autoconfig", "webmail", "smtp", "imap", "pop", "ftp", "_autodiscover._tcp", "_imaps._tcp", "_submission._tcp"].map((name) => `${name}.lesmith.me`),
];

/** What RECORDS say a server answers. */
function planned(name, type) {
  const own = RECORDS.filter((r) => r.name === name), here = own.length ? own : RECORDS.filter((r) => r.name === "*.lesmith.me");
  return here.filter((r) => r.type === type).map((r) => (r.type === "MX" ? `${r.priority} ${r.content}` : r.content)).sort();
}

/** `ask(server, name, type)` answers a sorted list of texts, or throws when the server doesn't answer. */
export async function compare({ ask, servers, say }) {
  const wrong = [], sides = [["Hover", HOVER], ["Cloudflare", servers]];
  for (const [side, list] of sides) for (const server of list) {
    const [chief] = await ask(server, "lesmith.me", "SOA").catch(() => []);
    if (!list.includes(chief)) return say(`CAN'T TELL. Asked ${server}, and ${chief ? `the answer comes from ${chief}: this network answers in its place` : "it doesn't say who looks after lesmith.me"}. Don't change the name servers. ${chief ? "Run this on another network." : `Run this on another network. If it stays like this, ${side} doesn't have the domain.`}`), false;
  }
  // Where a name only leads on to another one, a server may add what is there. That isn't ours to compare.
  for (const name of NAMES) for (const type of planned(name, "CNAME").length ? ["CNAME"] : TYPES) {
    const should = planned(name, type).join(", ") || "nothing";
    for (const [side, list] of sides) for (const server of list) {
      const has = await ask(server, name, type).then((found) => found.join(", ") || "nothing", (error) => `no answer (${error.code ?? error.name})`);
      if (has !== should) wrong.push(`${side} (${server}) says for ${name} ${type}: ${has}. In the list: ${should}.`);
    }
  }
  const [hover, cloudflare] = ["Hover", "Cloudflare"].map((side) => wrong.filter((w) => w.startsWith(side)));
  for (const line of wrong) say(line);
  if (!wrong.length) say(`THE SAME, on all four servers, for ${NAMES.length} names. The name servers can change at Hover.`);
  else if (hover.length) say("NOT THE SAME. Hover itself has something else than the list. Settle that first: what Hover has counts. Don't change the name servers.");
  else if (cloudflare.length) say("NOT THE SAME. Hover is as in the list, Cloudflare isn't yet. Correct it there. Don't change the name servers.");
  return !wrong.length;
}

/** Asks one server itself. */
export async function askServer(server, name, type) {
  const resolver = new Resolver({ timeout: 5000, tries: 3 });
  resolver.setServers(await new Resolver().resolve4(server));
  try {
    if (type === "SOA") return [(await resolver.resolveSoa(name)).nsname.replace(/\.$/, "").toLowerCase()];
    const found = await resolver.resolve(name, type);
    return found.map((r) => (type === "MX" ? `${r.priority} ${r.exchange}` : type === "TXT" ? r.join("") : typeof r === "string" ? r : JSON.stringify(r)).replace(/\.$/, "").toLowerCase()).sort();
  } catch (error) {
    if (["ENODATA", "ENOTFOUND"].includes(error.code)) return [];
    throw error;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const servers = process.argv.slice(2).map((s) => s.toLowerCase().replace(/\.$/, "")), say = (text) => console.log(text);
  if (servers.length !== 2 || !servers.every((s) => /^[a-z]+\.ns\.cloudflare\.com$/.test(s))) { say("Give the two name servers Cloudflare shows for lesmith.me, like ada.ns.cloudflare.com."); process.exit(1); }
  process.exit((await compare({ ask: askServer, servers, say })) ? 0 : 1);
}
