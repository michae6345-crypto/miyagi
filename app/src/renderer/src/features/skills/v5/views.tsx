/**
 * Feature: skills. The Skills page, v5 (the founder, Dec 6). Three levels, each with one thing to press:
 *
 *   home    Keep going (the skill you were last working on, its lesson, Continue) · three counts · Practice (skills
 *           going stale) · Your skills: one big tile per topic with its picture and a ring
 *   topic   its picture, ring and name, Continue <next skill>, then its skills as a path of round stops
 *   skill   a big badge, its state, the one button (Continue / Start / Practice / Start <what it needs> first), what
 *           it needs, then the lessons that grow it as a small path (a stop opens that lesson's card)
 *
 * Back (and Esc) goes up one level. Words stay short: names and counts, no tables.
 */
import { Check, Lock, Play, RotateCcw } from 'lucide-react'
import { motion } from 'motion/react'
import type { ReactNode } from 'react'
import type { LibraryItem } from '../../../../../../../shared/contracts/events'
import { color, surface, tone, type2 } from '../../../core/theme'
import { PrimaryButton, QuietButton } from '../../../core/ui/buttons'
import { riseIn } from '../../../core/ui/motion'
import { useDash } from '../../dashboard/store'
import type { DashNext } from '../../dashboard/types'
import { useCardSurface } from '../../library/home/Top'
import { LessonPath } from '../../plans/Path'
import { GrowBar, Page, Shelf, liftCard } from '../../plans/Motion'
import { START_HERE, planById, type CatalogPlan } from '../../plans/catalog'
import { openPlan } from '../../plans/store'
import { Thumb, artFor } from '../../plans/Thumb'
import type { SkillGraph, SkillGraphNode } from '../model'
import { useSkillProof } from '../proof'
import { openLesson, runAction } from './act'
import { actionFor, actionLabel, counts, groupsOf, keepGoing, lessonsFor, practiceList, stateWord, type SkillAction, type SkillGroup } from './model'
import { BackLink, GroupThumb, GroupTile, Ring, SkillPath } from './parts'

export type Ctx = { g: SkillGraph; items: readonly LibraryItem[]; next: readonly DashNext[]; now: number }

const h2 = { fontSize: type2.lg, lineHeight: '24px', fontWeight: 650, letterSpacing: '-0.01em', color: color.text, margin: 0 } as const

/** The busy state of a skill's button: its saved lesson is starting. */
function useBusy(a: SkillAction): boolean {
  const starting = useDash((s) => s.starting)
  return a.lesson.place.kind === 'library' && starting === a.lesson.place.id
}

/** `named`: say the skill too ("Continue Broadcasting"), where the button sits away from the skill's name. */
function ActionButton({ a, size = 'lg', named = false }: { a: SkillAction; size?: 'md' | 'lg'; named?: boolean }): ReactNode {
  const busy = useBusy(a)
  const icon = a.kind === 'practice' ? RotateCcw : Play
  const label = named && a.kind !== 'needs' ? `${actionLabel(a)} ${a.skill.label}` : actionLabel(a)
  return <PrimaryButton label={label} icon={icon} size={size} busy={busy} onClick={() => runAction(a)} title={`${label}: ${a.lesson.title}`} />
}

/** "Step 4 of 7 · Code your first neural network" (or just the lesson's name). */
function lessonLine(a: SkillAction): string {
  const l = a.lesson
  return l.step ? `${l.title} · Step ${l.step.index + 1} of ${l.step.total}` : l.title
}

// ---- home -------------------------------------------------------------------------------------------------------------

