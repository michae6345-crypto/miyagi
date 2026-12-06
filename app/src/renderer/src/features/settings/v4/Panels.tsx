/**
 * Feature: settings, v4 page (Adrian's ui-next mock, screens settings / settings-apps / settings-data, Nov 23-24).
 * Two columns of groups, every row a setting the app already has. Rows come from the same SETTINGS list the sheet and
 * the search use (rows.tsx), so a row here is never a second copy of a control. Inside `Flat` the shared Group / Row
 * draw as a section head and hairline rows, so ptt's and the buddy's own rows match without their own code changing.
 *
 * Brand over the mock: "Connected" is a white tick and the word, never green (green only means passed); buttons are
 * the quiet outline; nothing pastel. The trim pass is kept: no Language (one option), no "Export my progress" twice.
 */
import { stagePrefs, stageShareTelemetry, useStagedOther, useStagedPrefs } from '../draft'
import { pickSkin, useSkinName } from '../../buddy/skin'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { openLibrary, openOnboarding } from '../../../core/surfaces'
import { summary as quizSummary } from '../../onboarding-quiz/model'
import { askQuizAgain, useQuiz } from '../../onboarding-quiz/store'
import { color, copy, fill, highlight, radius2, type2 } from '../../../core/theme'
import { Keycap, QuietButton, StatusGlyph, Toggle } from '../../../core/ui/atoms'
import { useKey, useTaken } from '../../../core/keys'
import { splitKeys } from './facts'
import { planLabel } from '../../account/model'
import { useAccount } from '../../account/store'
import { BuddyPreview, BuddySwatches } from '../../buddy/ColorPicker'
import { words as buddyWords } from '../../buddy/name'
import { PushToTalk } from '../../ptt/SettingsRows'
import { startTour } from '../../tips/tourStore'
import { requestClose } from '../store'
import { UpdatesGroup } from '../../updates/Settings'
import { setPagePanel } from '../nav'
import { useHealth } from '../permissions'
import { FACTS, POLICY_LINE, ROUTE, type Fact, type FactId } from '../privacy/facts'
import { here } from '../here'
import { openLegal, useAuth } from '../../auth/store'
import { SettingRowById } from '../rows'
import { IslandRow } from '../sections/General'
import { Group, Note, OnWord, Plain, Row } from '../ui'
import type { KeysView } from '../keys'
import { DeleteAccount } from '../sections/Privacy'
import { ConnectionsGroup } from './Connections'
import { APP_GROUPS, APPS, appCaption, clearCache, clearHistory, size, tryInvoke, useYourData, type AppRow } from './data'
import { isElectron } from '../../../bridge'
import { AmbientSettings } from '../../ambient/Settings'
import { ExplainSelectSettings } from '../../explain-select/SettingsRow'
import { VoiceAskSettings } from '../../voice-ask/SettingsRow'
import type { HealthItem } from '../../../../../../../shared/contracts/events'

/** Two columns 56 apart (one under the other when the panel is narrower than two 330 px columns). */
export function Cols({ left, right }: { left: ReactNode; right: ReactNode }): ReactNode {
  const ref = useRef<HTMLDivElement>(null)
  const [two, setTwo] = useState(true)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setTwo(e.contentRect.width >= 720))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return (
    <div ref={ref} data-v4-cols={two ? 2 : 1} className="grid items-start" style={{ gridTemplateColumns: two ? 'minmax(0,1fr) minmax(0,1fr)' : 'minmax(0,1fr)', columnGap: 56 }}>
      <div className="flex min-w-0 flex-col">{left}</div>
      <div className="flex min-w-0 flex-col">{right}</div>
    </div>
  )
}

/**
 * A quiet button that may say a word after it ran ("Cleared."). `pending`: main has no handler for it yet
 * (data:open-folder, data:cache-clear; Core request in agents/v4-settings.md), so in Electron it
 * shows disabled with a tooltip instead of answering every click with an error; the stage's stand-ins keep it working.
 * `soon`: the engine can't do it yet (its inventory's canDelete leaves the kind out): shown, but disabled with a reason.
 * `confirm`: the label of the second click (the first only arms it for 4 s, as End lesson does), for what can't be undone.
 */
