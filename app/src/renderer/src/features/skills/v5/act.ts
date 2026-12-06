/**
 * Feature: skills. What the v5 page's buttons do. A skill's button starts its lesson in one click:
 *   a saved lesson     library.start (Continue carries cont, so it opens on the step it was left at)
 *   a catalog lesson   the plan's lesson (plans/store startPlan: plan.start, then that lesson)
 *   none yet           a lesson built for it (learn {query, mode: "lesson"})
 * A lesson stop on the skill's path opens that lesson's card instead (features/lesson-card), like the plan page.
 */
import { startGoal, startSaved } from '../../dashboard/store'
import type { LessonRef } from '../../lesson-card/model'
import { openLessonCard } from '../../lesson-card/store'
import { planById } from '../../plans/catalog'
import { startPlan } from '../../plans/store'
import type { SkillAction, SkillLesson } from './model'

export function startLesson(l: SkillLesson): void {
  const p = l.place
  if (p.kind === 'library') void startSaved(p.id, 'library', !!l.step)
  else if (p.kind === 'plan') {
    const plan = planById(p.planId)
    if (plan) startPlan(plan, p.index)
    else startGoal(l.title, 'library')
  } else startGoal(p.goal, 'library')
}

export const runAction = (a: SkillAction): void => startLesson(a.lesson)

/** The card a lesson stop opens; undefined: a lesson that doesn't exist yet (its stop starts it instead). */
export const cardRef = (l: SkillLesson): LessonRef | undefined => (l.place.kind === 'library' ? { kind: 'library', id: l.place.id } : l.place.kind === 'plan' ? { kind: 'plan', planId: l.place.planId, index: l.place.index } : undefined)

export function openLesson(l: SkillLesson, opener: HTMLElement | null): void {
  const ref = cardRef(l)
  if (ref) openLessonCard(ref, { opener })
  else startLesson(l)
}
