"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { AgentStep, PaperStatus } from "@/lib/types";

const POLL_MS = 2000;

const AGENT_LABEL: Record<string, string> = {
  system: "System",
  manager: "Manager",
  extractor: "Extractor",
  evidence_reviewer: "Evidence reviewer",
};

const AGENT_COLOR: Record<string, string> = {
  system: "bg-muted text-muted-foreground",
  manager: "bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-200",
  extractor: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  evidence_reviewer: "bg-purple-100 text-purple-900 dark:bg-purple-950 dark:text-purple-200",
};

// Only the most recent run is shown; a retry starts a new run.
function latestRun(steps: AgentStep[]): AgentStep[] {
  const last = steps[steps.length - 1];
  return last ? steps.filter((step) => step.run_id === last.run_id) : [];
}

function StatusDot({ status }: { status: AgentStep["status"] }) {
  if (status === "running") {
    return <span className="mt-1.5 h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-blue-500" aria-label="running" />;
  }
  return (
    <span
      className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${status === "ok" ? "bg-green-500" : "bg-red-500"}`}
      aria-label={status === "ok" ? "succeeded" : "failed"}
    />
  );
}

// The agent trace: one row per tool call from agent_steps. While the run is
// in progress it polls every 2 seconds, then reloads the page once the run
// ends so the finished review appears.
export function AgentTrace({
  paperId,
  initialSteps,
  initialStatus,
}: {
  paperId: string;
  initialSteps: AgentStep[];
  initialStatus: PaperStatus;
}) {
  const router = useRouter();
  const [steps, setSteps] = useState(initialSteps);
  const [status, setStatus] = useState(initialStatus);
  const active = status === "queued" || status === "running";

  // The server sends fresh props after a refresh (for example after Retry).
  useEffect(() => {
    setSteps(initialSteps);
    setStatus(initialStatus);
  }, [initialSteps, initialStatus]);

  useEffect(() => {
    if (!active) return;
    const supabase = createClient();
    let cancelled = false;

    const poll = async () => {
      const [stepsResult, paperResult] = await Promise.all([
        supabase
          .from("agent_steps")
          .select("id, run_id, agent, tool, status, summary, duration_ms, tokens, created_at")
          .eq("paper_id", paperId)
          .order("id")
          .returns<AgentStep[]>(),
        supabase.from("papers").select("status").eq("id", paperId).maybeSingle<{ status: PaperStatus }>(),
      ]);
      if (cancelled) return;
      if (stepsResult.data) setSteps(stepsResult.data);
      const nextStatus = paperResult.data?.status;
      if (nextStatus && nextStatus !== status) {
        setStatus(nextStatus);
        if (nextStatus !== "queued" && nextStatus !== "running") router.refresh();
      }
    };

    const timer = setInterval(poll, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [active, paperId, router, status]);

  const run = latestRun(steps);
  const totalTokens = run.reduce((sum, step) => sum + (step.tokens ?? 0), 0);
  const totalSeconds = run.reduce((sum, step) => sum + (step.duration_ms ?? 0), 0) / 1000;

  return (
    <section className="rounded-lg border p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold">Agent trace</h2>
        <p className="text-xs text-muted-foreground">
          {active
            ? "Live: updating every 2 seconds"
            : run.length > 0
              ? `${run.length} steps · ${totalSeconds.toFixed(0)} s · ${totalTokens.toLocaleString("en-US")} tokens`
              : ""}
        </p>
      </div>
      {run.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">
          {active ? "Waiting for the first step..." : "No run has started for this paper yet."}
        </p>
      ) : (
        <ol className="mt-4 flex flex-col gap-3">
          {run.map((step) => (
            <li key={step.id} className="flex gap-3 text-sm">
              <StatusDot status={step.status} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${AGENT_COLOR[step.agent] ?? AGENT_COLOR.system}`}>
                    {AGENT_LABEL[step.agent] ?? step.agent}
                  </span>
                  <code className="text-xs">{step.tool}</code>
                  <span className="text-xs text-muted-foreground">
                    {step.status === "running"
                      ? "running..."
                      : [
                          step.duration_ms != null ? `${(step.duration_ms / 1000).toFixed(1)} s` : null,
                          step.tokens ? `${step.tokens.toLocaleString("en-US")} tokens` : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                  </span>
                </div>
                {step.summary && step.status !== "running" && (
                  <p className={`mt-1 break-words ${step.status === "error" ? "text-red-600 dark:text-red-400" : "text-muted-foreground"}`}>
                    {step.summary}
                  </p>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
