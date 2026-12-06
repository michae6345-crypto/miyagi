/**
 * Feature: plans. Browse plans, Duolingo-style (Dec 6): the topic tabs, the four to start with, then every plan as a
 * picture card in three shelves (Coding languages, Apps and tools, Going further), and at the end the two ways to make
 * your own (a playlist link or a goal). A card says only its title and how long; the plan page says the rest.
 */
import { Search, X } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { color, radius2, surface, type2 } from '../../core/theme'
import { PageHeader } from '../shell/ui'
import { planById, PLAN_GROUPS, PLANS, START_HERE, TOPIC_TABS, type CatalogPlan, type PlanTopic } from './catalog'
import { CardGrid, EntryCards, meta, PlanCard, Tabs, useWidth, type Tab } from './ui'
import { Page as MotionPage } from './Motion'

type TopicTab = PlanTopic | 'all'

export function PlansPage(): ReactNode {
  const [topic, setTopic] = useState<TopicTab>('all')
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [ref, w] = useWidth<HTMLDivElement>()
  const q = query.trim().toLowerCase()
  const shown = useMemo(
    () => PLANS.filter((p) => (topic === 'all' || p.topic === topic) && (!q || `${p.title} ${p.tool.label} ${p.project.title}`.toLowerCase().includes(q))),
    [topic, q]
  )
  const tabs: Tab<TopicTab>[] = TOPIC_TABS.map((t) => ({ id: t.id, label: t.label, count: t.id === 'all' ? PLANS.length : PLANS.filter((p) => p.topic === t.id).length })).filter((t) => t.count > 0)
  const cols = w < 560 ? 1 : w < 820 ? 2 : 3

  return (
    <MotionPage ref={ref} data-plans-page className="flex flex-col" style={{ gap: 28 }}>
      <PageHeader title="Plans" lede="Pick one. Each ends with something you made." />
      <Tabs
        label="Plan topics"
        tabs={tabs}
        value={topic}
        onChange={setTopic}
        right={
          searching ? (
            <span className="relative flex items-center">
              <Search aria-hidden size={14} strokeWidth={1.8} className="pointer-events-none absolute" style={{ left: 8, color: color.label }} />
              <input
                autoFocus
                type="search"
                aria-label="Search plans"
                className="[&::-webkit-search-cancel-button]:hidden"
                placeholder="Search plans"
                value={query}
                onChange={(e) => setQuery(e.target.value.slice(0, 80))}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation()
                    setQuery('')
                    setSearching(false)
                  }
                }}
                style={{ width: 200, height: 28, padding: '0 30px 0 28px', borderRadius: radius2.control, background: surface.well, border: 0, boxShadow: `inset 0 0 0 1px ${surface.border}`, color: color.text, fontSize: type2.sm, outline: 'none' }}
              />
              <button type="button" aria-label="Close search" onClick={() => (setQuery(''), setSearching(false))} className="absolute flex cursor-pointer items-center justify-center" style={{ right: 2, width: 24, height: 24, background: 'none', border: 0, padding: 0, color: color.label }}>
                <X size={14} />
              </button>
            </span>
          ) : (
            <button type="button" aria-label="Search plans" onClick={() => setSearching(true)} className="flex cursor-pointer items-center justify-center" style={{ width: 28, height: 28, background: 'none', border: 0, borderRadius: radius2.control, color: color.label }}>
              <Search size={16} strokeWidth={1.8} />
            </button>
          )
        }
      />
      {topic === 'all' && !q && (
        <section>
          <GroupHead>Start here</GroupHead>
          <CardGrid cols={cols === 3 ? 4 : cols}>
            {START_HERE.map((id) => planById(id))
              .filter((p): p is CatalogPlan => !!p)
              .map((p) => (
                <PlanCard key={p.id} plan={p} />
              ))}
          </CardGrid>
        </section>
      )}
      {PLAN_GROUPS.map((g) => {
        const plans = shown.filter(g.match).sort((a, b) => a.title.localeCompare(b.title, 'en', { sensitivity: 'base' }))
        if (!plans.length) return null
        return (
          <section key={g.id} data-plan-group={g.label}>
            <GroupHead>{g.label}</GroupHead>
            <CardGrid cols={cols}>
              {plans.map((p) => (
                <PlanCard key={p.id} plan={p} />
              ))}
            </CardGrid>
          </section>
        )
      })}
      {!shown.length && (
        <p className="m-0" style={meta}>
          No plans match.
        </p>
      )}
      <section>
        <GroupHead>Or make your own</GroupHead>
        <EntryCards />
      </section>
    </MotionPage>
  )
}

/** A group's title: big enough that the page reads as a few shelves of pictures. */
function GroupHead({ children }: { children: ReactNode }): ReactNode {
  return (
    <h2 className="m-0" style={{ fontSize: type2.lg, lineHeight: '24px', fontWeight: 600, color: color.text, marginBottom: 16 }}>
      {children}
    </h2>
  )
}
