# Miyagi brand

**Miyagi turns any tutorial into an auto-graded lab.** You ask it what you want to learn, it finds the best tutorial, and the video waits at each step until your own code passes.

Read this before building anything people will see: the overlay app, the VS Code extension, the site, the Devpost page, the slides. If you are a Claude session, the rules in "For Claude sessions" at the bottom are not optional.

## Name

- **Miyagi**, written with a capital M in sentences. The wordmark is lowercase: **miyagi**.
- It is someone you ask: "Ask Miyagi anything." "I asked Miyagi to teach me PINNs." "Hey Miyagi, show me."
- It nods to the teacher in *The Karate Kid* who makes you do the work yourself ("wax on, wax off"). That is the product: the video won't move on until you have done the step.
- Play the movie nod, never a voice. No accent, no broken English, no "Japanese" lettering or props. Miyagi is also a real Japanese family name.

## Lines

| Use | Text |
|---|---|
| One-liner | Turn any tutorial into an auto-graded lab. |
| Launcher placeholder | ask miyagi anything (lowercase, as in `copy.launcherPlaceholder`) |
| Pitch | I asked Miyagi to teach me PINNs. It found the best video, paused it at every step, and wouldn't move on until my code actually worked. |
| Off-track card | Loss is flat at 0.25. Add a β curriculum, then rerun. |
| Passed card | Good. Now the next one. |

**Voice:** calm, short, direct, like a teacher who has seen this mistake a hundred times. Every card readable in two seconds, about 12 words of body at most. At most one Miyagi line per card ("Wax on, wax off." "Again." "Patience."), and not on every card. No exclamation marks, no emoji.

## Logo

The logo is a **bonsai in the informal upright style** (moyogi): an S-shaped brown trunk with three green foliage pads stepping up to a crown, in a shallow clay pot. The colors match the 3D tree on miyagi.study. It is built on a 100-unit grid. Pads are flat-bottomed clouds of circles, and the trunk is one curve that tapers from base to tip. `brand-kit.html` shows the construction (toggle "Show construction") and lights up each part.

There are three cuts of the same tree. Use the right one for the size:

| Cut | Use at | What it has | Files |
|---|---|---|---|
| **Full** | 140 px and up: hero, splash, Devpost, stickers | Two-tone pads, back pads, roots, bark grain, deadwood, soil and moss, pot with seal and feet | `logo/svg/tree-full.svg` |
| **Icon** | 48 to 140 px: app icon, dock, lockups | Same shapes and two-tone pads, roots; no texture | `logo/svg/tree-icon.svg` |
| **Small** | 16 to 32 px: tabs, menu bar, notch pill | Three pads, thick trunk, plain pot | `logo/svg/tree-small.svg` |

Each has a `-dark` version for dark backgrounds, with a lighter bark (`#A07A5C`) and pot (`#C2694A`) so they read on black.