function RunButton({ label, run, pending = false, soon = false, confirm }: { label: string; run: () => Promise<string> | string | void; pending?: boolean; soon?: boolean; confirm?: string }): ReactNode {
  const [note, setNote] = useState<string>()
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    if (!note) return
    const t = setTimeout(() => setNote(undefined), 2500)
    return () => clearTimeout(t)
  }, [note])
  useEffect(() => {
    if (!armed) return
    const t = setTimeout(() => setArmed(false), 4000)
    return () => clearTimeout(t)
  }, [armed])
  const off = soon || (pending && isElectron)
  return (
    <span className="flex shrink-0 items-center gap-[12px]">
      {note && (
        <span role="status" className="whitespace-nowrap" style={{ fontSize: type2.xs, color: color.label }}>
          {note}
        </span>
      )}
      <QuietButton
        label={armed && confirm ? confirm : label}
        disabled={off}
        title={off ? 'Coming in an update.' : undefined}
        onClick={() => {
          if (confirm && !armed) return setArmed(true)
          setArmed(false)
          void Promise.resolve(run()).then((r) => r && setNote(r))
        }}
      />
    </span>
  )
}

/** "See the list ›": a quiet text link to another panel. */
function PanelLink({ label, to }: { label: string; to: Parameters<typeof setPagePanel>[0] }): ReactNode {
  return (
    <button
      type="button"
      className="mg-press flex shrink-0 cursor-pointer items-center gap-[6px] whitespace-nowrap"
      style={{ fontSize: type2.sm, color: color.label, background: 'none', border: 0, padding: 0, minHeight: 24 }}
      onClick={() => setPagePanel(to)}
    >
      {label}
      <ChevronRight size={14} strokeWidth={1.8} aria-hidden />
    </button>
  )
}

// ---- General ---------------------------------------------------------------------------------------------------------

function BuddyRow(): ReactNode {
  // bon's color is picked in setup; here a new pick waits for Apply like every other setting (founder, Dec 6).
  const [pick, setPick] = useStagedOther('bon-color', [useSkinName(), pickSkin])
  return (
    <Row
      label={buddyWords.row}
      right={
        <span data-settings-buddy className="flex shrink-0 items-center gap-[10px]">
          <BuddyPreview size={26} value={pick} />
          <BuddySwatches size={18} gap={1} name={false} value={pick} onPick={setPick} />
        </span>
      }
    />
  )
}

export function General4(): ReactNode {
  const launchAtLogin = useStagedPrefs((s) => s.launchAtLogin)
  // The launcher key would not register (another app owns it, main/shortcutKeys.ts): say so here.
  const launcherTaken = useTaken((s) => s.launcher) === 'none'
  return (
    <Cols
      left={
        <>
          <Group label="Appearance">
            <SettingRowById id="theme" />
            <SettingRowById id="text-size" caption="" />
            <SettingRowById id="density" caption="How much room each row gets." />
            <SettingRowById id="sidebar-compact" caption="Icons only, at any window size." />
            <SettingRowById id="reduce-motion" caption="" />
            <BuddyRow />
          </Group>
          <Group label="Startup">
            <Row label={`Open ${copy.name}`} caption={launcherTaken ? 'Another app uses that key. Pick one in Shortcuts.' : 'From anywhere on this Mac.'} right={<KeyCaps k="launcher" />} />
            <Row
              tight
              label="Launch at login"
              caption="miyagi waits in the pill until you need it."
              right={<Toggle label="Launch at login" on={launchAtLogin} onChange={(v) => stagePrefs({ launchAtLogin: v })} />}
            />
            <SettingRowById id="start-page" caption="" />
            <IslandRow label={`Where ${copy.name} lives`} />
          </Group>
        </>
      }
      right={
        <>
          <Group label="Sound">
            <SettingRowById id="sounds" />
            <SettingRowById id="sound-taps" caption="" />
          </Group>
          <PushToTalk />
          <Group label="Help as you learn">
            <SettingRowById id="tips" caption="" />
            <SettingRowById id="sidebar-status" caption="The Ready line at the foot of the sidebar." />
            <SettingRowById id="reset-tips" caption="See the first-run tips again." />
            <Row label="Show me around" caption="A short tour of the pill and the launcher." right={<QuietButton label="Start" onClick={showMeAround} />} />
            <QuizRow />
            <Row label={`Set up ${copy.name}`} caption="Check permissions and VS Code again." right={<QuietButton label="Open setup" onClick={() => void openOnboarding()} />} />
          </Group>
          <AmbientSettings />
          <ExplainSelectSettings />
          <VoiceAskSettings />
          <UpdatesGroup versioned />
          <Group label="Reset">
            <SettingRowById id="reset-local" caption="Your lessons and skills stay." />
          </Group>
        </>
      }
    />
  )
}

