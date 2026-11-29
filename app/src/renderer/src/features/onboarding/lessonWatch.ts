/** Feature: onboarding. Pure (tested in node): the overlay watches permissions while a lesson has a step (store.ts). */
export function lessonWatching(s: { lesson?: unknown; stepId?: unknown }): boolean {
  return !!s.lesson && !!s.stepId
}
