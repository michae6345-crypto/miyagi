# App logos on the quiz's "Which apps do you use?" tiles

The makers' own marks, unaltered, shown at 20 px on a white chip next to the app's name (nominative use: they say
which app a tile means). Rendered as `<img>`, so nothing inside a file runs. A missing file falls back to a neutral
glyph (Logo.tsx), so adding an app never waits on its logo.

| id | file | source |
|---|---|---|
| vscode | vscode.svg | Wikimedia Commons, "Visual Studio Code 1.35 icon.svg" (Microsoft) |
| excel | excel.svg | Microsoft Office brand icons CDN (res-1.cdn.office.net, excel_48x1.svg) |
| sheets | sheets.svg | Wikimedia Commons, "Google Sheets 2020 Logo.svg" (Google) |
| figma | figma.svg | Wikimedia Commons, "Figma-logo.svg" |
| blender | blender.svg | Wikimedia Commons, "Blender logo no text.svg" (Blender Foundation) |
| freecad | freecad.svg | FreeCAD repository, src/Gui/Icons/freecad.svg (LGPL) |
| jupyter, unity, xcode, arduino, godot, docker, rstudio | *.svg | Simple Icons 13.21.0 (CC0), in each brand's own color |
| photoshop, illustrator, premiere, davinci, canva, notion, chrome, unreal, autocad | *.svg | Simple Icons 13.21.0 (CC0), brand colors ("teach next" votes) |
| powerpoint, word | *.svg | Microsoft Office brand icons CDN (res-1.cdn.office.net) |
| fusion | fusion.svg | devicon (MIT) via Iconify, `devicon:fusion`: Autodesk Fusion's app icon |
| onshape | onshape.png | Onshape's own site: its 180 px apple-touch-icon, scaled to 64 px |
| solidworks | solidworks.svg | Simple Icons `dassaultsystemes` (CC0): the 3DS mark on SolidWorks' logo (the full SolidWorks icon wasn't reachable) |
| terminal | (none) | Apple doesn't publish Terminal's icon; the tile shows a terminal glyph (NO_LOGO_YET in test/onboardingQuiz.test.ts). |

Before launch: check each maker's brand guidelines (Microsoft, Google, Autodesk, Blender, Unity and Apple publish
them). Most allow the logo to identify the app; none allow changing it.

## Adding an integration
The test "every app miyagi teaches is in the questionnaire" fails when a plan in plans/catalog.json or an app in
apps/model.ts has no quiz entry, and says what to add. An app in UPCOMING_APPS that gets plans must move up.
1. Add one entry to `QUIZ_APPS` in `../answers.ts` (id, label, tone, the catalog tool ids it means).
2. Drop its logo here as `<id>.svg`. That's it: the tile, the recommendations and the tests pick it up.
3. If it's an app miyagi supports fully (a sidebar app), it also needs its entry in `features/apps/model.ts` APPS.
