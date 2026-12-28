import { NextResponse } from "next/server";
import { serviceClient } from "@/lib/supabase";
import { visitor } from "@/lib/visitor";

// Slows down guessing the six-digit code. Wrong ones count per visitor. When the
// whole site is being guessed at, everybody just gets fewer tries. There is no
// lock for all, so a right code still opens whatever strangers are doing.
const AN_HOUR = 10; //  wrong codes from one visitor
const ALARM = 100; //   wrong codes on the whole site in 24 hours. From then on
const A_DAY = 3; //     one visitor has this many in 24 hours

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/**
 * The caller's IP, taken from the header the host's proxy sets rather than the
 * one the client can write.
 *
 * `x-forwarded-for` is appended to by every hop, so its FIRST entry is whatever
 * the client claimed. `x-real-ip` is set by the host itself; the last
 * x-forwarded-for entry is the nearest trusted hop and is the fallback.
 */
function callerIp(request: Request): string {
  const real = request.headers.get("x-real-ip");
  if (real) return real.trim();
  const hops = request.headers.get("x-forwarded-for")?.split(",").map((hop) => hop.trim()).filter(Boolean);
  return hops?.at(-1) ?? "unknown";
}

/**
 * Count one try at the code. Returns the refusal, or null when the try counts
 * and its result may be told. Call it before telling anyone.
 *
 * Each try is written down as a wrong one first and counted after that, so a
 * thousand at the same moment all see each other and can't slip through.
 */
export async function refuseTry(request: Request, right: boolean): Promise<NextResponse | null> {
  const who = visitor(callerIp(request));
  const attempts = () => serviceClient().from("unlock_attempts");
  const wrong = async (within: number, ip?: string) => {
    const since = new Date(Date.now() - within).toISOString();
    const all = attempts().select("id", { count: "exact", head: true }).eq("ok", false).gt("created_at", since);
    const { count, error } = await (ip ? all.eq("ip", ip) : all);
    if (error || count === null) throw error ?? new Error("no count");
    return count;
  };

  try {
    const calm = (await wrong(DAY_MS)) < ALARM;
    const [within, most] = calm ? [HOUR_MS, AN_HOUR] : [DAY_MS, A_DAY];
    const tooMany = () =>
      NextResponse.json(
        { error: `Too many tries. Wait ${calm ? "an hour" : "a day"} and try again.` },
        { status: 429 },
      );
    if ((await wrong(within, who)) >= most) return tooMany();

    const { data: mine, error } = await attempts().insert({ ip: who, ok: false }).select("id").single();
    if (error) throw error;
    if ((await wrong(within, who)) > most) {
      // Not looked at, so it doesn't count either.
      await attempts().delete().eq("id", mine.id);
      return tooMany();
    }
    if (right) await attempts().update({ ok: true }).eq("id", mine.id);
    return null;
  } catch (cause) {
    // Fail closed. If we can't tell whether this is an attack, refusing is the
    // safe answer — the cost is Lucy retrying, not someone getting in.
    console.error("counting a try failed", cause);
    return NextResponse.json(
      { error: "Can't check that right now. Try again in a moment." },
      { status: 503 },
    );
  }
}
