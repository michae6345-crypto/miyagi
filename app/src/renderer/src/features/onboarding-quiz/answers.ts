/**
 * Feature: onboarding-quiz. The questions and the answers, as plain data with no imports, so the renderer, the main
 * process (src/main/features/onboarding-quiz.ts saves them to userData/quiz.json) and the tests share one definition.
 *
 *   QUIZ_APPS      the app tiles: add an integration here (one entry) plus its logo at logos/<id>.svg
 *   QUESTIONS      the four screens, in order
 *   cleanAnswers   answers from storage, disk or another window (untrusted): known ids only
 *   toggle / clearQuestion / picked   what a tap, a Skip and a tile's state mean
 */

// ---- the questions -------------------------------------------------------------------------------------------------

export type TopicId = 'code' | 'data' | 'ai' | '3d' | 'cad' | 'sheets' | 'design' | 'games'
/** An app answer: any id in QUIZ_APPS (data-driven, so adding an integration is one entry there). */
export type AppId = string
export type LevelId = 'new' | 'dabbled' | 'basics'
export type WhyId = 'school' | 'work' | 'project' | 'fun'

/** A tile's pastel (BRAND.md: pastels are for options; these answers are options). Ink text on every one. */
export type TileTone = 'sky' | 'lilac' | 'pink' | 'seafoam' | 'peach' | 'sand'

export type QuizOption<Id extends string = string> = { id: Id; label: string; tone: TileTone }
export type QuestionId = 'topics' | 'apps' | 'level' | 'why' | 'wish'
/**
 * One screen. cols: tiles per row (default 2 for a multi question, 1 for a single one). `also`: a second, smaller
 * single-answer question on the same screen (a row of chips under the tiles), so the quiz stays short.
 */
export type Question = {
  id: QuestionId
  title: string
  lede: string
  multi: boolean
  options: ReadonlyArray<QuizOption>
  cols?: 1 | 2 | 3 | 4
  also?: { id: 'why'; label: string; options: ReadonlyArray<QuizOption> }
}

export const TOPICS: ReadonlyArray<QuizOption<TopicId>> = [
  { id: 'code', label: 'Coding', tone: 'sky' },
  { id: 'data', label: 'Data and charts', tone: 'seafoam' },
  { id: 'ai', label: 'AI', tone: 'lilac' },
  { id: '3d', label: '3D', tone: 'peach' },
  { id: 'cad', label: 'CAD and 3D printing', tone: 'sand' },
  { id: 'sheets', label: 'Spreadsheets', tone: 'seafoam' },
  { id: 'design', label: 'Design', tone: 'pink' },
  { id: 'games', label: 'Games', tone: 'sky' }
]

/**
 * The apps the "Which apps do you use?" screen offers, in order: THE ONE LIST TO EDIT TO ADD AN INTEGRATION.
 *   id      the answer's id (stored); also the logo's file name: logos/<id>.svg (Logo.tsx finds it by itself)
 *   label   the tile's words (the app's own name)
 *   tone    the tile's pastel
 *   tools   the catalog tool ids (plans/catalog.json `tool.id`) this app means: its plans rank first when picked
 *   code    true: picking it keeps the VS Code setup step (VS Code itself, Jupyter)
 * An app with no plans in the catalog yet still works: it's saved and shown, it just doesn't move Home.
 */
export type QuizApp = QuizOption<AppId> & { tools: readonly string[]; code?: boolean }
export const QUIZ_APPS: readonly QuizApp[] = [
  { id: 'vscode', label: 'VS Code', tone: 'sky', tools: ['vscode'], code: true },
  { id: 'jupyter', label: 'Jupyter', tone: 'peach', tools: ['jupyter'], code: true },
  { id: 'blender', label: 'Blender', tone: 'peach', tools: ['blender'] },
  { id: 'freecad', label: 'FreeCAD', tone: 'sand', tools: ['freecad'] },
  { id: 'fusion', label: 'Fusion', tone: 'pink', tools: ['fusion'] },
  { id: 'excel', label: 'Excel', tone: 'seafoam', tools: ['excel'] },
  { id: 'sheets', label: 'Sheets', tone: 'seafoam', tools: ['sheets'] },
  { id: 'figma', label: 'Figma', tone: 'lilac', tools: ['figma'] },
  { id: 'unity', label: 'Unity', tone: 'sky', tools: ['unity'] },
  { id: 'godot', label: 'Godot', tone: 'sky', tools: ['godot'] },
  { id: 'unreal', label: 'Unreal Engine', tone: 'lilac', tools: ['unreal'] },
  { id: 'xcode', label: 'Xcode', tone: 'lilac', tools: ['xcode'] },
  { id: 'arduino', label: 'Arduino', tone: 'seafoam', tools: ['arduino'] },
  { id: 'terminal', label: 'Terminal', tone: 'sand', tools: ['terminal'], code: true },
  { id: 'docker', label: 'Docker', tone: 'sky', tools: ['docker'] },
  { id: 'rstudio', label: 'RStudio', tone: 'lilac', tools: ['rstudio'] },
  { id: 'onshape', label: 'Onshape', tone: 'sand', tools: ['onshape'] }
]

