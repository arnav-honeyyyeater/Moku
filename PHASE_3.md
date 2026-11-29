# Moku Phase 3

## Release state

- [x] Public registration and recovery shipped at `b7c43c0`. External mail delivery, code expiry, Turnstile, onboarding, and sign-in were verified.
- [x] 3.1 Community and Obsidian shipped at `1eee812`. The isolated Messages rehearsal passed private-channel isolation, ciphertext storage, and delivery and recovery checks.
- [x] 3.2 Personal workspace shipped at `4465f09` after an isolated hosted rehearsal. It includes authenticated My Desk, private tasks and materials, custom Focus, and credited progress.
- [ ] 3.3 The Living Library candidate adds opt-in living status, shared interests, subject communities, scheduled tables, invitations and synchronized rounds. The isolated rehearsal covers two students and a separate observer.

## Baseline

Reviewed the architecture, design, setup, testing, SDG alignment and production release record. Captured the landing, authentication routes, privacy, missing route, Feed, Focus, Discover, profile and isolated Inbox at 390px and 1440px in Chrome. The sampled pages had no horizontal overflow or browser exceptions.

The journal gives Focus a full-width banner before any student discussion and currently offers a single post composer. The directory leaves little to do when nobody is studying. The profile photo and action occupy different grid rows on mobile, and selecting a file immediately uploads it. The authenticated entry point has no personal work list. Inbox already has encrypted transport, key verification, recovery, message pagination and reconnect behavior. Its production gate also needs request, blocking and recovery verification.

## Design direction

Keep Fraunces, DM Sans, the existing wordmark and both original landscape scenes. Use ink and paper in Light and black, sage and amber in Obsidian. Introduce a stable navigation rail, focused groupings on mobile and a clear next action per page. Preserve the motion-free path for reduced motion.

Linear's contextual filters and Notion's shared views inform the feed and subject filters. Discord's threaded conversations and Instagram's saving patterns inform replies, message requests and saving academic material. Apple's accessibility guidance informs focus, contrast and native input behavior. [Linear](https://linear.app/docs/custom-views) · [Notion](https://www.notion.com/help/views-filters-and-sorts) · [Discord](https://support.discord.com/hc/en-us/articles/4403205878423-Threads-FAQ) · [Instagram](https://about.fb.com/news/2023/03/instagram-collaborative-collections/) · [Apple HIG](https://developer.apple.com/design/human-interface-guidelines/)

Forest, LifeAt, StudyStream, Flocus and Endel inform the focus ritual, real co-presence, adjustable environment and personal growth. Popeye's editorial pacing and the material restraint of Japanese retail design inform the typography and composition. Igloo and Awwwards inform the artwork scale and considered transitions. [Forest](https://www.forestapp.cc/) · [LifeAt](https://lifeat.io/) · [StudyStream](https://www.studystream.live/) · [Flocus](https://flocus.com/) · [Endel](https://endel.io/) · [Popeye](https://popeyemagazine.jp/) · [Muji](https://www.muji.com/jp/ja/store) · [Igloo](https://www.igloo.inc/) · [Awwwards](https://www.awwwards.com/)

## Implementation order

1. **Connection and visual foundation.** Add Light, Obsidian and System, a navigation rail and mobile Focus action, profile media and shared avatar cropping, typed posts, following, bookmarks, discussion and safety controls. Add durable notifications. Extend the existing encrypted Inbox and verify requests, blocked accounts, real-time delivery, replay, reconnect and clean-device recovery before changing its production flag.
2. **Personal workspace.** Make My Desk the authenticated home. Add tasks, deadlines, subjects, Bookshelf, objectives, focus links, private goals, progress, reflections and cosmetic desk choices. Reuse server deadlines and preserve existing focus records. Proof of completion comes from real study activity.
3. **The Living Library.** Layer explicit and expiring presence, audience preferences, subject communities, partner discovery, invitations and synchronized study tables onto the existing directory and desk view. Prevent conflicting sessions and duplicate credit. Group messaging and encrypted attachments depend on a verified security design.

## Release checks

Apply backward-compatible migrations to the isolated Supabase project first. Verify each milestone with real browsers and synthetic accounts on the isolated preview. Use 320, 360, 390, 768, 1024, 1440 and 1920px and short landscape viewports. Exercise keyboard access, reduced motion, isolation, loading and error states. Record the tested SHA, preview URL, migration history and production alias when promoting a milestone. Keep authentication and feature gates in force. Use the established student feedback protocol and record only observed responses.
