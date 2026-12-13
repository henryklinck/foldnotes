"use client";

import Link from "next/link";
import { useActionState } from "react";
import { saveResearchFocus } from "@/app/focus/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ActionState } from "@/lib/types";

export function FocusForm({
  description,
  keywords,
}: {
  description: string;
  keywords: string[];
}) {
  const [state, formAction, pending] = useActionState<ActionState, FormData>(
    saveResearchFocus,
    {},
  );

  return (
    <form action={formAction} className="flex flex-col gap-6">
      <div className="grid gap-2">
        <Label htmlFor="description">What are you working on?</Label>
        <textarea
          id="description"
          name="description"
          required
          rows={7}
          maxLength={4000}
          defaultValue={description}
          placeholder="3 to 6 sentences on your current project: the problem, the kind of model or data you use, and what you want to learn from new papers."
          className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-base shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring md:text-sm"
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="keywords">Keywords (optional, comma-separated)</Label>
        <Input
          id="keywords"
          name="keywords"
          defaultValue={keywords.join(", ")}
          placeholder="binder design, diffusion, data leakage"
        />
      </div>
      {state.error && <p className="text-sm text-red-500">{state.error}</p>}
      {state.success && (
        <p className="text-sm text-green-600">
          {state.success}{" "}
          <Link href="/library" className="underline underline-offset-4">
            Back to library
          </Link>
        </p>
      )}
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving..." : "Save research focus"}
        </Button>
      </div>
    </form>
  );
}