/**
 * Apps miyagi doesn't teach yet, for the last question ("What should we add next?"): the learner's picks are a
 * vote for which integration to build next (docs/INTEGRATIONS.md "Next apps, ranked"). When one of these ships (it
 * gets a plan in plans/catalog.json), MOVE its entry up into QUIZ_APPS with its catalog tools: the test
 * "every app miyagi teaches is in the questionnaire" fails until it's moved. Logos: logos/<id>.svg, as above.
 */
/** `tools`: the catalog / integrationFor tool ids it will have (apps/model.ts), when they differ from the id. */
export const UPCOMING_APPS: ReadonlyArray<QuizOption<AppId> & { tools?: readonly string[] }> = [
  { id: 'photoshop', label: 'Photoshop', tone: 'sky' },
  { id: 'illustrator', label: 'Illustrator', tone: 'peach' },
  { id: 'premiere', label: 'Premiere Pro', tone: 'lilac', tools: ['premiere-pro'] },
  { id: 'davinci', label: 'DaVinci', tone: 'sand', tools: ['davinci-resolve'] },
  { id: 'canva', label: 'Canva', tone: 'seafoam' },
  { id: 'powerpoint', label: 'PowerPoint', tone: 'peach' },
  { id: 'word', label: 'Word', tone: 'sky' },
  { id: 'notion', label: 'Notion', tone: 'sand' },
  { id: 'chrome', label: 'Chrome', tone: 'sky', tools: ['browser'] },
  { id: 'autocad', label: 'AutoCAD', tone: 'pink' },
  { id: 'solidworks', label: 'SolidWorks', tone: 'sand' }
]
/** The tiles of the apps question (the registry above, as options). */
export const APP_OPTIONS: ReadonlyArray<QuizOption<AppId>> = QUIZ_APPS

export const LEVELS: ReadonlyArray<QuizOption<LevelId>> = [
  { id: 'new', label: 'Brand new', tone: 'seafoam' },
  { id: 'dabbled', label: 'I’ve dabbled', tone: 'sky' },
  { id: 'basics', label: 'I know the basics', tone: 'lilac' }
]

export const WHYS: ReadonlyArray<QuizOption<WhyId>> = [
  { id: 'school', label: 'School', tone: 'sky' },
  { id: 'work', label: 'Work', tone: 'sand' },
  { id: 'project', label: 'A project', tone: 'peach' },
  { id: 'fun', label: 'For fun', tone: 'pink' }
]

export const QUESTIONS: readonly Question[] = [
  { id: 'topics', title: 'What do you want to learn?', lede: 'Pick as many as you like.', multi: true, options: TOPICS },
  { id: 'apps', title: 'Which apps do you use?', lede: 'Or want to. Pick any.', multi: true, options: APP_OPTIONS, cols: 4 },
  { id: 'level', title: 'How new are you to this?', lede: 'There’s no wrong answer.', multi: false, options: LEVELS, also: { id: 'why', label: 'It’s for', options: WHYS } },
  { id: 'wish', title: 'What should we add next?', lede: 'We’re adding apps. Vote for any.', multi: true, options: UPCOMING_APPS, cols: 4 }
]

// ---- the answers ---------------------------------------------------------------------------------------------------

