# Moku Phase 3

## Release state

- [x] Public registration and recovery shipped at `b7c43c0`. External mail delivery, code expiry, Turnstile, onboarding, and sign-in were verified.
- [x] 3.1 Community and Obsidian shipped at `1eee812`. The isolated Messages rehearsal passed private-channel isolation, ciphertext storage, and delivery and recovery checks.
- [x] 3.2 Personal workspace shipped at `4465f09` after an isolated hosted rehearsal. It includes authenticated My Desk, private tasks and materials, custom Focus, and credited progress.
- [x] 3.3 The Living Library and encrypted one-to-one Messages shipped at `ea85ec3`. The hosted rehearsal covered private invitations, authorized Presence, capacity, server-synchronized deadlines, scheduled starts and one study credit per completed block.
- [x] Friends studying updates as mutual follows share or end focus sessions. The Focus room supports native fullscreen and an in-app Zen view.
- [x] The final Messages update includes one people and chat search, on-device previews, an easier mobile conversation view, encrypted photo and PDF attachments, and encrypted small groups. The Common Room shows pending posts and previews study PDFs.

The production alias is [Moku](https://moku-study-lavasa.vercel.app). Public home, signup, login and privacy pages returned 200. Signed-out access to Desk, Library, and Messages redirects to login, and the private APIs return 401.

| Release | Application commit | Hosted verification | Production deployment |
| --- | --- | --- | --- |
| Signup and recovery | `b7c43c02f41102ab61e8f5f7e158701565062cda` | Signup email, recovery email, Turnstile, and onboarding | `dpl_FHjfj1Tas4VvPegaFSi1TCfKAu6A` |
| 3.1 Community and Obsidian | `1eee81277fddc4e64c66c33194df5e1ce1b971c7` | [Isolated 3.1 preview](https://moku-study-in-sync-erg6lknom-just-me-a519.vercel.app) | `dpl_HnxJA86Uno36aYCQUBZcxDvM7qeC` |
| 3.2 Personal workspace | `4465f0937cdf72fbb02704d8ab44cc131e82cd6d` | [Isolated 3.2 preview](https://moku-study-in-sync-lwjfx5lr5-just-me-a519.vercel.app) | `dpl_HSVD2EJite1hgY8LFRLu2d8dMLYc` |
| 3.3 Living Library and Messages | `ea85ec3f6e0bd57ca6c148363e90ab71368e4162` | [Isolated 3.3 preview](https://moku-study-in-sync-jatt834l6-just-me-a519.vercel.app) | `dpl_B5v2QE6FE9qyoARvg3LjnyrKgzxF` |
| Live friend focus and fullscreen Zen | `4d18f81be5a885e1a761f0a7437ae20a0c837438` | Mutual-follow visibility, outsider isolation, and synchronized table rehearsal | `dpl_AFXybjUqtJR2PMe9o411S2rBPRxT` |
| Messages and Common Room polish | `14778fb4665756207cb940dc6b9e7af9306059f6` | [Isolated Messages preview](https://moku-study-in-sync-mwhnic9ti-just-me-a519.vercel.app) | [Moku production](https://moku-study-lavasa.vercel.app) |

The migration filenames match the production database history. Apply them in order on new environments. The app deployed each increment after the isolated database rehearsals. Both deadline and scheduled-table reminder jobs were active in production at release.

For rollback, reassign the production alias to the last verified deployment for the desired milestone. The live friend-focus deployment is the previous application release. Retain the compatible database migrations. To pause groups or attachments separately, set their production flag to false and deploy again.

## Remaining validation

The project owner skipped the student pilot. Representative field performance and manual screen-reader testing require separate evidence. [Feedback protocol](INTERNAL_FEEDBACK.md)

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
