/**
 * The library.start payload (pure, no imports). `continue: true` only from a Continue row (the launcher's Continue
 * rows, Home's Continue button): the engine then continues the lesson at the learner's save, their files kept.
 * Every other start (Start lesson, Ready to run, onboarding, Up next, Plans) leaves it out: a fresh start at step 1.
 */
export function libraryStartPayload(id: string, cont = false): { id: string; continue?: true } {
  return cont ? { id, continue: true } : { id }
}
