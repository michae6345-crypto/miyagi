/**
 * library.start's continue flag (Nov 28 / 29 reviews): only a Continue or Resume button asks the engine to continue at
 * the learner's save (the lesson card's Continue lesson too). Start lesson, Ready to run, onboarding, Up next, Plans
 * and Again start fresh at step 1 (a rehearsal ended with End and started again must never resume on old code). Pure:
 * no engine, no window. The last test reads the call sites' source, so a new Continue button that forgets the flag
 * fails here.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { libraryStartPayload } from '../src/renderer/src/features/launcher/libraryStart'

test('a fresh start never carries continue', () => {
  assert.deepEqual(libraryStartPayload('text-nn-from-scratch'), { id: 'text-nn-from-scratch' })
  assert.deepEqual(libraryStartPayload('text-nn-from-scratch', false), { id: 'text-nn-from-scratch' })
})

test('a Continue row sends continue: true', () => {
  assert.deepEqual(libraryStartPayload('text-nn-from-scratch', true), { id: 'text-nn-from-scratch', continue: true })
})

const src = (p: string): string => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')

test('every Continue / Resume button passes the flag, fresh starts do not', () => {
  const f = 'renderer/src/features/'
  assert.match(src(`${f}notch-home/index.tsx`), /startLibraryLesson\(cont\.id, true\)/)
  assert.match(src(`${f}progress/v4/Page.tsx`), /label=\{`Continue \$\{cont\.title\}`\}[^\n]*startSaved\(cont\.libraryId, ROUTE, true\)/)
  const rail = src(`${f}dashboard/Rail.tsx`)
  assert.match(rail, /label="Continue"[^\n]*startSaved\(c\.libraryId, route, true\)/)
  assert.match(rail, /startSaved\(l\.libraryId, route, !!l\.inProgress\)/) // Resume continues, Again starts fresh
  assert.match(rail, /void startSaved\(n\.id, route\) :/) // Up next: fresh
  assert.doesNotMatch(rail, /startSaved\(n\.id, route, /)
  assert.match(src(`${f}dashboard/store.ts`), /invoke<StartReplyWire>\('library:start', libraryId, cont\)/)
  assert.match(src(`${f}library/store.ts`), /invoke<StartReplyWire>\('library:start', id, cont\)/)
  assert.match(src(`${f}library/Home.tsx`), /start\(hero\.id, hero\.kind === 'resume'\)/)
  // The lesson card (features/lesson-card): Continue only for a lesson in progress (model.ts cont: going), else fresh.
  assert.match(src(`${f}lesson-card/store.ts`), /void startSaved\(a\.id, a\.cont\)/)
  assert.match(src(`${f}lesson-card/model.ts`), /action: \{ kind: 'library', id: item\.id, cont: going,/)
  assert.match(src(`${f}launcher/Launcher.tsx`), /onPick=\{\(\) => startCached\(item, true\)\}/)
  assert.match(src('main/features/library.ts'), /cont === true \? \{ id, continue: true \} : \{ id \}/)
})
