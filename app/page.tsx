import Link from "next/link";
import { Button } from "@/components/ui/button";
import { SiteHeader } from "@/components/site-header";

// Signed-in users never see this page: the proxy redirects them to /library.
export default function Home() {
  return (
    <main className="min-h-screen flex flex-col items-center">
      <SiteHeader />
      <div className="flex-1 w-full max-w-2xl flex flex-col justify-center gap-6 p-5">
        <h1 className="text-4xl font-bold tracking-tight">Foldnotes</h1>
        <p className="text-lg text-muted-foreground">
          A reading assistant for protein ML papers. Upload a paper, and a
          small team of agents tells you what was built, how strong the
          evidence is, and how it bears on your own project.
        </p>
        <div className="flex gap-3">
          <Button asChild>
            <Link href="/auth/sign-up">Create an account</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/auth/login">Sign in</Link>
          </Button>
        </div>
      </div>
    </main>
  );
}
