# Technical viva

## Why Moku and SDG 4?

Students can use one study space for a structured timer, academic peers and a record of their work. That supports the digital study experience for students already participating in tertiary education, an indirect relationship to Target 4.3.

## Why Next.js and Supabase?

Next.js places page rendering, navigation, and route handlers in a typed project. Supabase supplies Auth, Postgres, Storage, and Realtime.

## How do authentication and onboarding work?

The server checks for a verified Supabase user. Accounts without a profile go through onboarding. A browser draft can restore unfinished fields on the same device. The profile endpoint validates inputs, including a unique username. The finished profile lives in Postgres, so existing users can go straight into the app.

## What are the important database relationships?

A profile links to one Auth user. Each study session belongs to one profile. Daily cards and Notes reference their authors. Posts have comments and hearts. Inbox records are separate and store encrypted messages and recovery material.

## How does the timer stay accurate?

Postgres keeps the deadline and session revision. The browser compares a server timestamp with its local clock and calculates the display from the deadline. One provider supplies Focus and the navigation shortcut. Postgres reconciles deadlines when the browser closes.

## What happens across devices or duplicate requests?

Start retries reuse an identifier. Pause, resume, and end commands include a revision. A stale revision triggers a refresh. Private broadcasts tell clients when to fetch the latest state.

## What can peers see?

Discover shows permitted active focus topics, time remaining and profile data. Breaks and pauses leave the live desk view. The history route filters by the signed-in actor. Students choose whether to publish a daily study card.

## How is student data protected?

Verified sessions, server-side authorization, origin checks, rate limits and database permissions protect app routes. Inbox encryption and the separate recovery phrase provide the message and identity boundary.

## How was it tested?

[Testing](TESTING.md) records the local commands, isolated browser cases, accessibility checks, and lab performance. The feedback plan records student outcomes when genuine participants are available.

## How does the release work?

Vercel builds a Git commit and associates it with the production domain. Protected previews use isolated Supabase data. The preceding production deployment remains available for rollback.

## What is still needed?

Public signup requires production mail delivery. The study pilot and representative field performance still need data. Study history shows the past seven days.
