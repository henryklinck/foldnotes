import { redirect } from "next/navigation";
import { Suspense } from "react";
import { FocusForm } from "@/components/focus-form";
import { SiteHeader } from "@/components/site-header";
import { getUserClient } from "@/lib/supabase/user";
import type { ResearchFocus } from "@/lib/types";

async function FocusContent() {
  const { supabase, userId } = await getUserClient();
  if (!userId) redirect("/auth/login");

  const { data, error } = await supabase
    .from("research_focus")
    .select("description, keywords")
    .maybeSingle<Pick<ResearchFocus, "description" | "keywords">>();

  if (error) {
    return <p className="text-sm text-red-500">{error.message}</p>;
  }

  return (
    <FocusForm
      description={data?.description ?? ""}
      keywords={data?.keywords ?? []}
    />
  );
}

export default function FocusPage() {
  return (
    <main className="min-h-screen flex flex-col items-center">
      <SiteHeader />
      <div className="w-full max-w-2xl flex flex-col gap-6 p-5 pt-10">
        <div>
          <h1 className="text-2xl font-bold">Research focus</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Every paper is scored for relevance against this text, so write it
            the way you would explain your project to a colleague.
          </p>
        </div>
        <Suspense>
          <FocusContent />
        </Suspense>
      </div>
    </main>
  );
}