export function SkillsHome({ ctx, onGroup, onSkill, wanted }: { ctx: Ctx; onGroup: (id: string) => void; onSkill: (id: string) => void; wanted?: string }): ReactNode {
  const { g, items, next, now } = ctx
  const groups = groupsOf(g)
  const keep = keepGoing(g, items, next)
  const c = counts(g, now)
  const practice = practiceList(g, now, 6)
  return (
    <Page className="flex flex-col" style={{ gap: 28 }} data-skills-v5="home">
      {wanted && <NotYet label={wanted} />}
      {keep && <KeepGoingCard ctx={ctx} skill={keep.skill} group={keep.group} a={keep.action} first={keep.first} onOpen={() => onSkill(keep.skill.id)} />}
      <Counts mastered={c.mastered} working={c.working} practice={c.practice} />
      <section aria-labelledby="skills-groups" className="flex flex-col" style={{ gap: 12 }}>
        <h2 id="skills-groups" style={h2}>
          Your skills
        </h2>
        <Shelf className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 16 }}>
          {groups.map((x) => (
            <GroupTile key={x.id} group={x} onOpen={() => onGroup(x.id)} />
          ))}
        </Shelf>
      </section>
      {practice.length > 0 && (
        <section aria-labelledby="skills-practice" className="flex flex-col" style={{ gap: 12 }} data-skills-practice>
          <h2 id="skills-practice" style={h2}>
            Practice to keep them fresh
          </h2>
          <Shelf className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(270px, 1fr))', gap: 12 }}>
            {practice.map((p) => (
              <PracticeCard key={p.skill.id} n={p.skill} days={p.days} ctx={ctx} onOpen={() => onSkill(p.skill.id)} />
            ))}
          </Shelf>
        </section>
      )}
    </Page>
  )
}

/** The one big card: what to do next, in one click. */
function KeepGoingCard({ skill, group, a, first, onOpen }: { ctx: Ctx; skill: SkillGraphNode; group?: SkillGroup; a: SkillAction; first: boolean; onOpen: () => void }): ReactNode {
  const card = useCardSurface()
  const step = a.lesson.step
  const f = step ? step.index / step.total : skill.evidence ? skill.evidence.done / Math.max(1, skill.evidence.total) : undefined
  const kicker = first ? 'Start here' : a.kind === 'continue' ? 'Keep going' : 'Up next'
  return (
    <motion.section {...riseIn} aria-labelledby="skills-keep" data-skills-keep={skill.id} className="mg-lift relative flex flex-wrap items-center overflow-hidden" style={{ ...card, borderRadius: 16, padding: 16, columnGap: 22, rowGap: 16 }}>
      {group && (
        <span className="shrink-0" style={{ width: 'min(240px, 100%)' }}>
          <GroupThumb group={group} w="100%" radius={12} />
        </span>
      )}
      <div className="flex min-w-0 flex-1 flex-col" style={{ minWidth: 200, gap: 8 }}>
        <span style={{ fontSize: type2.sm, fontWeight: 600, color: color.label }}>
          {kicker}
          {group ? ` · ${group.label}` : ''}
        </span>
        <button type="button" id="skills-keep" onClick={onOpen} className="m-0 cursor-pointer p-0 text-left" style={{ background: 'none', border: 0, color: color.text, fontSize: 24, lineHeight: 1.2, fontWeight: 650, letterSpacing: '-0.015em' }}>
          {a.kind === 'needs' ? a.skill.label : skill.label}
        </button>
        <span className="truncate" title={lessonLine(a)} style={{ fontSize: type2.sm, color: color.label }}>
          {lessonLine(a)}
        </span>
        {f !== undefined && (
          <span className="flex">
            <GrowBar fraction={f} maxWidth={320} label={`${Math.round(f * 100)}% done`} />
          </span>
        )}
        <span className="flex" style={{ marginTop: 4 }}>
          <ActionButton a={a} />
        </span>
      </div>
    </motion.section>
  )
}

/** Mastered · Working on · To practice, as three big numbers. Green only on mastered. */
function Counts({ mastered, working, practice }: { mastered: number; working: number; practice: number }): ReactNode {
  const box = { background: surface.row, boxShadow: `inset 0 0 0 1px ${surface.border}`, borderRadius: 14, padding: '12px 16px', gap: 12 } as const
  const item = (n: number, word: string, icon: ReactNode, key: string): ReactNode => (
    <div key={key} className="flex flex-1 items-center" style={{ ...box, minWidth: 150 }} data-skills-count={key}>
      {icon}
      <span className="flex flex-col">
        <span style={{ fontSize: 24, lineHeight: '28px', fontWeight: 700, color: color.text, fontVariantNumeric: 'tabular-nums' }}>{n}</span>
        <span style={{ fontSize: type2.sm, lineHeight: '18px', color: color.label }}>{word}</span>
      </span>
    </div>
  )
  const disc = (bg: string, fg: string, I: typeof Check): ReactNode => (
    <span aria-hidden className="flex shrink-0 items-center justify-center" style={{ width: 36, height: 36, borderRadius: 999, background: bg, color: fg }}>
      <I size={18} strokeWidth={2.8} fill={I === Play ? 'currentColor' : 'none'} style={I === Play ? { marginLeft: 2 } : undefined} />
    </span>
  )
  return (
    <div className="flex flex-wrap" style={{ gap: 12 }} aria-label="Your skills in numbers">
      {item(mastered, 'mastered', disc(color.green, color.onGreen, Check), 'mastered')}
      {item(working, 'working on', disc(color.accent, color.onAccent, Play), 'working')}
      {item(practice, 'to practice', disc(tone.peach.bg, tone.peach.fg, RotateCcw), 'practice')}
    </div>
  )
}

