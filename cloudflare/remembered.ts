// What the site remembers of others: a bird's text from Wikipedia for a day, Merlin's names for a week
// (`next: { revalidate }` at each fetch). Kept in Cloudflare's own cache, so there is nothing to set up. On the
// workers.dev address that cache doesn't work, and then it asks again each time. Pages aren't kept: making them takes no time.
import type { defineCloudflareConfig } from "@opennextjs/cloudflare";

type IncrementalCache = Extract<NonNullable<Parameters<typeof defineCloudflareConfig>[0]>["incrementalCache"], { name: string; get: unknown }>;

const cache = () => (globalThis as unknown as { caches: { open(name: string): Promise<Cache> } }).caches.open("remembered");
const at = (key: string) => `https://remembered.invalid/${encodeURIComponent(key)}`;

const remembered: IncrementalCache = {
  name: "remembered",
  async get(key, kind) {
    if (kind !== "fetch") return null;
    const kept = await (await cache()).match(at(key)).catch(() => undefined);
    return kept ? ((await kept.json()) as Awaited<ReturnType<IncrementalCache["get"]>> as never) : null;
  },
  async set(key, value, kind) {
    const seconds = "revalidate" in value ? value.revalidate : 0;
    if (kind !== "fetch" || !seconds) return;
    const body = JSON.stringify({ value, lastModified: Date.now() });
    await (await cache()).put(at(key), new Response(body, { headers: { "cache-control": `max-age=${seconds}` } })).catch(() => {});
  },
  async delete() {},
};
export default remembered;
