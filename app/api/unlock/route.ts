import { NextResponse } from "next/server";
import { GATE_COOKIE, isCorrectPasscode, issueToken } from "@/lib/gate";
import { refuseTry } from "@/lib/tries";

export const runtime = "nodejs";

export async function POST(request: Request) {
  let passcode = "";
  try {
    passcode = String((await request.json()).passcode ?? "");
  } catch {
    return NextResponse.json(
      { error: "Expected a JSON body." },
      { status: 400 },
    );
  }

  const correct = isCorrectPasscode(passcode);
  const refused = await refuseTry(request, correct);
  if (refused) return refused;

  if (!correct) {
    return NextResponse.json(
      { error: "That's not the right code." },
      { status: 401 },
    );
  }

  const token = await issueToken();
  const response = NextResponse.json({ ok: true });
  response.cookies.set(GATE_COOKIE, token.value, {
    httpOnly: true, // JavaScript can't read it, so a script injection can't steal it
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: token.maxAge,
  });
  return response;
}
