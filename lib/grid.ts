// The 0.1-degree grid that every stored location sits on. CLAUDE.md says why.
// No imports, so the add page, the server and the test all use this same file.

/** Round one latitude or longitude to the grid. */
export function toGrid(degrees: number): number {
  return Math.round(degrees * 10) / 10;
}

const COUNTRY = /^(usa|u\.s\.a\.|us|u\.s\.|united states( of america)?)$/i;

// Several numbers and no words: degrees with minutes, however they're written.
const MINUTES = /^(?!.*[a-z]{2}).*\d[^\d.]+\d/i;

// "12 Sample Way": anything that starts with a house number.
const HOUSE = /^\d+[a-z]?\s+[a-z]/i;

// "Sample Road", "Sample Rd. NW", "Sample Road Apt 2". Something has to come
// before the road word, so the "St" of "St. Sample" doesn't count. "Place" and
// "Trail" aren't here: "Grandma's place" is a name, not an address.
const ROAD =
  /\S\s+(street|st|avenue|ave|road|rd|drive|dr|lane|ln|boulevard|blvd|court|ct|circle|cir|terrace|ter|parkway|pkwy|highway|hwy)\b\.?(\s+(n|s|e|w|ne|nw|se|sw)\b\.?)?(\s+(apt|unit|suite|#).*)?$/i;

/**
 * Make a place name say no more than the grid does: "Town, State".
 *
 * Exact coordinates are rounded. Links, map codes, street addresses and zip
 * codes are dropped, and so is anything in front of the town and state. A short
 * name of her own ("Grandma's house") stays as she typed it. Returns null when
 * nothing is left to store.
 */
export function coarsePlace(text: unknown): string | null {
  if (typeof text !== "string") return null;
  const parts = text
    .replace(/\b(https?:|geo:|www\.)\S*/gi, " ")
    .replace(/-?\d*\.\d{2,}/g, (n) => String(toGrid(Number(n))))
    // Google's short map codes, such as 87G8+2X.
    .replace(/\b[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]*/gi, " ")
    .replace(/\b\d{5}(-\d{4})?\b/g, " ")
    .split(/[,;\n]/)
    .map((part) => part.replace(/\s+/g, " ").trim())
    .filter((part) => part && ![COUNTRY, MINUTES, HOUSE, ROAD].some((not) => not.test(part)));
  return parts.slice(-2).join(", ").slice(0, 120).trim() || null;
}