/** wish: apps the learner wants miyagi to teach next (UPCOMING_APPS ids); absent = not answered. */
export type QuizAnswers = { topics: TopicId[]; apps: AppId[]; level?: LevelId; why?: WhyId; wish?: AppId[] }
export const NO_ANSWERS: QuizAnswers = { topics: [], apps: [] }

const ids = <T extends string>(list: ReadonlyArray<QuizOption<T>>): readonly T[] => list.map((o) => o.id)
function cleanList<T extends string>(raw: unknown, allowed: readonly T[]): T[] {
  if (!Array.isArray(raw)) return []
  return allowed.filter((id) => raw.includes(id))
}
const cleanOne = <T extends string>(raw: unknown, allowed: readonly T[]): T | undefined => allowed.find((id) => id === raw)

/** Answers from storage or the `storage` event (untrusted): known ids only, in the questions' order. */
export function cleanAnswers(raw: unknown): QuizAnswers {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const out: QuizAnswers = { topics: cleanList(o.topics, ids(TOPICS)), apps: cleanList(o.apps, ids(APP_OPTIONS)) }
  const level = cleanOne(o.level, ids(LEVELS))
  const why = cleanOne(o.why, ids(WHYS))
  const wish = cleanList(o.wish, ids(UPCOMING_APPS))
  if (level) out.level = level
  if (why) out.why = why
  if (wish.length) out.wish = wish
  return out
}

export const isEmpty = (a: QuizAnswers): boolean => !a.topics.length && !a.apps.length && !a.level && !a.why && !a.wish?.length

/** What one question's answer is now (its ids, a single answer as a list of one). */
export function picked(a: QuizAnswers, q: QuestionId): string[] {
  if (q === 'topics') return [...a.topics]
  if (q === 'apps') return [...a.apps]
  if (q === 'wish') return [...(a.wish ?? [])]
  const v = a[q]
  return v ? [v] : []
}

/** Tap a tile: a multi question toggles it, a single one picks it (tapping the picked one clears it). */
export function toggle(a: QuizAnswers, q: QuestionId, id: string): QuizAnswers {
  if (q === 'topics') {
    const next = a.topics.includes(id as TopicId) ? a.topics.filter((x) => x !== id) : [...a.topics, id as TopicId]
    return { ...a, topics: cleanList(next, ids(TOPICS)) }
  }
  if (q === 'apps') {
    const next = a.apps.includes(id as AppId) ? a.apps.filter((x) => x !== id) : [...a.apps, id as AppId]
    return { ...a, apps: cleanList(next, ids(APP_OPTIONS)) }
  }
  if (q === 'wish') {
    const cur = a.wish ?? []
    const wish = cleanList(cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id], ids(UPCOMING_APPS))
    const out: QuizAnswers = { ...a, wish }
    if (!wish.length) delete out.wish
    return out
  }
  const out = { ...a }
  if (q === 'level') {
    const v = cleanOne(id, ids(LEVELS))
    if (!v || a.level === v) delete out.level
    else out.level = v
  } else {
    const v = cleanOne(id, ids(WHYS))
    if (!v || a.why === v) delete out.why
    else out.why = v
  }
  return out
}

/** Skip: this question unanswered. */
export function clearQuestion(a: QuizAnswers, q: QuestionId): QuizAnswers {
  if (q === 'topics' || q === 'apps') return { ...a, [q]: [] }
  if (q === 'wish') {
    const out = { ...a }
    delete out.wish
    return out
  }
  const out = { ...a }
  delete out[q]
  return out
}

// ---- a saved copy ----------------------------------------------------------------------------------------------------

/** A saved copy of the answers. `seen`: the questions were shown once. `at`: when it was saved (ms); 0 = never. */
export type Saved = { answers: QuizAnswers; seen: boolean; at: number }

/** A saved copy from localStorage, disk or another window (untrusted). */
export function cleanSaved(raw: unknown): Saved {
  const o = raw && typeof raw === 'object' ? (raw as { answers?: unknown; seen?: unknown; at?: unknown }) : {}
  const at = typeof o.at === 'number' && Number.isFinite(o.at) && o.at > 0 ? o.at : 0
  return { answers: cleanAnswers(o.answers), seen: o.seen === true, at }
}

/** The newer of two copies (the disk copy wins a tie: it's the durable one). */
export const newer = (local: Saved, disk: Saved): Saved => (disk.at >= local.at && disk.at > 0 ? disk : local)
