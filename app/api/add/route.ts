import { NextResponse } from "next/server";
import { RECORDINGS_BUCKET, serviceClient } from "@/lib/supabase";
import { findSpecies } from "@/lib/species";
import { generateBirdArt } from "@/lib/generated-art";
import { coarsePlace, isExactSpot, onEarth, toGrid } from "@/lib/grid";

// Add a bird to the collection, and if a song came with it, hand back a
// one-time link to upload it straight to storage.
//
// The audio row is NOT created here — it's created by /api/add/song once the
// upload has actually landed. Creating it up front would leave rows pointing at
// files that never arrived, and the collage would offer a play button that
// plays nothing.

export const runtime = "nodejs";
export const maxDuration = 300;

type Body = {
  sciName?: string;
  comName?: string;
  withAudio?: boolean;
  lat?: number;
  lon?: number;
  place?: string;
};

export async function POST(request: Request) {
  let body: Body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Expected a JSON body." },
      { status: 400 },
    );
  }

  if (!body.sciName || !body.comName) {
    return NextResponse.json(
      { error: "Pick a bird from the list first." },
      { status: 400 },
    );
  }

  // Names come from our own species list, never from the request. The client
  // only chooses WHICH species; it doesn't get to supply the text. Anything
  // stored here is rendered on a public page, so trusting the body would let a
  // caller put arbitrary content in front of every visitor.
  const species = findSpecies(body.sciName);
  if (!species) {
    return NextResponse.json(
      { error: "That isn't a bird we know. Pick one from the list." },
      { status: 400 },
    );
  }

  // This page is public, so nothing finer than the 0.1-degree grid is stored.
  const located = body.lat != null || body.lon != null;
  if (located && !onEarth(body.lat, body.lon)) {
    return NextResponse.json(
      { error: "That location didn't come through right. You can name the town instead." },
      { status: 400 },
    );
  }
  const typed = typeof body.place === "string" ? body.place : "";
  if (isExactSpot(typed)) {
    return NextResponse.json(
      {
        error:
          "Just the town and state, please: an address or a map link would show everyone the exact spot.",
      },
      { status: 400 },
    );
  }
  const place = coarsePlace(typed);

  const supabase = serviceClient();
  const where = {
    ...(located
      ? { lat: toGrid(body.lat as number), lon: toGrid(body.lon as number) }
      : {}),
    ...(place ? { place } : {}),
  };

  // A bird is on the list once. The database decides who made it, also when two
  // ask at the same moment: only one of them gets the new row back.
  const { data: made, error: addError } = await supabase
    .from("birds")
    .upsert(
      {
        sci_name: species.sci,
        com_name: species.com,
        ...where,
        ...(species.art ? {} : { art_status: "generating" }),
      },
      { onConflict: "sci_name", ignoreDuplicates: true },
    )
    .select("id");
  const madeHere = Boolean(made?.length);

  // Adding it again is not an error — she may just be coming back to attach a
  // song. Only overwrite a location when one was actually supplied, so that
  // doesn't wipe where she found it.
  const row = "id, com_name, art_url, art_status, added_at";
  const { data: bird, error } = addError
    ? { data: null, error: addError }
    : !madeHere && Object.keys(where).length > 0
      ? await supabase.from("birds").update(where).eq("sci_name", species.sci).select(row).single()
      : await supabase.from("birds").select(row).eq("sci_name", species.sci).single();

  if (error || !bird) {
    console.error("bird upsert failed", error);
    return NextResponse.json(
      { error: "That didn't save. Check your signal and try again." },
      { status: 502 },
    );
  }

  // Somebody is having it drawn at this moment. A second drawing would only get
  // in the way of the first. After five minutes that one has given up.
  if (
    !madeHere &&
    !bird.art_url &&
    bird.art_status === "generating" &&
    Date.now() - Date.parse(bird.added_at) < 5 * 60_000
  ) {
    return NextResponse.json(
      { error: "That bird is being drawn right now. Give it two minutes, then look at the collection." },
      { status: 409 },
    );
  }

  // Bundled species already have their two illustrations. Anything else is
  // illustrated now, before the add is reported as complete, so the collection
  // never flashes the old feather-and-rules placeholder for a newly added bird.
  if (!species.art && !bird.art_url) {
    try {
      await generateBirdArt({
        birdId: bird.id,
        sciName: species.sci,
        comName: species.com,
        origin: new URL(request.url).origin,
      });
    } catch (cause) {
      console.error("bird illustration generation failed", cause);
      // If this request created the bird, keep the collection clean rather than
      // publishing a half-created record, unless somebody else has finished it
      // meanwhile. Existing rows remain so they can be repaired without losing
      // their location or recordings.
      if (madeHere) await supabase.from("birds").delete().eq("id", bird.id).is("art_url", null);
      return NextResponse.json(
        { error: cause instanceof Error ? cause.message : "The illustration could not be created." },
        { status: 502 },
      );
    }
  }

  if (!body.withAudio) {
    return NextResponse.json({ birdId: bird.id, comName: bird.com_name });
  }

  // Straight to storage: Vercel caps request bodies at 4.5 MB and a decent
  // recording goes past that.
  const storagePath = `${bird.id}/${crypto.randomUUID()}`;
  const { data: signed, error: signError } = await supabase.storage
    .from(RECORDINGS_BUCKET)
    .createSignedUploadUrl(storagePath);

  if (signError || !signed) {
    console.error("createSignedUploadUrl failed", signError);
    // The bird is saved; only the song failed. Say exactly that.
    return NextResponse.json(
      {
        birdId: bird.id,
        comName: bird.com_name,
        audioError: "The bird was added, but the song couldn't upload.",
      },
      { status: 200 },
    );
  }

  return NextResponse.json({
    birdId: bird.id,
    comName: bird.com_name,
    storagePath,
    signedUrl: signed.signedUrl,
  });
}
