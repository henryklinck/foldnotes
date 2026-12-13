# Foldnotes: rules for Claude Code

- Follow `SPEC.md` block by block. Do one block of the build plan at a time and run it before moving on.
- TypeScript only, including scripts and the eval runner.
- No secrets in Git. `.env*` is ignored; `.env.example` lists variable names with no values.
- Never use the `NEXT_PUBLIC_` prefix for server keys (`SUPABASE_SERVICE_ROLE_KEY`, `ANTHROPIC_API_KEY`). Only the Supabase URL and publishable key are public.
- Commit after each step, with an imperative message naming the feature.
- Ask before every `git push`.
- Run `npm run lint`, `npx tsc --noEmit` and `npm run build` before committing so CI stays green.
- This machine needs `SSL_CERT_FILE=/etc/ssl/cert.pem` for npm, npx, vercel and supabase commands.
