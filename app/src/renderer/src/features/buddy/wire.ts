/**
 * Feature: buddy. The back and forth (talk.ts), wired to the app: the engine's status, the Explain action, and push
 * to talk. And today's pointing (pointing.ts spotlit): the spotlight's boxes. Loaded for its side effects by index.tsx. Kept apart from talk.ts because these imports need the app's
 * bridge, and talk.ts is checked offline.
 */
import { cmd } from '../../../../common/wire'
import { bridge } from '../../bridge'
import { onMessage } from '../../core/bus'
import { canSend, useLesson } from '../../core/lesson'
import { sendAction, usePressed } from '../../core/shortcuts'
import { createBonLink } from './engine'
import { bonImported, LEVELS, localSteps, markBonImported, passStep, syncSteps } from './growth'
import { words } from './name'
import { askAgain, cheer, spotlit } from './pointing'
import { engineThinking, say, setActivity, setEngine, summon, useTalk } from './talk'

// Explain from the bubble is the step's Explain action; the mark's label goes with it.
setEngine({
  canExplain: () => !!useLesson.getState().lesson,
  explain: (label) => sendAction('explain', label)
})

// The engine is thinking about what the learner asked; when it stops, so does the buddy.
useLesson.subscribe((s, prev) => {
  if (s.engineState === prev.engineState) return
  if (s.engineState === 'thinking') engineThinking(true)
  else if (prev.engineState === 'thinking') engineThinking(false)
})

// Push to talk (Michael's features/ptt): the buddy comes over and listens while the keys are held, and thinks from
// the moment they are let go. Loaded late: this feature loads early (features load A to Z) and a static import
// would pull ptt's own import chain in out of order.
if (typeof window !== 'undefined') {
  void Promise.all([import('../ptt/store'), import('../voice-ask/bubbleState')])
    .then(([{ usePtt }, voice]) => {
      /** Where this hold shows, decided once when the mic opens: a hold that is the dashboard's never brings bon over. */
      let decided: { id?: string; home: boolean } = { home: false }
      usePtt.subscribe((s, prev) => {
        const now = s.ptt.phase
        if (now === prev.ptt.phase && s.ptt.text === prev.ptt.text) return
        // Not on the keys going down ('arming'): Control+Option also starts the app's own shortcuts (⌃⌥E ...), so the
        // buddy comes only once the hold passed the minimum and the mic opened. Talk to bon with the dashboard in
        // front: the dashboard's bon is the face (features/voice-ask), this one stays home.
        if (now === 'arming') return
        if (now === 'listening' && s.ptt.id !== decided.id) {
          const inLesson = !!useLesson.getState().lesson && !!useLesson.getState().stepId
          decided = { id: s.ptt.id, home: s.voiceAsk && voice.faceFor(inLesson, voice.homeInFront()) === 'home' }
        }
        if (now === 'listening' && decided.home) return
        if (now === 'listening') setActivity('listening', s.ptt.text)
        else if (now === 'sending' && useTalk.getState().activity === 'listening') setActivity('thinking') // only a hold it listened to
        else if (prev.ptt.phase === 'listening') setActivity('idle')
      })
    })
    .catch(() => undefined)
}

// Talk to bon (Michael's features/voice-ask, off by default): bon.answer sends no engine status, so the buddy's thinking
// ends with the voice bubble's (the answer is in the right-side panel, or it couldn't be asked), and it lingers as usual.
if (typeof window !== 'undefined') {
  void import('../voice-ask/bubbleState')
    .then(({ useVoiceBubble }) => {
      useVoiceBubble.subscribe((s, prev) => {
        if (s.phase === prev.phase) return
        if (s.phase === 'thinking') setActivity('thinking')
        // The words went another way that may still think (circle, an older engine's ask): that path drives bon.
        else if (s.phase === 'idle' && s.handedOff) return
        else if (prev.phase === 'thinking' || prev.phase === 'listening') setActivity('idle')
      })
    })
    .catch(() => undefined)
}

// Today's pointing: a new spotlight box gets the buddy too, until the engine sends its own annotate (pointing.ts
// spotlit; the same bridge as Michael's features/annotate/store.ts). Read from the spotlight store (read-only), so its
// calm gate and front-app rule apply here too. Loaded late, for the same reason as push to talk above.
if (typeof window !== 'undefined') {
  void import('../spotlight/store')
    .then(({ useSpotlight }) => {
      /** A Show me press not yet answered by a new spotlight box. */
      let showMeAsked = false
      usePressed.subscribe((p, was) => {
        if (!p.kind || (p.kind === was.kind && p.at === was.at)) return
        showMeAsked = p.kind === 'show_me'
        // Show me ("where?") asks the engine too: its next annotate is drawn even if the learner reached it (pointing.ts).
        if (showMeAsked) askAgain()
      })
      onMessage('step.started', () => {
        showMeAsked = false
      })
      /** The engine sent `spotlight {clear: true}` since the last box: a box that goes now was cleared, not faded. */
      let cleared = false
      onMessage('spotlight', (p) => {
        if (p && 'clear' in p && p.clear) cleared = true
      })
      useSpotlight.subscribe((s, prev) => {
        if (s.target === prev.target) return
        const again = !!s.target && s.showMe && showMeAsked
        if (again) showMeAsked = false
        // A box gone with no clear from the engine faded on its own (calm.ts): bon keeps pointing for its hold.
        spotlit(s.target?.rect, again, !s.target && !cleared)
        cleared = false
      })
    })
    .catch(() => undefined)
}

// bon's count from the engine (engine.ts, ui-v4): on every connect, bon.import once per Mac and bon.get, each only when
// the hello lists it; every `bon` (the answer, and the push after a counted pass) syncs the count, quietly.
const bon = createBonLink({
  canSend,
  send: (type, payload) => {
    if (type === 'bon.import') bridge.send(cmd('bon.import', payload as { steps: number; seen?: string[] }))
    else bridge.send(cmd('bon.get', {}))
  },
  local: localSteps,
  imported: bonImported,
  markImported: markBonImported,
  sync: syncSteps,
  pass: passStep,
  lessonId: () => useLesson.getState().lesson?.id
})
onMessage('engine.hello', (p) => bon.hello(p?.capabilities))
onMessage('bon', (p) => bon.bon(p))

// It grows each time the learner passes a step (growth.ts, engine.ts counts): a ui-v4 engine says which passes count
// (`counted`); otherwise a skipped step is not a pass, and neither is one that was already done when the lesson got to
// it. On a level-up it comes out, hops, and says its new level; Companion.tsx shows the growing itself. After
// pointing.ts's own step.passed handler has cleared the marks, so its words show.
onMessage('step.passed', (p) => {
  const level = bon.passed(p)
  if (!level) return
  summon()
  say(words.grew(level, LEVELS[level - 1].name))
  cheer()
})
