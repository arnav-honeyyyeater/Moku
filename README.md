# Moku

Moku is a quiet study space for university students. A focus timer, a shared library, and a study journal help students build a routine and find peers working on similar subjects.

Coursework competes with other commitments and digital distractions. Students studying alone may also have trouble finding academic peers. Moku supports independent learning and peer accountability through structured focus blocks, shared study presence, and private progress records. This supports [UN Sustainable Development Goal 4](https://sdgs.un.org/goals/goal4) indirectly through the digital study experience in tertiary education.

## Features

- Guided onboarding for profile, subjects, and the first focus block.
- A synchronized 25/5 or 50/10 timer with an active-session shortcut across the app.
- Discover search and a desk view for real active focus sessions.
- Private seven-day study history, daily study cards, academic Notes, and the study journal.
- End-to-end encrypted Inbox behind the DM flag.

## Run locally

1. Use Node 24 and run `npm ci`.
2. Copy `.env.example` to `.env.local` and set the local URL, Supabase project URL, and publishable and secret keys. Generate a separate random rate-limit HMAC secret of at least 32 characters. Use a dedicated Moku project.
3. Apply the migrations in `supabase/migrations` in filename order. With a local Supabase stack, use `supabase db reset --local`. For hosted setup, link the dedicated project and use `supabase db push --linked`.
4. Run `npm run dev` and open the URL matching `APP_ORIGIN`.

Run `npm test` for unit and integration tests, `npm run test:moku` for focused Moku tests, and `npm run lint`, `npm run typecheck`, and `npm run build` before deployment.

## Deploy and configure the demo

- Deploy the verified Moku `main` branch to the existing Vercel project. Set `APP_ORIGIN` to the exact production URL, match the Supabase Site URL and redirect allowlist, and configure the variables in [.env.example](.env.example) separately for preview and production.
- Keep email confirmation enabled. Public signup requires a working custom SMTP sender, the confirmation template in `supabase/templates`, and matching Turnstile configuration in Vercel and Supabase. Rehearse code delivery with a mailbox outside the Supabase team before opening registration. Password recovery has its own template and delivery rehearsal.
- For a judge-only demo, leave signup disabled in both places. Create confirmed accounts through the Supabase dashboard or Auth Admin API. Set `JUDGE_LOGIN_EMAILS` to their comma-separated email addresses if Turnstile is pending. Generate and distribute judge passwords through a secure channel.
- Disable public Realtime channels in the Supabase project. Set both Upstash credentials to use Redis. When both are empty, Moku enforces the same rolling windows through its server-only Postgres limiter.
- Keep `DM_ENABLED=false` until two accounts verify keys, exchange ciphertext in both directions, and restore history in a clean browser. The backup uses a separate recovery phrase that only the account holder can retain. Password reset keeps the existing DM identity.

The app uses Supabase Auth, Postgres, Realtime, Storage, and Cron, with optional Upstash Redis. Turnstile and custom SMTP support open registration. The judging deployment can use the free plans of Vercel, Supabase, Cloudflare, Upstash, and Resend within their allowances.

Next.js, React, TypeScript and CSS render the site. Store `SUPABASE_SECRET_KEY`, `RATE_LIMIT_HMAC_SECRET`, and optional Upstash credentials in the server environment. Study history is limited to seven days. A student can resume an interrupted setup in the same browser where storage is available. The session preset applies to the student's first Focus entry.

[Architecture](ARCHITECTURE.md) · [Design](DESIGN.md) · [Testing](TESTING.md) · [SDG alignment](SDG_ALIGNMENT.md) · [Evaluation](EVALUATION.md) · [Demo guide](DEMO_GUIDE.md) · [Viva guide](VIVA_GUIDE.md)
