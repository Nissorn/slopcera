# Slopsera design system

This document is the design reference for the Slopsera UI. It records the direction the team chose from the UI prototype, in tokens and rules that a build agent can apply directly.

The source of truth for look and motion is prototype variant D, `prototype/ui/variants/d.html` on the `prototype/ui-design` branch. That file is throwaway code. Read it for appearance, and rebuild components properly in the app.

- Prototype branch: https://github.com/Nissorn/slopcera/tree/prototype/ui-design/prototype/ui
- Screenshots: https://github.com/Nissorn/slopcera/tree/prototype/ui-design/prototype/ui/screenshots (files named `d-*.png`)
- To run it: check out `prototype/ui-design`, run `python3 -m http.server 4321` in `prototype/ui`, and open `http://localhost:4321/?variant=D`.

## Direction

The home page uses a calm glass style with a soft moving gradient, like the Siri and Gemini sites. Every learning and creator screen uses a Coursera-style course layout on a plain paper background. Both styles share one nav, one type scale, and one set of colors, so the product reads as one app.

The team rejected a Notion-style workspace layout for courses. Do not reintroduce a page-tree sidebar or database tables as the main course UI.

## Screens

| Screen | Style | Layout |
| --- | --- | --- |
| Home and catalog | Glass | Large "What do you want to learn?" heading, a pill search bar with an animated gradient border, topic chips, a "Continue" card with a progress ring, a horizontal shelf of tall course cards, and a three-step "How it works" strip. |
| Lesson | Course | Three columns at 1440 px: module list (268 px), lesson column (max 660 px), sticky right rail (300 px). The rail holds pace, lesson progress, the slop check summary, and **Use with my AI**. |
| My learning | Course | Stat tiles, enrolled courses with progress rings and pace badges, and a weekly study chart drawn in CSS. |
| Creator report | Course | Stat tiles for each slop check count, gate chips, and a two-column table of generated claim and source passage. Checks tick in one by one when the page opens. |

## Audience

Assume the visitor is not technical. A screen that asks them to use their own AI shows one action in everyday words, such as "Copy prompt" or "Download course file". Commands, keys, and server addresses go in a closed **Advanced** section.

## Color tokens

| Token | Value | Use |
| --- | --- | --- |
| `--paper` | `#FBFBFA` | Page background |
| `--surface` | `#FFFFFF` | Cards and panels |
| `--ink` | `#1F1F1E` | Text and primary buttons |
| `--ink-h` | `#3A3A38` | Primary button hover |
| `--muted` | `#6B6B68` | Secondary text |
| `--border` | `#ECECEA` | Borders and dividers |
| `--hover` | `#F4F4F2` | Hover fills and inline code background |
| `--g1` to `--g4` | `#4F8CFF`, `#8A5CF6`, `#E957A6`, `#FF9F5A` | The aurora gradient |
| `--ok` / `--okb` | `#1F9D55` / `#E8F6EE` | Supported, verbatim, on track |
| `--warn` / `--warnb` | `#B7791F` / `#FDF3E1` | Unsupported, behind |
| `--bad` / `--badb` | `#D64545` / `#FDECEC` | Contradicted |
| `--unv` / `--unvb` | `#6B7280` / `#F1F2F4` | Unverified |

The aurora gradient is `linear-gradient(110deg, #4F8CFF, #8A5CF6 38%, #E957A6 70%, #FF9F5A)`.

## Gradient rule

The gradient marks AI and verification moments only. Use it on these elements:

- the brand mark
- the home search bar border and the home background
- the explainer panel border and its "thinking" shimmer
- the **Use with my AI** button border
- the compile and recompile progress
- the **Publish** glow after the slop check passes
- progress rings

Reading surfaces stay neutral. The gradient never appears behind lesson text. Primary buttons are `--ink` with white text, never a gradient and never blue.

## Typography

Use Inter for all text, loaded from Google Fonts at weights 400, 500, 600, and 700. Code uses the system monospace stack `ui-monospace, SFMono-Regular, Menlo, monospace`. KaTeX renders math with its own fonts.

| Element | Desktop | Phone (below 860 px) |
| --- | --- | --- |
| Home heading | `clamp(34px, 6.2vw, 64px)`, weight 700, letter-spacing -0.04em, line-height 1.04 | Same clamp |
| Page title | `clamp(36px, 5vw, 52px)`, weight 700, letter-spacing -0.035em, line-height 1.06 | 36px |
| Lesson body | 20px, line-height 1.75, letter-spacing -0.006em | 18px |
| Quiz question | 22px, weight 600, line-height 1.4 | 19px |
| Section heading | 24px, letter-spacing -0.02em | 21px |
| Stat tile number | 36px, weight 700, tabular figures | 30px |
| UI text | 15px, line-height 1.6 | 15px |
| Code | 13px | 13px |

The lesson column stays at 620 to 660 px, which holds about 60 characters per line at 20px.

## Surfaces and shape

- Card radius is 12px. Home course cards use 30px, and the home search bar and nav pill are fully rounded.
- Glass, used on the home page only: `rgba(255,255,255,.74)` with `backdrop-filter: blur(24px) saturate(1.3)`, a 1px `rgba(255,255,255,.9)` border, and a soft shadow.
- The learning nav is a 60px sticky top bar with `rgba(255,255,255,.9)` and a light blur.
- Code blocks are dark: background `#1F1F22` and text `#E6E6E3`. Inline code styles must not apply inside a code block.

## Nav

The site has one nav component with two states:

- `pill` on the home page: a floating, centered glass pill with brand, Explore, My learning, Creator, search, and avatar.
- `bar` on every other screen: a flat sticky top bar with the same items and a search field.

Switching state animates with opacity and transform only. Below 860 px the search field becomes an icon.

## Motion

- Animate only `transform`, `opacity`, `background-position`, and registered custom properties. Do not use animation libraries, canvas, or WebGL.
- Use one easing curve, `cubic-bezier(.2,.8,.2,1)`.
- The home background has three blurred gradient blobs at 26% opacity that drift slowly. Leaving home fades them out over 300 ms before the next screen renders, and their animation pauses.
- The explainer shows a gradient shimmer for about 900 ms, then reveals the answer. It opens inline under the equation or selection and never covers lesson text.
- On the creator report, gate checks tick in one after another. Recompile plays a gradient progress bar, flips the item to supported, updates the counts, and enables **Publish** with a short glow and a small burst.
- When `prefers-reduced-motion: reduce` is set, turn every animation off and show end states.

## Slop check display

- Each lesson sentence carries its status. Supported sentences look like normal text. Unsupported sentences have a dotted amber underline. Contradicted sentences never reach learners, because the publish gate blocks them.
- Clicking a sentence opens a small popover with the source chunk text and its page.
- Equations show a status chip such as "Verbatim · page 4".
- Wrong quiz answers show a "Likely misconception" note with a link that scrolls to and highlights the lesson block it names.

## Responsive rules

- Nothing may scroll sideways at 390 px. Use `minmax(0, 1fr)` grid columns and let wide KaTeX equations scroll inside their own block.
- At 1180 px and below, the right rail moves under the lesson. At 860 px and below, the module list becomes a drawer opened by a **Modules** button.

## Weight budget

- Use no UI framework CSS and no icon font. Inline SVG covers the few icons.
- KaTeX and Inter are the only external assets. KaTeX loads only on pages that show math.
