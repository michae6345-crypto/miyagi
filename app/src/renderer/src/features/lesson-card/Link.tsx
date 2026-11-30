/**
 * Feature: lesson-card. A lesson's name as a link that opens its card, for places where the lesson was plain text and
 * the row around it does something else (the Skills table row opens the skill's peek). A real button: keyboard
 * reachable, and its click stops at it so the row's own action doesn't fire too. With no lesson to point at it is
 * the plain text it was.
 */
import type { ReactNode } from 'react'
import type { LibraryItem, PlanState } from '../../../../../../shared/contracts/events'
import { color } from '../../core/theme'
import { isLibraryId } from '../library/sanitize'
import { planById, planForLesson } from '../plans/catalog'
import { usePlans } from '../plans/store'
import type { SkillGraphNode, SkillGraphPick } from '../skills/model'
import type { LessonRef } from './model'
import { openLessonCard } from './store'

export function LessonCardLink({ lesson, children }: { lesson?: LessonRef; children: ReactNode }): ReactNode {
  if (!lesson) return <>{children}</>
  return (
    <button
      type="button"
      data-lesson-card-link
      aria-haspopup="dialog"
      onClick={(e) => {
        e.stopPropagation()
        openLessonCard(lesson, { opener: e.currentTarget })
      }}
      className="inline-block max-w-full cursor-pointer truncate text-left align-middle underline-offset-2 outline-offset-1 hover:underline focus-visible:outline-2 focus-visible:outline-solid"
      style={{ background: 'none', border: 0, padding: 0, font: 'inherit', color: 'inherit', outlineColor: color.text }}
    >
      {children}
    </button>
  )
}

/**
 * A lesson by its title: in one of the learner's plans first (a title like "Strings" is in several catalog plans),
 * else the catalog's (plans/catalog planForLesson).
 */
export function refForTitle(title: string | undefined, mine: readonly PlanState[] = usePlans.getState().mine): LessonRef | undefined {
  const want = title?.trim().toLowerCase()
  if (!want) return undefined
  for (const p of mine) {
    const index = p.lessons.findIndex((l) => l.title.toLowerCase() === want)
    if (index >= 0) return { kind: 'plan', planId: p.catalogId && planById(p.catalogId) ? p.catalogId : p.id, index }
  }
  const plan = planForLesson(want)
  const index = plan ? plan.lessons.findIndex((l) => l.title.toLowerCase() === want) : -1
  return plan && index >= 0 ? { kind: 'plan', planId: plan.id, index } : undefined
}

/**
 * The lesson a Skills row names (the same lesson its Lesson cell shows: the pick's, else the skill's lesson in
 * progress first): a saved lesson by its library id, else the catalog lesson with that title.
 */
export function lessonRefForSkill(n: SkillGraphNode, pick: SkillGraphPick | undefined, items: readonly LibraryItem[]): LessonRef | undefined {
  if (pick) return isLibraryId(pick.libraryId) ? { kind: 'library', id: pick.libraryId } : refForTitle(pick.lessonTitle)
  const l = [...n.lessons].sort((a, b) => Number(b.inProgress) - Number(a.inProgress))[0]
  if (!l) return undefined
  const lib = l.libraryId ?? (items.some((i) => i.id === l.lessonId) ? l.lessonId : undefined)
  if (isLibraryId(lib)) return { kind: 'library', id: lib }
  return refForTitle(l.title)
}

/** A lesson a skill's peek names by title: the skill's own lesson with that title (saved), else the catalog's. */
export function lessonRefForTitle(title: string | undefined, n: SkillGraphNode, items: readonly LibraryItem[]): LessonRef | undefined {
  if (!title) return undefined
  const l = n.lessons.find((x) => x.title === title || items.find((i) => i.id === (x.libraryId ?? x.lessonId))?.title === title)
  const lib = l?.libraryId ?? (l && items.some((i) => i.id === l.lessonId) ? l.lessonId : undefined)
  if (isLibraryId(lib)) return { kind: 'library', id: lib }
  return refForTitle(title)
}
