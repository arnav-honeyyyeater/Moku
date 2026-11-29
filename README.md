# Moku

Moku is a quiet study space for university students. A focus timer, a shared library, and a study journal help students build a routine and find peers working on similar subjects.

Coursework competes with other commitments and digital distractions. Students studying alone may also have trouble finding academic peers. Moku supports independent learning and peer accountability through structured focus blocks, shared study presence, and private progress records. This supports [UN Sustainable Development Goal 4](https://sdgs.un.org/goals/goal4) indirectly through the digital study experience in tertiary education.

## Features

- Guided onboarding for profile, subjects, and the first focus block.
- My Desk, private subjects and tasks, a Bookshelf, study goals, and reflections.
- Preset and custom focus blocks with private history, an active-session shortcut, and optional daily study cards.
- The Common Room, with typed posts, threaded answers, resources, polls, follows, and bookmarks.
- The Living Library, with opt-in activity, partner discovery, and synchronized study tables for two to eight students.
- Encrypted Messages with requests, device recovery, on-device previews, small groups, and photo and PDF attachments.

## Run locally

1. Use Node 24 and run `npm ci`.
2. Copy `.env.example` to `.env.local` and set the local URL, Supabase project URL, and publishable and secret keys. Generate a separate random rate-limit HMAC secret of at least 32 characters. Use a dedicated Moku project.
3. Apply the migrations in `supabase/migrations` in filename order. With a local Supabase stack, use `supabase db reset --local`. For hosted setup, link the dedicated project and use `supabase db push --linked`.
4. Run `npm run dev` and open the URL matching `APP_ORIGIN`.

Run `npm test` for unit and integration tests, `npm run test:moku` for focused Moku tests, and `npm run lint`, `npm run typecheck`, and `npm run build` before deployment.

## Deploy and configure the demo

- Deploy the verified Moku `main` branch to the existing Vercel project. Set `APP_ORIGIN` to the exact production URL, match the Supabase Site URL and redirect allowlist, and configure the variables in [.env.example](.env.example) separately for preview and production.
- Keep email confirmation enabled. Install both templates from `supabase/templates`. The confirmation email sends an eight-digit code. The recovery email links to Moku's password reset form with a one-time token. Add the exact `/auth/confirm` and `/auth/reset` production URLs to the Supabase redirect allowlist.
- Configure a verified custom SMTP sender. Restrict the Turnstile widget to the production hostname, configure the public site key in Vercel, and enable Turnstile validation in Supabase Auth. Set `SIGNUPS_ENABLED=true` for production only when the release is ready, and enable new email signups in Supabase. Check that a fresh user with an email address outside the Supabase team receives both types of email and can complete onboarding and sign in.
- To pause public registrations, turn off new signups in Supabase Auth, set `SIGNUPS_ENABLED=false` in Vercel, and redeploy. For an immediate application rollback, reassign the production domain to the previous verified deployment. Keep email confirmation and Turnstile enabled so existing accounts can still sign in securely.
- For a judge-only demo, leave signup disabled in both places. Create confirmed accounts through the Supabase dashboard or Auth Admin API. Set `JUDGE_LOGIN_EMAILS` to their comma-separated email addresses if Turnstile is pending. Generate and distribute judge passwords through a secure channel.
- Disable public Realtime channels in the Supabase project. Set both Upstash credentials to use Redis. When both are empty, Moku enforces the same rolling windows through its server-only Postgres limiter.
- Enable `DM_ENABLED` only for a candidate that passes the encrypted Messages acceptance checks in [Testing](TESTING.md). `DM_MEDIA_ENABLED` and `DM_GROUPS_ENABLED` control attachments and group chats independently. The backup uses a separate recovery phrase that the account holder retains. Password reset keeps the existing DM identity.

The app uses Supabase Auth, Postgres, Realtime, Storage, and Cron, with optional Upstash Redis. Turnstile and custom SMTP support open registration. The judging deployment can use the free plans of Vercel, Supabase, Cloudflare, Upstash, and Resend within their allowances.

Next.js, React, TypeScript and CSS render the site. Store `SUPABASE_SECRET_KEY`, `RATE_LIMIT_HMAC_SECRET`, and optional Upstash credentials in the server environment. Focus shows the past seven days and Progress shows the previous eight weeks. A student can resume an interrupted setup in the same browser where storage is available. The session preset applies to the student's first Focus entry.

[Phase 3 release record](PHASE_3.md) · [Architecture](ARCHITECTURE.md) · [Design](DESIGN.md) · [Testing](TESTING.md) · [SDG alignment](SDG_ALIGNMENT.md) · [Evaluation](EVALUATION.md) · [Demo guide](DEMO_GUIDE.md) · [Viva guide](VIVA_GUIDE.md)
