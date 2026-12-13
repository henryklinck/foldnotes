"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { saveNote, setReadStatus } from "@/app/papers/actions";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { READ_LABEL } from "@/lib/labels";
import type { ReadStatus } from "@/lib/types";

const READ_STATUSES: ReadStatus[] = ["to_read", "read", "skip"];

// Read status buttons and the personal note.
export function PaperControls({
  paperId,
  readStatus,
  note,
}: {
  paperId: string;
  readStatus: ReadStatus;
  note: string;
}) {
  const [current, setCurrent] = useState(readStatus);
  const [text, setText] = useState(note);
  const [message, setMessage] = useState<{ error?: string; success?: string }>({});
  const [pending, startTransition] = useTransition();

  const changeStatus = (next: ReadStatus) => {
    const previous = current;
    setCurrent(next);
    setMessage({});
    startTransition(async () => {
      const result = await setReadStatus(paperId, next);
      if (result.error) {
        setCurrent(previous);
        setMessage({ error: result.error });
      }
    });
  };

  const submitNote = (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    setMessage({});
    startTransition(async () => {
      setMessage(await saveNote(paperId, text));
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">Reading status</span>
        {READ_STATUSES.map((status) => (
          <Button
            key={status}
            type="button"
            size="sm"
            variant={current === status ? "default" : "outline"}
            aria-pressed={current === status}
            disabled={pending}
            onClick={() => changeStatus(status)}
          >
            {READ_LABEL[status]}
          </Button>
        ))}
      </div>
      <form onSubmit={submitNote} className="flex flex-col gap-2">
        <Label htmlFor="note">Your note</Label>
        <textarea
          id="note"
          rows={3}
          maxLength={5000}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Why this paper matters to you, or what to check when you read it."
          className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-base shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring md:text-sm"
        />
        <div className="flex items-center gap-3">
          <Button type="submit" size="sm" variant="outline" disabled={pending}>
            {pending ? "Saving..." : "Save note"}
          </Button>
          {message.error && <p className="text-sm text-red-500">{message.error}</p>}
          {message.success && <p className="text-sm text-green-600">{message.success}</p>}
        </div>
      </form>
    </div>
  );
}

// Starts (or restarts) the review run for a paper.
export function RunButton({ paperId, label }: { paperId: string; label: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/papers/${paperId}/run`, { method: "POST" });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        setError(body?.error ?? "The run could not be started.");
        return;
      }
      router.refresh();
    } catch {
      setError("The run could not be started. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button type="button" size="sm" onClick={start} disabled={busy}>
        {busy ? "Starting..." : label}
      </Button>
      {error && <p className="text-sm text-red-500">{error}</p>}
    </div>
  );
}