function PracticeCard({ n, days, ctx, onOpen }: { n: SkillGraphNode; days?: number; ctx: Ctx; onOpen: () => void }): ReactNode {
  const a = actionFor(n, ctx.g, ctx.items, ctx.next)
  const busy = useBusy(a)
  return (
    <div data-skills-practice-card={n.id} className="flex items-center" style={{ gap: 12, padding: 12, borderRadius: 14, background: surface.row, boxShadow: `inset 0 0 0 1px ${surface.border}` }}>
      <span aria-hidden className="flex shrink-0 items-center justify-center" style={{ width: 40, height: 40, borderRadius: 12, background: tone.peach.bg, color: tone.peach.fg }}>
        <RotateCcw size={18} strokeWidth={2.4} />
      </span>
      <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 cursor-pointer flex-col text-left" style={{ background: 'none', border: 0, padding: 0, color: color.text }}>
        <span style={{ fontSize: type2.body, lineHeight: '20px', fontWeight: 600, overflowWrap: 'anywhere' }}>
          {n.label}
        </span>
        {days !== undefined && <span style={{ fontSize: type2.sm, color: color.label, whiteSpace: 'nowrap' }}>{days === 1 ? 'Yesterday' : `${days} days ago`}</span>}
      </button>
      <QuietButton label="Practice" busy={busy} onClick={() => runAction(a)} title={`Practice ${n.label}: ${a.lesson.title}`} />
    </div>
  )
}

/** Arriving from a skill the graph doesn't have yet (a chip elsewhere): say so, and offer to learn it. */
function NotYet({ label }: { label: string }): ReactNode {
  return (
    <div data-skills-notyet className="flex flex-wrap items-center" style={{ gap: 12, padding: '12px 16px', borderRadius: 14, background: surface.row, boxShadow: `inset 0 0 0 1px ${surface.border}` }}>
      <span className="min-w-0 flex-1" style={{ fontSize: type2.body, color: color.text }}>
        <b style={{ fontWeight: 600 }}>{label}</b> isn’t one of your skills yet.
      </span>
      <QuietButton label={`Learn ${label}`} icon={Play} onClick={() => openLesson({ title: label, place: { kind: 'goal', goal: `Teach me ${label}` }, passed: false }, null)} />
    </div>
  )
}

// ---- a topic ----------------------------------------------------------------------------------------------------------

export function GroupPage({ ctx, group, onBack, onSkill }: { ctx: Ctx; group: SkillGroup; onBack: () => void; onSkill: (id: string) => void }): ReactNode {
  const next = group.next
  const a = next ? actionFor(next, ctx.g, ctx.items, ctx.next) : undefined
  const all = group.total > 0 && group.mastered >= group.total
  return (
    <Page className="flex flex-col" style={{ gap: 24 }} data-skills-v5="group" data-skills-group-page={group.id}>
      <BackLink label="Skills" onClick={onBack} />
      <header className="flex flex-wrap items-center" style={{ gap: 20 }}>
        <span className="shrink-0" style={{ width: 168 }}>
          <GroupThumb group={group} w="100%" radius={12} />
        </span>
        <div className="flex min-w-0 flex-1 flex-col" style={{ gap: 10, minWidth: 220 }}>
          <h2 className="m-0" style={{ fontSize: 28, lineHeight: 1.15, fontWeight: 650, letterSpacing: '-0.02em', color: color.text }}>
            {group.label}
          </h2>
          <span className="flex items-center" style={{ gap: 12 }}>
            <Ring done={group.mastered} total={group.total} size={44} stroke={5} />
            <span style={{ fontSize: type2.body, color: all ? color.greenText : color.label, fontWeight: 600 }}>{all ? 'All mastered' : `${group.mastered} of ${group.total} mastered`}</span>
          </span>
        </div>
        {a && !all && (
          <span className="flex shrink-0">
            <ActionButton a={a} named />
          </span>
        )}
      </header>
      <SkillPath label={`${group.label} skills`} skills={group.skills} current={next?.id} tag={next?.state === 'practicing' ? 'Continue' : 'Start'} project={group.projects[0]} onOpen={onSkill} />
    </Page>
  )
}

