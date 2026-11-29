# The Quiet Library

Moku helps students do three things in order. Begin a focus block, notice who else is studying, and record the work they finished. Use a mountain library as the visual setting for that routine.

## Baseline and references

The production landing and authentication screens were captured at 1440 and 390 pixels. The local baseline used confirmed judge accounts for the feed, Focus, Discover, profile, and Inbox. The old timer sat inside a flat green panel, the feed's focus shortcut disappeared with its desktop rail, and the empty profile and Inbox used the same panel treatment.

- Flocus gives the clock a stable place even as the environment changes. Moku gives the clock a single reading position and keeps controls close. [Flocus](https://flocus.com/features/focus-timer)
- LifeAt shows how an environment can signal a shift into work before the timer begins. Moku uses one original scene per time of day and leaves the core controls in the foreground. [LifeAt](https://lifeat.io/)
- Endel builds atmosphere with restrained transitions. Moku shifts image tone and status visibly across work, pause, and break. [Endel](https://endel.io/)
- StudyStream makes co-presence immediately understandable. Moku surfaces real study topics, remaining time, and recent completions through Discover. [StudyStream](https://www.studystream.live/)
- Linear keeps navigation and secondary actions in predictable places. Moku uses a quiet rail, a direct mobile Focus action, and consistent native form controls. [Linear](https://linear.app/)
- Igloo and Awwwards informed the relationship between art direction, spacing and a deliberate scroll sequence. Native scroll links and static typography carry the story in reduced motion. [Igloo](https://www.igloo.inc/) · [Awwwards](https://www.awwwards.com/)

## Visual language

| Element | Rule |
| --- | --- |
| Paper and ink | #F4F1E8 paper, #FCFAF4 surface, #222B23 body ink, #536153 secondary copy |
| Forest and sage | #254532 for primary actions, #A7B99A for secondary surfaces and artwork accents |
| Amber | #C49A6C for small highlights against dark ink |
| Night room | Deep forest under the rain scene and warm ivory foreground; break and pause also have explicit text labels |
| Type | Self-hosted Fraunces for editorial headings and DM Sans for interface text. Tabular numbers for countdowns and duration |
| Composition | Fluid gutters, 8px spacing rhythm, line dividers, restrained 6–12px radii, numbered lists only where semantics require them |
| Interaction | Primary control next to the relevant content. Secondary actions use text or an existing menu. Keyboard focus must stay visible. |
| Motion | 140ms control feedback, 220ms state shifts, and 550ms landing reveals. Reduced motion keeps everything visible with native scrolling. |

## Screen plan

- Landing starts with the daylit library and a sign-in action. Scrolling leads through a one-minute local timer, real Discover behavior explained without example accounts, and a progress record derived from the demo timer.
- Focus uses the evening room, a stable countdown, a visible phase label, and a keyboard-dismissible Zen view. The existing study state, revisions, deadlines, focus presets, requests, and Realtime remain the source of truth. The daylight panel shows the server total and the existing share action.
- Feed becomes a chronological study journal. The Focus link sits above Notes and the composer across widths. Note details open from a stationery-like row. Completed time, count, and topic are printed on shared study cards.
- Discover separates active room members from the directory. Search retains username, display name, and tag matching. Profiles use a journal masthead and account-provided fields. Inbox preserves encryption and recovery while giving the thread and its composer a visual focus.
- Account, onboarding, privacy, loading, error, and 404 screens reuse the spacing, type, form controls, and illustration language.

## Verification plan

Render before and after on mobile and desktop. Check 360, 390, 768, 1024, and 1440px for overflow, focus visibility, navigation, loading and error states. Verify account redirects, photo posts and comments, timer synchronization, notes, study cards, Discover, and Inbox on the isolated Moku Preview project with synthetic accounts. Capture lab LCP, interaction latency, and CLS with runtime details. The production signup and Inbox flags are controlled separately from the redesign.

## Academic release refinements

The academic release adds named onboarding steps, keeps the Focus shortcut visible across routes, and adds an optional desk map alongside the accessible Discover list. A desk points to a real permitted session and uses the same profile links as the list. Study history uses a native disclosure and provides text equivalents for daily bars. The landing demo shifts the library artwork from daylight to evening as it comes into view. Reduced motion keeps a static scene and the same controls. Kinfolk's natural interiors and editorial section pacing informed the composition. [Kinfolk](https://www.kinfolk.com/)

## Phase 3

Light and Obsidian share the Fraunces and DM Sans type system. Obsidian uses a black reading surface with sage controls and accessible contrast. The System setting follows the device and applies before the page paints. The mobile dock places Focus centrally with Desk, Feed, Library, and Messages nearby.

My Desk puts study tasks beside deadlines and goal progress. The Common Room varies the composer and post layout for questions, resource links and PDFs, polls, and study cards. The Bookshelf and subject views use the same forms and resource lists. The Library uses the existing window artwork and illustrated desks with an equal list view. Shared tables show their real participants and current phase. Ambient sound requires an explicit press. Focus, task completion, and route motion honor reduced motion.

## Original artwork

The built-in ImageGen tool generated the two 3:2 environmental artworks. Optimized WebP copies live in `public/quiet-library/daylight.webp` and `public/quiet-library/evening.webp`.

**Daylight prompt**

Create an original landscape 3:2 editorial image for the hero of Moku, an understated Japanese-inspired digital quiet library for college study. Masterfully art-directed, realistic cinematic analog photography with a restrained Fuji film grain, dawn natural light, calm, finely articulated real materials. The right-weighted view from inside a simple walnut and shoji wood study library: dark structural timber mullions, wide Japanese picture window, layered misty green mountain ridges and a still valley lake visible beyond, hints of cedar outside. Lower right foreground shows an open ivory notebook with blank or illegible pages, a black pen and small ceramic tea cup, restrained botanical accents. The window, forest hills, and light feel real, tactile, and spacious. Every visible object sized realistically. Palette warm rice paper, soft warm gray mist, olive and forest, brown walnut. Diagonal light on desk subtly warm. Open portrait-friendly composition with key desk and mountain view in central 60%; restrained dark natural border left and top, window gently luminous. Atmospheric and high contrast with readable scene detail, quiet earth tones. Photographic beauty as a Kinfolk architectural interior editorial, not a glossy commercial render. No people, readable text, overlays, logos, signs, interface, or decorative framing. Full-bleed unframed artwork.

**Evening prompt**

Original wide landscape 3:2 environmental art for Moku’s focus room, a quiet Japanese-inspired modern study library at dusk, realistic cinematic analog film photograph as an architectural interiors editorial. Through a wide dark timber-framed picture window with light rain on the glass, layered deep blue-green mountain silhouettes and one small soft light in the far valley. A warmly lit desk corner on bottom right with a shaded soft amber table lamp, a closed study notebook and a ceramic cup, wood grain and textured paper. Left and center of composition predominantly darker forest and deep quiet olive tones with mist, graded naturally so ivory UI type could read over the photograph. Spacious nocturnal scene with genuine textural detail and a strong horizontal horizon, no people or readable writing. Natural gradient of evening light from blue-gray sky to olive forest, warm quiet highlights, restrained cinematic grain. Work must be a genuinely original photograph-like illustration. No interface, text, logos, graphics, or borders.
