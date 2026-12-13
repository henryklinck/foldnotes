"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useRef, useState } from "react";
import { addPaperFromLink, addUploadedPaper } from "@/app/library/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MAX_PDF_BYTES, PAPERS_BUCKET } from "@/lib/config";
import { createClient } from "@/lib/supabase/client";
import type { ActionState } from "@/lib/types";

// Starts the review run for a paper that was just added. The route answers
// as soon as the run is claimed; the library then shows its progress.
async function startReview(paperId: string): Promise<void> {
  try {
    await fetch(`/api/papers/${paperId}/run`, { method: "POST" });
  } catch {
    // The paper stays "Queued" and can be started again later.
  }
}

function Message({ state }: { state: ActionState }) {
  if (state.error) return <p className="text-sm text-red-500">{state.error}</p>;
  if (state.success) {
    return <p className="text-sm text-green-600">{state.success}</p>;
  }
  return null;
}

function LinkForm() {
  const [state, formAction, pending] = useActionState<ActionState, FormData>(
    addPaperFromLink,
    {},
  );
  const router = useRouter();
  useEffect(() => {
    if (state.paperId) void startReview(state.paperId).then(() => router.refresh());
  }, [state.paperId, router]);

  return (
    <form action={formAction} className="flex flex-col gap-2">
      <Label htmlFor="url">Paste an arXiv or bioRxiv link</Label>
      <div className="flex gap-2">
        <Input
          id="url"
          name="url"
          type="url"
          required
          placeholder="https://arxiv.org/abs/2308.09639"
        />
        <Button type="submit" disabled={pending}>
          {pending ? "Adding..." : "Add link"}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        bioRxiv often blocks automated downloads; upload the PDF if a link fails.
      </p>
      <Message state={state} />
    </form>
  );
}

function UploadForm() {
  const [state, setState] = useState<ActionState>({});
  const [uploading, setUploading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const router = useRouter();

  const handleSubmit = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const file = inputRef.current?.files?.[0];
    if (!file) {
      setState({ error: "Choose a PDF file first." });
      return;
    }
    if (file.size > MAX_PDF_BYTES) {
      setState({ error: "The PDF is larger than 20 MB." });
      return;
    }
    // A real PDF starts with "%PDF-", whatever the file is called.
    const header = await file.slice(0, 5).text();
    if (header !== "%PDF-") {
      setState({ error: "This file is not a PDF." });
      return;
    }

    setUploading(true);
    setState({});
    try {
      const supabase = createClient();
      const { data: userData, error: userError } =
        await supabase.auth.getUser();
      if (userError || !userData.user) {
        setState({ error: "You are signed out. Sign in and try again." });
        return;
      }

      // The PDF goes straight from the browser to the private bucket; storage
      // policies only allow writes inside the user's own folder.
      const paperId = crypto.randomUUID();
      const { error: uploadError } = await supabase.storage
        .from(PAPERS_BUCKET)
        .upload(`${userData.user.id}/${paperId}.pdf`, file, {
          contentType: "application/pdf",
        });
      if (uploadError) {
        setState({ error: uploadError.message });
        return;
      }

      const result = await addUploadedPaper(paperId, file.name);
      setState(result);
      if (result.success && inputRef.current) inputRef.current.value = "";
      if (result.paperId) void startReview(result.paperId).then(() => router.refresh());
    } catch (error: unknown) {
      setState({
        error: error instanceof Error ? error.message : "The upload failed.",
      });
    } finally {
      setUploading(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-2">
      <Label htmlFor="pdf">Or upload a PDF (up to 20 MB)</Label>
      <div className="flex gap-2">
        <Input
          id="pdf"
          ref={inputRef}
          type="file"
          accept="application/pdf,.pdf"
          required
        />
        <Button type="submit" disabled={uploading}>
          {uploading ? "Uploading..." : "Upload"}
        </Button>
      </div>
      <Message state={state} />
    </form>
  );
}

export function AddPaper() {
  return (
    <div className="grid gap-6 rounded-lg border p-5 md:grid-cols-2">
      <LinkForm />
      <UploadForm />
    </div>
  );
}
