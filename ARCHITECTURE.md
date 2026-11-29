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
    Profile -->|Yes| Desk["My Desk"]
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

Postgres stores the deadline, phase, revision and idempotent start request ID. A scheduler and elapsed-session reads reconcile deadlines. The client uses `serverNow` to estimate its clock offset and calculates remaining time from the deadline. One `StudyProvider` supplies the same session to Focus and the navigation shortcut. The history and workspace APIs scope study activity to the verified member and group it by IST date.

## Workspace, community, and presence

Profiles link to Auth users. Tasks and Bookshelf entries can reference only a subject owned by the same member. The workspace serves personal documents through an owner-checked route from a private bucket. Feed posts, follows, bookmarks, moderation reports, and durable notices use authenticated server writes. Direct client database grants remain disabled for the new app tables.

Living status defaults to Only me. Students can allow mutual follows or all signed-in students to see it and separately share study details. Manual statuses expire after 45 minutes. Study sessions supply authoritative focus and break states. Directory and room responses respect blocks. Joined members share a private channel for anonymous connection counts. The channel changes when membership or restrictions change.

Focus exposes a shortcut to share an active session with mutual follows. Library lists those sessions under Friends studying. A private event refreshes the viewer's own authorized results as a friend starts, pauses, ends, or changes visibility. The event carries no study details.

## Shared timer and encrypted Messages

A table allows two to eight students, with a campus, mutual-follow or invite-only audience. The host schedules an optional start and starts each round. Postgres locks the table and participant profiles before creating one session per joined student with a common deadline. The unique active-session constraint and idempotent round ID prevent concurrent solo sessions and duplicate credit. Disconnecting preserves the deadline. Leaving early ends that student's unfinished session. When the host closes the table, outstanding sessions reconcile and members retain completed credit.

Messages reuse device keys, identity verification, and encrypted backups. A first message from an unfamiliar student goes through a request. The server stores ciphertext and sequence metadata. User-scoped broadcasts deliver ciphertext or trigger catch-up, and the client merges by durable sequence across refresh and reconnect. The backup phrase and decrypted text stay in the browser.

The conversation list opens previews on the device with the same identity pin as the conversation. An attachment gets its own AES-GCM key and stays encrypted in a private Storage bucket. The name, file type and key travel inside the encrypted message. The file route checks the viewer's access to the corresponding message before it returns the encrypted bytes.

Groups use one encrypted copy per active member, prepared using verified keys. The server enforces membership revisions and the current key IDs when it commits a batch. Invitations require an accepted message request or a mutual follow. A new member gets copies written after they join. A removed member loses access to group history and attachments through the server. Previously decrypted material can remain on devices that already received it.

## Deployment and rollback

Vercel production uses production Supabase. Protected previews use a separate Supabase project and synthetic accounts. Apply compatible database migrations before shipping a build that consumes them. The deployment history and migration identifiers are in [Phase 3](PHASE_3.md).

For rollback, select the preceding verified READY production deployment in Vercel and use Instant Rollback. Verify its commit and the public domain after reassignment. Keep the forward-compatible database migrations. Update the relevant environment flag and deploy again if a feature needs to be paused.
