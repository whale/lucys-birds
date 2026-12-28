/**
 * One of the site's own files from public/. On Cloudflare straight from the
 * Worker, which has them. Anywhere else over HTTP from `origin`, because
 * public/ is not in a serverless function's bundle.
 */
export function ownFile(origin: string, path: string): Promise<Response> {
  const context = (globalThis as Record<symbol, unknown>)[Symbol.for("__cloudflare-context__")];
  const files = (context as { env?: { ASSETS?: { fetch: typeof fetch } } } | undefined)?.env?.ASSETS;
  return (files ?? globalThis).fetch(origin + path);
}
