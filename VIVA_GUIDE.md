# Technical viva

## Why Moku and SDG 4?

Students can use one study space for a structured timer, academic peers and a record of their work. That supports the digital study experience for students already participating in tertiary education, an indirect relationship to Target 4.3.

## Why Next.js and Supabase?

Next.js places page rendering, navigation, and route handlers in a typed project. Supabase supplies Auth, Postgres, Storage, and Realtime.

## How do authentication and onboarding work?

The server checks for a verified Supabase user. Accounts without a profile go through onboarding. A browser draft can restore unfinished fields on the same device. The profile endpoint validates inputs, including a unique username. The finished profile lives in Postgres, so existing users can go straight into the app.

## What are the important database relationships?

A profile links to one Auth user. Subjects organize a student's tasks, Bookshelf items, and study sessions. The social tables link students to follows, posts, bookmarks, replies, and notifications. A study table has a host, members, and optional invitees. Each round creates a distinct session for every participating student. Inbox stores ciphertext and encrypted recovery material.

## How does the timer stay accurate?

Postgres keeps the deadline and session revision. The browser compares a server timestamp with its local clock and calculates the display from the deadline. One provider supplies Focus and the navigation shortcut. Postgres reconciles deadlines when the browser closes.

## What happens across devices or duplicate requests?

Start retries reuse an identifier. Pause, resume, and end commands include a revision. A stale revision triggers a refresh. Private broadcasts tell clients when to fetch the latest state.

## What can peers see?

Students choose their living-status audience and decide separately whether to share a study subject or remaining time. The desk map shows only permitted focus sessions. Personal history, task records, and saved documents belong to their owner. Students choose whether to publish a daily study card.

## What happens if the host disconnects?

All participants use a common Postgres deadline and retain credit after the block ends. Membership and the timer remain available on reconnect. The host can explicitly close a table. Leaving before the focus deadline cancels unfinished credit for that student.

## How is student data protected?

Verified sessions, server-side authorization, origin checks, rate limits and database permissions protect app routes. Inbox encryption and the separate recovery phrase provide the message and identity boundary.

Conversation previews open on the verified device. Photo and PDF keys are included in encrypted messages while the files stay encrypted in private storage. Groups write a separate encrypted copy for each active member at the current membership revision.

## How was it tested?

[Testing](TESTING.md) records the local commands, isolated browser cases, accessibility checks, and lab performance.

## How does the release work?

Vercel builds a Git commit and associates it with the production domain. Protected previews use isolated Supabase data. The preceding production deployment remains available for rollback.

## What is still needed?

The project owner skipped the student pilot for this release. Representative field performance still requires real sessions.