/**
 * What the learner told the first run's quick questions (features/onboarding-quiz): their answers in a few words, and
 * Change, which shows the questions again over home (in the home window; from another window it opens home first).
 */
function QuizRow(): ReactNode {
  const answers = useQuiz((s) => s.answers)
  const change = (): void => {
    if (!askQuizAgain()) void openLibrary()
  }
  return <Row label="What you’re learning" caption={quizSummary(answers)} right={<QuietButton label="Change" onClick={change} />} />
}

// ---- Apps ------------------------------------------------------------------------------------------------------------

/**
 * What the engine said, and only that: Connected only when its health item is ok (a white tick and the word, never
 * green). With no health item the row says how miyagi reads the app (Reads exactly / Screen only), never Connected.
 * No button here: the app can't set up an add-on yet, so the Apps panel never offers one (no dead Connect, Nov 25).
 */
function AppStatus({ app, item }: { app: AppRow; item?: HealthItem }): ReactNode {
  if (item?.state === 'ok') return <OnWord>Connected</OnWord>
  if (item?.state === 'checking') return <StatusGlyph state="checking" size={14} />
  if (item && item.state !== 'unknown')
    return (
      <span className="flex shrink-0 items-center gap-[8px] whitespace-nowrap" style={{ fontSize: type2.sm, color: color.text }}>
        <StatusGlyph state="notyet" size={12} />
        {item.state === 'off' ? 'Not open' : 'Not found'}
      </span>
    )
  if (app.how === 'connected') return <Plain>Reads exactly</Plain>
  return <Plain>Screen only</Plain>
}

function AppGroupRows({ group, health }: { group: (typeof APP_GROUPS)[number]; health: Record<string, HealthItem | undefined> }): ReactNode {
  return (
    <Group label={group}>
      {APPS.filter((a) => a.group === group).map((a) => (
        <div key={a.id} data-app={a.id}>
          <Row label={a.name} caption={appCaption(a)} right={<AppStatus app={a} item={health[a.id]} />} />
        </div>
      ))}
    </Group>
  )
}

export function Apps4({ live }: { live: boolean }): ReactNode {
  const health = useHealth(live)
  return (
    <Cols
      left={
        <>
          <AppGroupRows group="Code" health={health} />
          <AppGroupRows group="Sheets and design" health={health} />
        </>
      }
      right={
        <>
          <AppGroupRows group="3D and CAD" health={health} />
          <AppGroupRows group="Games" health={health} />
          <AppGroupRows group="Everything else" health={health} />
          <ConnectionsGroup />
        </>
      }
    />
  )
}

// ---- Your data -------------------------------------------------------------------------------------------------------

const fact = (id: string): (typeof FACTS)[number] | undefined => FACTS.find((f) => f.id === id)

export function Data4({ live, onDeleted }: { live: boolean; onDeleted?: (v: KeysView) => void }): ReactNode {
  const d = useYourData(live)
  const share = useStagedPrefs((s) => s.shareTelemetry)
  const account = useAccount((s) => s.account)
  const authEmail = useAuth((s) => s.user?.email)
  const email = account?.email ?? authEmail
  const cache = size(d.cacheBytes)
  return (
    <Cols
      left={
        <>
          <Group label="During a lesson">
            {(['screen', 'code', 'editor', 'apps', 'terminal'] as const).map((id) => {
              const f = fact(id)
              return f ? <Row key={id} label={f.label} caption={f.line} right={<Plain>{f.where}</Plain>} /> : null
            })}
            <Row label={`Everything ${copy.name} sees`} caption="Each source, and where it goes." right={<PanelLink label="See the list" to="privacy" />} />
          </Group>
          <Group label="On this Mac">
            <Row label="Lesson folder" caption={`${d.folder}${d.lessons ? ` · ${d.lessons} lessons` : ''}`} right={<RunButton label="Open" pending run={() => tryInvoke('data:open-folder', '')} />} />
            <Row
              label="Lesson cache"
              caption={`Built lessons kept so they open fast.${cache ? ` ${cache}.` : ''}`}
              right={d.fromEngine ? <RunButton label="Clear" soon={!d.canClearCache} run={clearCache} /> : <RunButton label="Clear" pending run={() => tryInvoke('data:cache-clear', 'Cleared.')} />}
            />
            <Row
              label="Clear lesson history"
              caption="Your skills and plans start over."
              right={<RunButton label="Clear" confirm="Click again to clear" soon={!d.canClearHistory} run={clearHistory} />}
            />
          </Group>
        </>
      }
      right={
        <>
          <Group label="Your progress">
            <SettingRowById id="export-progress" label="Lesson history and skills" caption="A file of your skills and finished lessons." />
          </Group>
          <Group label={`Help improve ${copy.name}`}>
            <Row
              tight
              label="Share crash reports and usage"
              caption="Errors and lesson counts. Never your code or screen."
              right={<Toggle label="Share crash reports and usage" on={share === true} onChange={stageShareTelemetry} />}
            />
          </Group>
          <Group label="Account">
            <Row label="Signed in as" caption={email ?? 'Not signed in'} right={account ? <Plain>{planLabel(account.plan)}</Plain> : undefined} />
            {/* The two-step confirm opens right here (it used to jump to the old Privacy page, confirm below the fold). */}
            <DeleteAccount onDeleted={onDeleted} label="Delete my account" row={`Your account, and everything ${copy.name} keeps on this Mac.`} button="Delete account" />
          </Group>
        </>
      }
    />
  )
}

