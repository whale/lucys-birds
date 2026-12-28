/**
 * Whose wrong codes are counted together. One home or phone gets a whole block
 * of IPv6 addresses (a /64), so the block counts, not the single address.
 * `width` makes it wider: 3 is a /48 or the first three numbers of an old
 * address, 2 a /32 or the first two.
 */
export function visitor(ip: string, width = 4): string {
  const v4 = ip.match(/^(?:::ffff:)?(\d+\.\d+\.\d+\.\d+)$/i);
  if (v4 || !ip.includes(":")) {
    return v4 ? v4[1].split(".").slice(0, width).join(".") : ip;
  }
  const [start, end] = ip.toLowerCase().split("::");
  const groups = start.split(":").filter(Boolean);
  const after = end?.split(":").filter(Boolean) ?? [];
  // "::" stands for as many zeros as are missing.
  while (groups.length + after.length < 8) groups.push("0");
  return `${[...groups, ...after].slice(0, width).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/${width * 16}`;
}
