import { redirect } from "next/navigation";
import { Suspense } from "react";
import { SiteHeader } from "@/components/site-header";
import { createClient } from "@/lib/supabase/server";

// Placeholder: the real library arrives in the next block of SPEC.md.
async function LibraryContent() {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();

  // The proxy already protects this page; this is a second check.
  if (error || !data?.claims) {
    redirect("/auth/login");
  }

  return (
    <div className="rounded-lg border border-dashed p-8 text-center">
      <p className="font-medium">Your library is empty.</p>
      <p className="mt-2 text-sm text-muted-foreground">
        Setting a research focus and adding papers is coming next.
      </p>
    </div>
  );
}

export default function LibraryPage() {
  return (
    <main className="min-h-screen flex flex-col items-center">
      <SiteHeader />
      <div className="w-full max-w-5xl flex flex-col gap-6 p-5 pt-10">
        <h1 className="text-2xl font-bold">Library</h1>
        <Suspense>
          <LibraryContent />
        </Suspense>
      </div>
    </main>
  );
}
