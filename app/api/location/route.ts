import { NextResponse } from "next/server";
import { toGrid } from "@/lib/grid";

// Names the town nearest to a point on the 0.1-degree grid. The exact spot is
// rounded away before anything else happens, so neither the map service nor the
// name that comes back knows more than the grid does.

export async function GET(request: Request) {
  const url = new URL(request.url);
  const lat = toGrid(Number(url.searchParams.get("lat")));
  const lon = toGrid(Number(url.searchParams.get("lon")));

  if (!Number.isFinite(lat) || !Number.isFinite(lon))
    return NextResponse.json({ error: "Invalid location." }, { status: 400 });

  try {
    const response = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&zoom=14&addressdetails=1`,
      { headers: { "User-Agent": "LucysBirds/1.0" }, next: { revalidate: 86400 } },
    );
    if (!response.ok) throw new Error("Reverse geocoding failed");
    const data = await response.json();
    const address = data.address ?? {};
    const label = [
      address.city || address.town || address.village || address.county,
      address.state,
    ].filter(Boolean).filter((part, index, list) => list.indexOf(part) === index).join(", ");
    return NextResponse.json({ label: label || `${lat}, ${lon}` });
  } catch {
    return NextResponse.json({ label: `${lat}, ${lon}` });
  }
}
