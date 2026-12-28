// Pretend versions of everything the birds talk to: Supabase, Gemini, Wikipedia and Merlin. All made up and in memory.
// Anything not listed here is refused, so a test can never reach a real service.
export const DB = "https://db.pretend.invalid";
/** Made up for the tests. */
export const SECRETS = {
  SUPABASE_URL: DB, SUPABASE_SERVICE_ROLE_KEY: "pretend-database-key", GEMINI_API_KEY: "pretend-gemini-key",
  GATE_SECRET: "pretend-secret", GATE_PASSCODE: "000000", GATE_LINK_KEY: "pretend-link-key-long-enough",
};
const json = (body, status = 200) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const bird = (id, sci_name, com_name) => ({ id, sci_name, com_name, added_at: "2026-01-02T00:00:00Z", lat: null, lon: null, place: null, art_url: null, flight_art_url: null, art_status: null });

export function pretend() {
  const world = {
    /** `drawing`: what Gemini sends back, and how long it takes. */
    drawing: null, drawingTakes: 0, blocked: new Set(), broken: false,
    birds: [bird(1, "Regulus satrapa", "Golden-crowned Kinglet"), bird(2, "Cyanocitta cristata", "Blue Jay")],
    recordings: [{ id: 1, bird_id: 2, storage_path: "2/song", duration_seconds: 5, created_at: "2026-01-03T00:00:00Z", is_primary: true }],
    tries: [], stored: new Map(), removed: [], drawn: [], asked: [], refused: [],
  };

  async function database(req, url) {
    if (world.broken) return json({ message: "down" }, 500);
    const table = url.pathname.split("/")[3], write = req.method !== "GET", schema = req.headers.get(write ? "content-profile" : "accept-profile");
    if (schema !== "lucys_birds") return json({ message: "wrong schema" }, 406);
    const body = write && req.method !== "DELETE" ? await req.json() : null, one = req.headers.get("accept")?.includes("pgrst.object");
    if (url.pathname.endsWith("/rpc/unlock_is_blocked")) return json(world.blocked.has(body.p_ip));
    if (table === "unlock_attempts") return world.tries.push(body), json(undefined, 201);
    const all = { birds: world.birds, collection: world.birds.map((b) => ({ ...b, audio_path: world.recordings.find((r) => r.bird_id === b.id)?.storage_path ?? null })), bird_recordings: world.recordings }[table];
    if (!all) return json({ message: `no table ${table}` }, 404);
    const rows = all.filter((row) => ["id", "sci_name", "bird_id"].every((c) => !url.searchParams.has(c) || `eq.${row[c]}` === url.searchParams.get(c)));
    if (req.method === "GET") return json(rows);
    if (req.method === "PATCH") return rows.forEach((row) => Object.assign(row, body)), json(undefined, 204);
    if (req.method === "DELETE") return (world.birds = world.birds.filter((b) => !rows.includes(b))), json(undefined, 204);
    let row = world.birds.find((b) => b.sci_name === body.sci_name);
    if (row) Object.assign(row, body); else world.birds.push(row = { ...bird(world.birds.length + 10), ...body });
    return json(one ? row : [row], 201);
  }

  async function storage(req, url) {
    const path = url.pathname.replace("/storage/v1/object/", "");
    if (req.method === "DELETE") return world.removed.push(...(await req.json()).prefixes.map((p) => `${path}/${p}`)), json([]);
    if (path.startsWith("upload/sign/")) return json({ url: `/object/${path}?token=pretend` });
    const type = req.headers.get("content-type");
    const body = type.startsWith("multipart/") ? [...(await req.formData()).values()].find((v) => typeof v !== "string") : await req.blob();
    world.stored.set(path, { type: type.startsWith("multipart/") ? body.type : type, bytes: Buffer.from(await body.arrayBuffer()) });
    return json({ Key: path });
  }

  world.answer = async (req) => {
    const url = new URL(req.url);
    world.asked.push(`${req.method} ${url.hostname}${url.pathname}`);
    if (url.origin === DB) {
      if (req.headers.get("apikey") !== SECRETS.SUPABASE_SERVICE_ROLE_KEY) return json({ message: "no key" }, 401);
      return url.pathname.startsWith("/rest/") ? database(req, url) : storage(req, url);
    }
    if (url.hostname === "generativelanguage.googleapis.com" && req.headers.get("x-goog-api-key") === SECRETS.GEMINI_API_KEY) {
      const [{ parts }] = (await req.json()).contents;
      world.drawn.push(parts.filter((p) => p.inlineData).map((p) => [p.inlineData.mimeType, p.inlineData.data.length]));
      await wait(world.drawingTakes);
      return world.drawing ? json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: world.drawing.toString("base64") } }] } }] }) : json({ error: "no" }, 500);
    }
    if (url.hostname === "en.wikipedia.org") return json({ extract: `All about ${decodeURIComponent(url.pathname.split("/").at(-1))}.` });
    if (url.href === "https://merlinbirds.org/species/gockin") return new Response('<title>Check out this bird - Golden-crowned Kinglet</title><div class="sciName">Regulus satrapa</div>');
    world.refused.push(req.url);
    return new Response("not in this world", { status: 599 });
  };
  return world;
}
