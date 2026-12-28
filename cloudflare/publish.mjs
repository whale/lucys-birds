// Puts the build on Cloudflare (.github/workflows/publish.yml): uploads it as a new version, switches it on, looks at the
// sites like a stranger, and puts the earlier version back if anything is wrong. It never moves an address.
// The key it runs with opens this one Worker and nothing else. The log is public, so nothing Cloudflare or Wrangler says goes
// into it, not even a refusal: that can hold the account's name. Only this file's own words do.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { get, HOSTS, look, TRIAL } from "./look.mjs";

const versionId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** The one version live now, from `wrangler deployments status --json`. */
export function liveVersion(json) {
  const versions = JSON.parse(json)?.versions, only = Array.isArray(versions) && versions.length === 1 ? versions[0] : null;
  return only?.percentage === 100 && versionId.test(only.version_id) ? only.version_id : "";
}

/** Before the first publish the Worker is empty: it answers 503 everywhere, and says its version. */
async function lookEmpty(ask) {
  const page = await ask(TRIAL + "/");
  return { wrong: page.status === 503 && page.version ? "" : `the empty Worker doesn't answer (${page.status})`, seen: [page] };
}

export async function publish({ wrangler, ask, say, wait, commit }) {
  const stop = (text) => (say(text), false);
  const live = () => { try { const status = wrangler(["deployments", "status", "--json"]); return status.ok ? liveVersion(status.out) : ""; } catch { return ""; } };
  // Only Wrangler's own report counts: it can exit as if all went well after being stopped.
  const on = (id, why) => { const run = wrangler(["versions", "deploy", `${id}@100%`, "--yes", "--message", why]); return run.ok && run.switched; };

  // The trial address, and each real one that is on Cloudflare by now.
  const moved = [];
  for (const host of Object.keys(HOSTS)) if ((await ask(`https://${host}/`).catch(() => null))?.version) moved.push(host);
  const everywhere = async () => {
    const seen = [];
    for (const host of [undefined, ...moved]) {
      const one = await look(ask, host);
      seen.push(...one.seen);
      if (one.wrong) return { wrong: `${one.wrong}, at ${host ?? "the trial address"}`, seen };
    }
    return { wrong: "", seen };
  };
  /**
   * Three good looks in a row, all answered by a version `from` accepts: a change takes a moment to reach everywhere, and
   * until then the earlier version answers. That is late, not wrong. With `hurry`, four wrong looks in a row are enough.
   * Pictures and styles come without a version, and so do Cloudflare's own errors. Those count as the new one's.
   */
  const settled = async (from, { hurry = false, see = everywhere, tries = 24 } = {}) => {
    let wrong = "";
    for (let good = 0, bad = 0, n = 0; n < tries; n++) {
      if (n) await wait(5000);
      let late = false;
      try {
        const now = await see(ask);
        late = now.seen.some(({ version }) => version && !from(version));
        wrong = late ? "another version is still answering" : now.wrong;
      } catch (error) { wrong = `an address does not answer (${error.cause?.code ?? error.name})`; }
      good = wrong ? 0 : good + 1;
      bad = late ? bad : wrong ? bad + 1 : 0;
      if (good === 3) return "";
      if (hurry && bad === 4) return wrong;
    }
    return wrong || "the answer keeps changing";
  };

  // If this machine can't see the sites now, it couldn't check a new version either.
  const first = await lookEmpty(ask).then(({ wrong }) => !wrong, () => false);
  const early = first ? "" : await settled(() => true, { hurry: true });
  if (early) return stop(`Not published. Before any change, ${early}. If it is broken right now, go back first (docs/CLOUDFLARE.md).`);
  const before = live();
  if (!before) return stop("Not published. Couldn't read which version is live. Check the key.");
  const upload = wrangler(["versions", "upload", "--message", commit]), fresh = upload.version;
  if (!upload.ok || !versionId.test(fresh)) return stop("Not published. The upload was refused. The live version is unchanged.");
  if (live() !== before) return stop("Not published. Someone else changed the live version meanwhile. Run this again.");
  // A first version takes longer to reach everywhere.
  const wrong = on(fresh, commit) ? await settled((version) => version === fresh, { hurry: true, tries: first ? 60 : 24 }) : "Cloudflare didn't confirm the switch";
  if (!wrong) return say(`Live from ${commit}, seen at ${[TRIAL.slice(8), ...moved].join(", ")}. Before it: ${first ? "the empty Worker" : "an earlier version"}.`), true;
  const now = live();
  if (now && now !== fresh && now !== before) return stop(`NOT RIGHT: ${wrong}. Someone else switched to another version meanwhile, so it was left alone.`);
  const back = on(before, "Back to the earlier version"), after = await settled((version) => version !== fresh, { see: first ? lookEmpty : everywhere });
  if (after || (!back && live() !== before)) return stop(`NOT RIGHT: ${wrong}. Tried to put the earlier version back, but ${after || "Cloudflare didn't confirm that either"}. Look at it now.`);
  return stop(`Not published: ${wrong}. ${first ? "The empty Worker is back." : "The earlier version is back and works."}`);
}

/** Runs Wrangler, reads its report, and never passes on what it says. */
export function runner({ command, folder, say }) {
  let runs = 0;
  return (args) => {
    const report = join(folder, `${runs++}.ndjson`);
    const run = spawnSync(command, args, {
      encoding: "utf8", timeout: 600_000, maxBuffer: 1e8,
      env: { ...process.env, WRANGLER_OUTPUT_FILE_PATH: report, WRANGLER_SEND_METRICS: "false", WRANGLER_HIDE_BANNER: "true", NO_COLOR: "1", CI: "1" },
    });
    const ok = run.status === 0 && !run.error;
    if (!ok) {
      const why = run.error ? "it didn't start, or took longer than ten minutes" : /\b(10000|9109)\b|authentication|unauthori[sz]ed/i.test(run.stdout + run.stderr) ? "Cloudflare refused the key" : "the reason isn't shown here, because this log is public";
      say(`wrangler ${args.slice(0, 2).join(" ")} failed: ${why}.`);
    }
    let version = "", switched = false;
    try {
      for (const line of readFileSync(report, "utf8").trim().split("\n")) {
        const entry = JSON.parse(line);
        if (entry.type === "version-upload") version = entry.version_id;
        if (entry.type === "version-deploy") switched = true;
      }
    } catch { /* no report: nothing happened that counts */ }
    return { ok, out: run.stdout, version, switched };
  };
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const say = (text) => console.log(text), wait = (ms) => new Promise((done) => setTimeout(done, ms));
  if (!process.env.CLOUDFLARE_API_TOKEN) {
    say("::notice::Nothing was published: the key for this Worker is not in GitHub yet. See docs/CLOUDFLARE.md.");
    process.exit(0);
  }
  const folder = mkdtempSync(join(tmpdir(), "birds-"));
  const wrangler = runner({ command: "node_modules/.bin/wrangler", folder, say });
  const good = await publish({ wrangler, ask: get, say, wait, commit: (process.env.GITHUB_SHA ?? "an unnamed commit").slice(0, 12) });
  rmSync(folder, { recursive: true, force: true });
  process.exit(good ? 0 : 1);
}
