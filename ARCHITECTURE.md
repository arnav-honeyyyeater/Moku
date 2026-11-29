# Moku architecture

```mermaid
flowchart LR
    Browser --> Next["Next.js pages and layouts"]
    Next --> API["Same-origin route handlers"]
    Next --> Auth["Supabase Auth and HttpOnly cookies"]
    API --> Auth
    API --> Postgres["Supabase Postgres and RPCs"]
    API --> Storage["Supabase image storage"]
    Postgres --> Realtime["Private Supabase broadcasts"]
    Realtime --> Browser
```

Server layouts resolve verified users and load their own profile before rendering protected routes. Client components use same-origin `/api` endpoints. Write routes check the origin, parse inputs, authorize the actor, and apply rate limits. Server database credentials stay in the server environment. Postgres row-level policies and grants limit database access.

## Account and onboarding

```mermaid
flowchart LR
    Public["Landing"] --> Account["Approved account or signup"]
    Account --> Verified["Verified email and session"]
    Verified --> Profile{"Profile exists?"}
    Profile -->|Yes| Feed["Study journal"]
    Profile -->|No| Setup["Profile, subjects, first block"]
    Setup --> Save["Validated profile write"]
    Save --> Focus["Focus room"]
```

When signup is open, Supabase sends an email code. The browser submits the code to `/api/auth/confirm`, which verifies it with Supabase and establishes a session. The profile row records completed onboarding. A browser draft stores text fields and the current step on that device. The unique username constraint resolves collisions. An optional photo uses the existing profile avatar route after the profile is saved.

## Study lifecycle

```mermaid
stateDiagram-v2
    [*] --> Ready
    Ready --> Focusing: start
    Focusing --> FocusPaused: pause
    FocusPaused --> Focusing: resume
    Focusing --> Break: focus deadline
    Break --> BreakPaused: pause
    BreakPaused --> Break: resume
    Break --> Ready: break deadline or end
    Focusing --> Ready: end early
    FocusPaused --> Ready: end early
    BreakPaused --> Ready: end
```

Postgres stores the deadline, phase, revision and idempotent start request ID. A scheduler and elapsed-session reads reconcile deadlines. The client uses `serverNow` to estimate its clock offset and calculates remaining time from the deadline. One `StudyProvider` owns requests and user Realtime updates for the protected layout. The room and navigation shortcut display the same session. Discover refreshes active focus sessions through its existing private channel. The history API filters completed blocks by the verified member and groups them by IST date.

## Data model and deployment

Profiles link to Supabase accounts. Study sessions, posts, comments, hearts, and Notes reference members or their journal entries. Inbox stores encrypted messages, identity material and encrypted backups.

Vercel production uses production Supabase. Protected previews use an isolated project with synthetic accounts. The academic release uses existing database tables and migrations.

For rollback, select the prior READY production deployment in Vercel and use Instant Rollback. The preceding release is the `Campus-connect:moku` build at `2902041`. Verify both the public domain and its reported commit afterward. The backup Git branch preserves the previously reviewed Quiet Library source at `aaa871d`.
