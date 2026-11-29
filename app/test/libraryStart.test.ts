/**
 * library.start's continue flag (Nov 28 review): only a Continue row asks the engine to continue at the learner's
 * save. Start lesson, Ready to run, onboarding, Up next and Plans start fresh at step 1 (a rehearsal ended with End
 * and started again must never resume on old code). Pure: no engine, no window.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { libraryStartPayload } from '../src/renderer/src/features/launcher/libraryStart'

test('a fresh start never carries continue', () => {
  assert.deepEqual(libraryStartPayload('text-nn-from-scratch'), { id: 'text-nn-from-scratch' })
  assert.deepEqual(libraryStartPayload('text-nn-from-scratch', false), { id: 'text-nn-from-scratch' })
})

test('a Continue row sends continue: true', () => {
  assert.deepEqual(libraryStartPayload('text-nn-from-scratch', true), { id: 'text-nn-from-scratch', continue: true })
})
