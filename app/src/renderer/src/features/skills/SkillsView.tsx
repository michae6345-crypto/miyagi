/**
 * Feature: skills. The Skills page, v5 (the founder, Dec 6: "super hard to navigate... actually have people continue
 * from their skills and lessons"). It answers three questions at a glance:
 *
 *   What do I do next?          Keep going: the skill you were last working on, its lesson and step, Continue
 *   What am I working on / good at?  three counts, then one big tile per topic with a ring that fills green
 *   What goes stale?            Practice: mastered skills due for a review or untouched for a while
 *
 * A tile opens the topic (its skills as a path); a stop opens the skill (its lessons as a path, one button). Every
 * skill's button starts a lesson in one click (v5/model.ts actionFor), a locked one the skill it needs first. The old
 * Path | Map | List views (flat/, ListView.tsx) are retired.
 */
import { useEffect, useMemo, type ReactNode } from 'react'
import { color, type2 } from '../../core/theme'
import { QuietButton } from '../../core/ui/buttons'
import { MiyagiMark } from '../../core/ui/Mark'
import { Skeleton } from '../library/parts'
import { useShell, setPage } from '../shell/store'
import { PageColumn, V4_W } from '../shell/ui'

/** The page's column: the v4 column (V4_W), so the title and the content start where every v4 page's do (MIC-54). */
const COL = { maxWidth: V4_W }

/** While the first `progress` is on its way: a lede and three rows that breathe (no bare title, no hue). */
export function SkillsSkeleton(): ReactNode {
  return (
    <PageColumn wide style={COL}>
      <div data-shell-skills-loading aria-busy aria-label="Loading your skills" className="flex flex-col" style={{ gap: 12 }}>
        <Skeleton h={20} w={240} />
        <Skeleton h={14} w={160} />
        <div style={{ height: 12 }} />
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} h={44} />
        ))}
      </div>
    </PageColumn>
  )
}
import type { SkillGraph } from './model'
import { select, setQuery, showTools, useSkills, openGroup } from './store'
import { useDash } from '../dashboard/store'
import { refresh, useLibrary } from '../library/store'
import { emptyLines } from './copy'
import { findSkill } from './go'
import { groupsOf, withCatalog } from './v5/model'
import { GroupPage, SkillPage, SkillsHome, StartCards, type Ctx } from './v5/views'

/**
 * The shell header's right side on the Skills page. v5: nothing; the page's one primary is its own Continue (the Keep
 * going card, a topic's Continue, a skill's button), so the header no longer repeats it.
 */
export function SkillsHeaderTools(): ReactNode {
  return null
}

/**
 * No skills at all yet: the bonsai, one line, four plans to start from (big pictures), Browse lessons. Arriving from a clicked skill (go.ts showSkill sets
 * the search to its label), the page names that skill rather than a bare "No skills yet".
 */
function NoSkills({ wanted }: { wanted?: string }): ReactNode {
  const { title, line } = emptyLines(wanted)
  return (
    <PageColumn wide style={COL}>
      <div data-shell-skills-empty={wanted?.trim() ? 'wanted' : ''} className="flex flex-col items-start" style={{ gap: 8 }}>
        <MiyagiMark size={40} />
        <span className="font-semibold" style={{ marginTop: 8, fontSize: type2.lg, color: color.text }}>
          {title}
        </span>
        <span style={{ fontSize: type2.sm, color: color.label, maxWidth: 360 }}>{line}</span>
      </div>
      <StartCards />
      <div style={{ marginTop: 20 }}>
        <QuietButton label="Browse lessons" onClick={() => setPage('lessons')} />
      </div>
    </PageColumn>
  )
}

const NO_NEXT: never[] = []

/**
 * v5 (the founder, Dec 6): home → a topic → a skill, each with one thing to press (v5/views.tsx). A skill picked from
 * elsewhere (go.ts showSkill) opens its page; Back and Esc go up one level.
 */
export function SkillsView({ g: raw, now }: { g: SkillGraph | undefined; now: number }): ReactNode {
  // Each topic with every skill its plan teaches, not only the ones met so far (v5/model withCatalog).
  const g = useMemo(() => (raw ? withCatalog(raw) : raw), [raw])
  const query = useSkills((s) => s.query)
  const selected = useSkills((s) => s.selected)
  const group = useSkills((s) => s.group)
  const active = useShell((s) => s.page === 'skills')
  const items = useLibrary((s) => s.items)
  const next = useDash((s) => s.data?.next) ?? NO_NEXT

  // The saved lessons tell each skill's lesson its step (Continue at step 4); ask for them if no page has yet.
  useEffect(() => {
    if (!useLibrary.getState().items.length) void refresh()
  }, [])

  // Esc: one level up (the skill, then the topic), then clears a search. Only while this page is on show.
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      const s = useSkills.getState()
      if (s.selected) select(undefined)
      else if (s.group) openGroup(undefined)
      else if (s.query) setQuery('')
      else return
      e.preventDefault()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [active])

  useEffect(() => {
    showTools(false)
  }, [])

  if (!g || !g.nodes.length) return <NoSkills wanted={query} />

  const ctx: Ctx = { g, items, next, now }
  const groups = groupsOf(g)
  const skill = selected ? g.byId[selected] : undefined
  const topic = group ? groups.find((x) => x.id === group) : undefined
  // A search that names a skill opens it; one the graph doesn't have yet is said on the home page.
  const hit = !skill && query ? findSkill(g, { label: query }) : undefined
  const shown = skill ?? (hit ? g.byId[hit] : undefined)
  const openSkill = (id: string): void => useSkills.setState({ selected: id, query: '' })
  const top = (id: string): void => {
    document.querySelector('[data-skills-page]')?.scrollTo?.({ top: 0 })
    openSkill(id)
  }

  let body: ReactNode
  if (shown) {
    // Back from a skill: to the topic page it came from, else the home page.
    const back = group && topic ? topic.label : 'Skills'
    body = <SkillPage key={shown.id} ctx={ctx} n={shown} back={back} onBack={() => (group && topic ? select(undefined) : openGroup(undefined))} onSkill={top} />
  } else if (topic) body = <GroupPage key={topic.id} ctx={ctx} group={topic} onBack={() => openGroup(undefined)} onSkill={top} />
  else body = <SkillsHome ctx={ctx} wanted={query && !hit ? query : undefined} onGroup={(id) => openGroup(id)} onSkill={top} />

  return (
    <div data-skills-page={shown ? 'skill' : topic ? 'group' : 'home'} className="relative h-full min-h-0 overflow-y-auto">
      <PageColumn wide top={8} bottom={56} style={COL}>
        {body}
      </PageColumn>
    </div>
  )
}