// ---- a skill ----------------------------------------------------------------------------------------------------------

export function SkillPage({ ctx, n, back, onBack, onSkill }: { ctx: Ctx; n: SkillGraphNode; back: string; onBack: () => void; onSkill: (id: string) => void }): ReactNode {
  const { g, items, next } = ctx
  const a = actionFor(n, g, items, next)
  const lessons = lessonsFor(n, g, items, next)
  const cur = lessons.findIndex((l) => l.current)
  const opens = g.nodes.filter((m) => m.requires.includes(n.id))
  const mastered = n.state === 'mastered'
  const badge = mastered
    ? { bg: color.green, fg: color.onGreen, I: Check }
    : n.state === 'locked'
      ? { bg: surface.row, fg: color.faint, I: Lock }
      : { bg: color.accent, fg: color.onAccent, I: Play }
  const word = mastered && n.review ? 'Mastered · time to practice' : stateWord(n)
  return (
    <Page className="flex flex-col" style={{ gap: 24 }} data-skills-v5="skill" data-skills-skill-page={n.id}>
      <BackLink label={back} onClick={onBack} />
      <header className="flex flex-wrap items-center" style={{ gap: 20 }}>
        <span aria-hidden className="flex shrink-0 items-center justify-center" style={{ width: 88, height: 88, borderRadius: 999, background: badge.bg, color: badge.fg, boxShadow: `0 6px 0 ${mastered ? color.greenDeep : surface.border}${n.state === 'locked' ? `, inset 0 0 0 2px ${surface.border}` : ''}` }}>
          <badge.I size={38} strokeWidth={mastered ? 3 : 2.4} fill={badge.I === Play ? 'currentColor' : 'none'} style={badge.I === Play ? { marginLeft: 4 } : undefined} />
        </span>
        <div className="flex min-w-0 flex-1 flex-col" style={{ gap: 6, minWidth: 220 }}>
          <h2 className="m-0" style={{ fontSize: 28, lineHeight: 1.15, fontWeight: 650, letterSpacing: '-0.02em', color: color.text }}>
            {n.label}
          </h2>
          <span style={{ fontSize: type2.body, fontWeight: 600, color: mastered && !n.review ? color.greenText : color.label }}>{word}</span>
          {a.kind === 'continue' && a.lesson.step ? (
            <span style={{ fontSize: type2.sm, color: color.label, maxWidth: 460 }}>{lessonLine(a)}</span>
          ) : (
            n.summary && <span style={{ fontSize: type2.sm, color: color.label, maxWidth: 420 }}>{n.summary}</span>
          )}
        </div>
        <span className="flex shrink-0">
          <ActionButton a={a} />
        </span>
      </header>
      {n.needs.length > 0 && (
        <Chips title="Needs first" ids={n.needs} g={g} onSkill={onSkill} />
      )}
      <section aria-labelledby="skill-lessons" className="flex flex-col" style={{ gap: 8 }}>
        <h3 id="skill-lessons" style={h2}>
          {lessons.length === 1 ? 'The lesson that grows it' : 'Lessons that grow it'}
        </h3>
        <LessonPath
          label={`${n.label} lessons`}
          lessons={lessons.map((l) => ({ title: l.step ? `${l.title}` : l.title, minutes: l.minutes, passed: l.passed }))}
          current={cur >= 0 && n.state !== 'locked' ? cur : null}
          tag={lessons[cur]?.step ? 'Continue' : 'Start'}
          onOpen={(i, el) => openLesson(lessons[i], el)}
        />
      </section>
      <Proof n={n} />
      {opens.length > 0 && <Chips title="Opens next" ids={opens.map((m) => m.id)} g={g} onSkill={onSkill} />}
    </Page>
  )
}

