// The 0.1-degree grid that every stored location sits on. CLAUDE.md says why.
// No imports, so the add page, the server and the test all use this same file.

/** Round one latitude or longitude to the grid. */
export function toGrid(degrees: number): number {
  return Math.round(degrees * 10) / 10;
}

export function onEarth(lat: unknown, lon: unknown): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    Math.abs(lat as number) <= 90 &&
    Math.abs(lon as number) <= 180
  );
}

const LINK = /\/\/|\bwww\.|\w\.[a-z]{2,}[/?]/i;
// Degrees with minutes, or a map code such as 87G8+2X.
const MAP_CODE = /\d\s*°\s*\d|\d\s+\d+[\s.]+\d|\b[2-9CFGHJMPQRVWX]{4,8}\+/i;
const NUMBER = /\b\d+[a-z]?\b/i;
const NUMBER_FIRST = /^\d+[a-z]?\s+[a-z]/i;
const STREET =
  /\b(street|st|avenue|ave|road|rd|drive|dr|lane|ln|boulevard|blvd|court|ct|circle|cir|terrace|ter|place|pl|way|trail|trl|parkway|pkwy|highway|hwy)\b/i;
const COUNTRY = /^(usa|u\.s\.a\.|us|u\.s\.|united states( of america)?)$/i;

/** The parts between the commas, without zip codes and the country. */
function partsOf(text: string): string[] {
  return text
    .split(/[,;\n]/)
    .map((part) => part.replace(/\s+/g, " ").trim())
    .map((part) => part.replace(/(^| )\d{5}(-\d{4})?$/, "").trim())
    .filter((part) => part && !COUNTRY.test(part));
}

/** A link, a map code or a street address: these name one exact spot. */
export function isExactSpot(place: string): boolean {
  return (
    LINK.test(place) ||
    MAP_CODE.test(place) ||
    partsOf(place).some(
      (part) => NUMBER_FIRST.test(part) || (NUMBER.test(part) && STREET.test(part)),
    )
  );
}

/**
 * Make a typed place say no more than "Town, State": exact coordinates are
 * rounded, and anything in front of the town and state goes. A short name of
 * her own ("Grandma's house") stays. Null when nothing is left to store.
 */
export function coarsePlace(place: string): string | null {
  const rounded = place.replace(/-?\d*\.\d{2,}/g, (n) => String(toGrid(Number(n))));
  return partsOf(rounded).slice(-2).join(", ").slice(0, 120).trim() || null;
}