// ---- Your data › Everything miyagi sees --------------------------------------------------------------------------------

/** The heading the list opens on: Content's BigHeader moves focus here, and Your data's "See the list" lands on it. */
export const SEES_TITLE = `Everything ${copy.name} sees`
const DURING: ReadonlyArray<FactId> = ['screen', 'code', 'editor', 'apps', 'terminal', 'connected', 'searches', 'videos']

/** "‹ Your data": the way back from the list ("See the list" opens it from Your data). */
export function BackToData(): ReactNode {
  return (
    <button
      type="button"
      data-v4-back="data"
      className="mg-press flex w-fit cursor-pointer items-center gap-[4px] whitespace-nowrap"
      style={{ fontSize: type2.sm, color: color.label, background: 'none', border: 0, padding: 0, minHeight: 24, marginBottom: 6 }}
      onClick={() => setPagePanel('data')}
    >
      <ChevronLeft size={14} strokeWidth={1.8} aria-hidden />
      Your data
    </button>
  )
}

/** Every source from privacy/facts.ts in the v4 page's two columns: what a lesson reads, then the account and this Mac. */
export function Sees4(): ReactNode {
  const row = (f: Fact): ReactNode => (
    <Row key={f.id} label={f.label} caption={here(f.line)} right={<Plain>{here(f.where)}</Plain>} />
  )
  return (
    <Cols
      left={
        <>
          <Group label="During a lesson">{FACTS.filter((f) => DURING.includes(f.id)).map(row)}</Group>
          <div style={{ marginTop: 12 }}>
            <Note>{here(ROUTE)}</Note>
          </div>
        </>
      }
      right={
        <>
          <Group label="Your account and this Mac">{FACTS.filter((f) => !DURING.includes(f.id)).map(row)}</Group>
          <Group label="In full">
            <Row label="Privacy policy" caption={POLICY_LINE} right={<QuietButton label="Open" onClick={() => openLegal('privacy')} />} />
          </Group>
        </>
      }
    />
  )
}

function KeyCaps({ k }: { k: 'launcher' }): ReactNode {
  const label = useKey(k)
  if (!label) return null
  const parts = splitKeys(label)
  if (parts.length < 2) return <Keycap k={k} />
  return (
    <span data-keycaps={k} aria-label={label} className="inline-flex shrink-0 items-center gap-1">
      {parts.map((p, i) => (
        <span
          key={i}
          aria-hidden
          className="inline-flex shrink-0 items-center justify-center whitespace-nowrap font-medium tabular-nums"
          style={{
            height: 22,
            minWidth: 22,
            padding: '0 6px',
            borderRadius: radius2.keycap,
            background: fill.keycap,
            color: fill.keycapText,
            boxShadow: `${highlight.keyLip}, ${highlight.topSoft}, inset 0 0 0 1px ${fill.keycapBorder}`,
            fontSize: type2.micro,
            lineHeight: 1
          }}
        >
          {p}
        </span>
      ))}
    </span>
  )
}

/**
 * Show me around: the tour draws in the overlay, and the Settings sheet's own window sits above the overlay (both
 * float at the same level, the sheet raised last), so a tour started from the sheet drew behind it and the button
 * looked dead. The sheet steps aside first (in the home window's Settings page this is a no-op), then main opens it.
 */
function showMeAround(): void {
  requestClose()
  startTour()
}
