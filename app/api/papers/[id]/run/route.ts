import { after, NextResponse } from "next/server";
import { startReviewRun } from "@/lib/agents/run";
import { getUserClient } from "@/lib/supabase/user";

// An agent run takes one to three minutes. 300 seconds is the maximum on the
// Vercel Hobby plan (checked in the Vercel Functions limits docs, 2026-12-12).
export const maxDuration = 300;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// POST /api/papers/<id>/run starts a review run for one of the signed-in
// user's papers. It answers as soon as the run is claimed; the agents keep
// working after the response, and progress is written to agent_steps.
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const { userId } = await getUserClient();
  if (!userId) {
    return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  }
  if (!UUID.test(id)) {
    return NextResponse.json({ error: "Invalid paper id." }, { status: 400 });
  }

  const started = await startReviewRun(id, userId);
  if (!started.ok) {
    return NextResponse.json({ error: started.error }, { status: started.status });
  }

  after(started.run);
  return NextResponse.json({ run_id: started.runId }, { status: 202 });
}