/** Skills as small buttons that open their pages ("Needs first", "Opens next"). */
function Chips({ title, ids, g, onSkill }: { title: string; ids: string[]; g: SkillGraph; onSkill: (id: string) => void }): ReactNode {
  return (
    <section className="flex flex-wrap items-center" style={{ gap: 8 }} aria-label={title}>
      <span style={{ fontSize: type2.sm, fontWeight: 600, color: color.label, marginRight: 4 }}>{title}</span>
      {ids.map((id) => {
        const m = g.byId[id]
        if (!m) return null
        return (
          <button key={id} type="button" data-skills-chip={id} onClick={() => onSkill(id)} className="flex cursor-pointer items-center" style={{ gap: 6, height: 32, padding: '0 12px', borderRadius: 999, border: 0, background: surface.row, boxShadow: `inset 0 0 0 1px ${surface.border}`, color: color.text, fontSize: type2.sm, fontWeight: 600 }}>
            {m.state === 'mastered' ? <Check size={14} strokeWidth={3} style={{ color: color.greenText }} aria-hidden /> : m.state === 'locked' ? <Lock size={13} aria-hidden style={{ color: color.faint }} /> : <Play size={12} fill="currentColor" aria-hidden />}
            {m.label}
          </button>
        )
      })}
    </section>
  )
}

/** No skills yet: the four starter plans as big pictures; one opens its plan page (its first lesson is the Start). */
export function StartCards(): ReactNode {
  const plans = START_HERE.map((id) => planById(id)).filter((p): p is CatalogPlan => !!p)
  return (
    <section aria-labelledby="skills-start" className="flex flex-col" style={{ gap: 12, marginTop: 28 }} data-skills-start>
      <h2 id="skills-start" style={h2}>
        Pick one to grow your first skills
      </h2>
      <Shelf className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 16 }}>
        {plans.map((p) => (
          <motion.button key={p.id} type="button" data-skills-start-plan={p.id} onClick={() => openPlan(p.id)} className="mg-lift group flex w-full cursor-pointer flex-col overflow-hidden text-left" style={{ padding: 0, border: 0, borderRadius: 16, background: surface.row, boxShadow: `inset 0 0 0 1px ${surface.border}`, color: color.text }} {...liftCard}>
            <Thumb art={artFor(p)} seed={p.id} w="100%" radius={0} />
            <span className="flex flex-col" style={{ padding: '12px 16px 14px', gap: 2 }}>
              <span style={{ fontSize: type2.lg, lineHeight: '22px', fontWeight: 650 }}>{p.title}</span>
              <span style={{ fontSize: type2.sm, color: color.label }}>{p.skills.length} skills</span>
            </span>
          </motion.button>
        ))}
      </Shelf>
    </section>
  )
}

/** What you're good at, shown: the newest proof behind a passed skill (proof.get, ui-v4): the check and your own code. */
function Proof({ n }: { n: SkillGraphNode }): ReactNode {
  const proof = useSkillProof(n.id, n.state === 'mastered' || n.proofIds.length > 0 || !!n.steps?.some((s) => s.passed))
  if (!proof) return null
  return (
    <section aria-labelledby="skill-proof" className="flex flex-col" style={{ gap: 10 }} data-skills-proof>
      <h3 id="skill-proof" style={h2}>
        Your proof
      </h3>
      <span className="flex items-center" style={{ gap: 10, fontSize: type2.body, fontWeight: 600, color: color.text }}>
        <span aria-hidden className="flex shrink-0 items-center justify-center" style={{ width: 24, height: 24, borderRadius: 999, background: color.green, color: color.onGreen }}>
          <Check size={14} strokeWidth={3} />
        </span>
        {proof.check}
      </span>
      {proof.text && (
        <pre className="m-0 overflow-x-auto" style={{ font: '13px/1.6 ui-monospace, SFMono-Regular, Menlo, monospace', background: surface.row, boxShadow: `inset 0 0 0 1px ${surface.border}`, borderRadius: 12, padding: '12px 14px', color: color.text, maxHeight: 240 }}>
          {proof.text}
        </pre>
      )}
      {(proof.lessonTitle || proof.file) && <span style={{ fontSize: type2.sm, color: color.label }}>{[proof.lessonTitle, proof.file].filter(Boolean).join(' · ')}</span>}
    </section>
  )
}