**Wordmark:** lowercase `miyagi` in Google Sans Flex 600, tracking −4.5%, with the dot of the first i replaced by a green light (#30D158). The files are outlined, so no font is needed. Use the files; do not retype it.

**Lockups:** tree beside the wordmark (`lockup-horizontal`) or above it (`lockup-stacked`), each in light and dark.

**Clear space:** keep empty space around the logo of at least the height of one foliage pad (about 10% of the tree's size).

**Don't:** add gradients, glows, outlines or shadows to the tree; recolor the pads; rotate or stretch it; put it on a busy photo; use the full cut below 140 px; use a sparkle (✦) icon anywhere. The sparkle in the first launcher mockup is replaced by the small tree.

## Color

| Token | Hex | Meaning |
|---|---|---|
| Pass green | `#30D158` | Passed. The light on the i. The bonsai's pads (in the app too). Nothing else. |
| Pass deep | `#1F9B45` | Pad undersides and back pads, pressed states |
| Pass text | `#1C8A3C` | Green text on light backgrounds |
| Off track | no hue | A check failed: a hollow white ring and the words "Not yet". Calm: no red, no shaking. (`#FFB020` amber and apricot are retired, see below.) |
| Watching gray | `#8E8E93` | The status dot while Miyagi watches |
| Ink | `#141414` | Text, buttons on light |
| Bark | `#5A4433` | The trunk, branches and roots (`#A07A5C` on dark) |
| Clay | `#B5603F` | The pot (`#C2694A` on dark) |
| Paper | `#F6F6F3` | Brand background: site, Devpost, slides |
| Pill | `#000000` | The notch pill, always black |

**Rules:** green only ever means passed (the bonsai's own pads are the one exception: they're the logo, not a status). Amber only ever means off track. Buttons are ink (on light) or white (on dark), never green and never blue. No gradients, no neon.

**Pastels for options (Adrian, Sat):** soft pastels add a little color to *options* only: suggestion and quick-action chips, source-kind tiles, the "Best" label. Pink `#F9C5D5`, sky `#C5E4F9`, lilac `#D9D2FF`, peach `#FBD5BE`, seafoam `#BFEBE6` (deeper: pink `#F4A7BF`, sky `#9CCFF2`), with ink text on them. They never mean status, the UI chrome stays black and white, and no gradients or glow. This is the only exception to "no blue, no purple".

**Pictures are colored (Dec 6, the founder: "they can be colored, which could help").** A plan's or lesson's picture (`features/plans/Thumb.tsx`, used on Home, the Library, Browse plans, plan and app pages, the launcher) is a small flat illustration on one of the pastels, picked per plan, with ink and white objects and the other pastels as accents. This is the one place a pastel is neither an option nor a tone: it's art. Still no green in a picture (green means passed), no gradients or glow, no emoji, no app logos.

**The pastel options mapping** (Adrian, Sat: "consistent across all features"). The same action is the same color everywhere. Each option has its own pastel (Adrian, Nov 21; Diagram and Watch used to share Explain's sky):

| Action | Color |
|---|---|
| Explain | sky `#C5E4F9` |
| Diagram | seafoam `#BFEBE6` |
| Watch (video jump) | peach `#FBD5BE` |
| Show me | lilac `#D9D2FF` |
| Hint | pink `#F9C5D5` |
| The ONE primary action per surface (Build lesson, Apply fix, Ask, Replay step) | white + ink |
| Chrome and navigation (Back, Voice, Close, chapters, toggles, inputs) | neutral |
| Source-kind tiles: notebook/repo, paper, blog | sky, pink, lilac |

Text and icons on a solid option pastel are always ink (`color.onPastel`; `fill.onPastelKey` for keycaps), in light and dark appearance alike: `color.onAccent` is paper in light and must not sit on a pastel. Diagram *content* (heatmap ramp, highlighted layers) keeps sky as data color, not the option's seafoam.

How it's applied: buttons and chips are a solid pastel fill with ink text and icon, with the keycap on ink at 10% (`OptionButton` / `PrimaryButton` in `core/ui/atoms.tsx`). Icon tiles (shortcut bar) are a 28px rounded square in the pastel with an ink glyph; the label stays white. Kind tiles are a 16% pastel wash with a pastel glyph. Status is unchanged: green passed, no hue (hollow white ring) off track, gray watching. No glows.

## Type

- **Bricolage Grotesque inside the app, for everything** (Michael's call, Nov 24: "use Bricolage for everything"): body, headings, the island, launcher, cards, settings, buttons. Variable (opsz 12–96, wght 200–800), bundled offline in `app/src/renderer/src/assets/fonts/` (SIL Open Font License, `BricolageGrotesque-OFL.txt`), loaded by the `@font-face` in `app/src/renderer/src/styles.css`. `font-optical-sizing: auto`, so 12–14 px text uses the text cut. Titles 600 with slightly negative tracking; 12–14 px text at normal tracking; `tabular-nums` where digits line up. The system font (SF Pro / Segoe) is only the fallback.
- **Google Sans Flex** (`fonts/GoogleSansFlex.woff2`, SIL Open Font License) for the wordmark (outlined in the files), covers and slides. Medium 500 or SemiBold 600, tight tracking (−3 to −4.5%).
- Don't use Inter, Plus Jakarta Sans, Space Grotesk or a handwritten font.

## The app (the overlay)

The overlay should feel like a first-party Apple feature (Spotlight, Dynamic Island), not a chatbot. Michael's frontend handoff is the spec for layout and motion; this kit sets the look:

- Glass follows macOS: dark HUD glass by default, light when the system is light. Tokens in `code/theme.ts` (`hud.dark`, `hud.light`).
- **Inside the app the tree is in color** (Adrian, Sun Nov 15, reverting Saturday's monochrome cut): green pads, brown trunk and clay pot (Adrian, Nov 19), exactly as in the logo files, in the pill, launcher, cards and everywhere else (`<MiyagiMark />` does this by default). Don't make it a white or one-color silhouette again.
- The notch pill is always black, with the small tree on the left and the status dot on the right: gray watching, hollow white ring off track, green passed.
- The launcher input shows the small tree where the mockup had a sparkle, with the placeholder "ask miyagi anything".
- One spring everywhere: stiffness 420, damping 34, mass 0.9. Radii 14 / 20 / 28.
- No annotations: no hand-drawn notes, arrows or doodles anywhere this weekend. *(One exception since Nov 22: the buddy stroke, below.)*

**The pill, Dec 6 (the founder's pick, "B + color").** The tree in the notch pill is the 3D cut (`assets/brand/tree-3d-dark.svg`: lit pads, rounded pot and trunk, a soft drop shadow; `MiyagiMark depth`, `Buddy depth`). Everywhere else the tree stays the flat brand cut. The resting pill also carries a faint hint of bon's color at its bottom edge (`notchRestGradient`, `restTintOn`), never while it warns (Not yet, errors, offline, permission asks). Both are exceptions to "no gradients", like the open island's.

**The buddy stroke, Nov 22** (Michael, Clicky-style buddy: "Clicky is able to draw on your screen, or just circle stuff"). This is the one hand-drawn mark allowed, and only exactly this: when the coach points at something (or answers a circle-to-ask), ONE thin stroke grows out of the notch island along a smooth curve and ends in a loose loop around the thing (`features/annotate`). Its rules:
- Color: `brand.pastel.mint` (the notch glow's family), over a faint island-black casing. Never green (green means passed), no other hue.
- Thin (about 2 pt), solid, no glow, no blur, no gradient, no fill, no arrowheads, no doodles or notes.
- It always grows from the island (surfaces grow from the island) and never takes the mouse: the layer is click-through.
- It holds a few seconds, then fades; it also fades when the learner goes there, the step changes, or on Esc.
- An optional label of at most 4 words sits beside the loop.
- Reduced motion: no grow, the finished stroke fades in.
The learner's own circle-to-ask ink (drawn while Control+Option, ⌃⌥, is held) is theirs, not an annotation, and keeps the same no-green, no-glow rules.

## Files

```
BRAND.md              this guide
brand-kit.html        interactive reference (open in a browser)
logo/svg, logo/png    tree-{full,icon,small}[-dark], wordmark[-dark], lockup-{horizontal,stacked}[-dark]
app-icon/             icon.png (1024, macOS, for electron-builder), icon.ico (Windows, 16-256),
                      icon-macos-1024[-dark].png, icon-{16..512}.png
web/                  favicon.svg (switches for dark mode), favicon.ico, favicon-{16,32,48}.png,
                      apple-touch-icon.png, og-image.png (1200x630)
social/               cover-1200x630.png, devpost-1500x1000.png, square-1080.png
code/                 theme.ts, tokens.css, tailwind.preset.js, MiyagiMark.tsx
fonts/                GoogleSansFlex.woff2, OFL.txt
```

**Quick setup in the app repo:**

1. Copy `logo/svg/*` to `app/src/assets/brand/`, `code/theme.ts` to `app/src/theme.ts`, `code/MiyagiMark.tsx` to `app/src/components/`.
2. Copy `app-icon/icon.png` and `app-icon/icon.ico` to `app/build/`; electron-builder makes the `.icns` from the PNG.
3. Copy `fonts/GoogleSansFlex.woff2` to `app/src/assets/fonts/` and load it with the `@font-face` in `code/tokens.css`.
4. For a web page: `<link rel="icon" href="/favicon.svg" type="image/svg+xml">`, `<link rel="icon" href="/favicon.ico" sizes="any">`, `<link rel="apple-touch-icon" href="/apple-touch-icon.png">`, and `og-image.png` as the `og:image`.

## For Claude sessions

1. Use the files in this kit. Never redraw the tree, retype the wordmark or pick new colors.
2. Use the cut for the size: `markLevel(px)` in `theme.ts`, or `<MiyagiMark size={n} />`, which picks it for you.
3. Green means passed, a hollow white ring means off track, gray means watching. Nothing else is green, and nothing is amber. No red. Pastels (`brand.pastel` in `core/theme.ts`) are for options only, never status.
4. Buttons: ink on light, white on dark. Never system blue, never green.
5. App text in Bricolage Grotesque, headings included (Michael's call, Nov 24); system font only as the fallback. No Inter.
6. No gradients, glows, sparkles, emoji or hand-drawn annotations (the one exception is the buddy stroke, Nov 22, under "The app": one thin mint stroke from the island, never green, no glow, click-through, fades).
7. Copy: short, calm, plain. At most about 12 words of body per card, and at most one Miyagi line per card.

**Off track has no hue** (Adrian, Sat 5 PM, after apricot still read orange): a hollow white ring and the words "Not yet". Offline is the gray ring. Green still means passed. *(Superseded:)* **Off track is apricot, not amber** (Adrian, Sat 4 PM: the kit's amber `#FFB020` "is the most AI slop yellow"). Off track is now the soft apricot `#FFC4A3` from the pastel family (`brand.offTrack`, `color.amber` in code so call sites didn't change); `#C8693A` for text on a light surface. It still means only one thing: off track. Green still means passed.

**The brand is lowercase** (Adrian, Sat 5 PM): wherever the product names itself it's "miyagi", like the wordmark: "ask miyagi", "ask miyagi anything", "miyagi is offline…", the window title and the app name. Teaching copy (titles, steps, buttons like "Show me") keeps normal sentence case.

**Color, Nov 21** (Michael, after testing the real app: "pastels only on options" is loosened). Pastels now also tint lesson and tool tags, skill tracks, section icons and selected states, in both themes, through `tone` in `core/theme.ts` (`tone.sky | lilac | pink | mint | peach | sand`, each `{ bg, fg, solid }`: a pale wash and the text on it, readable in light and dark). `mint` is teal on purpose, so it never reads as the pass green. Unchanged: green means only passed, "not yet" stays hueless, no red, no yellow, no blue for status, no gradients or glows. **Light and dark are both designed**: every surface follows Settings > Appearance (System, Light, Dark). Light is warm white (window `#F3F2EE`, content `#FFFFFF`, ink text, soft warm shadows), not an inversion. The notch island and the cards that grow out of it stay black in both themes, like the real notch. Depth: `layer` (base, raised, overlay) plus `elevation`; an interactive surface moves one level on hover (`.mg-lift`, `Surface` or `GlassCard lift`).
