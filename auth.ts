import { NextRequest } from "next/server";

export function verifyTeamPin(req: NextRequest): boolean {
  const expected = process.env.APP_ACCESS_PIN;
  if (!expected) return true;
  return (req.headers.get("x-team-pin") || "") === expected;
}
