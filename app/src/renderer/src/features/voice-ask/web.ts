/**
 * Feature: voice-ask. The browser stage only (nothing here runs in Electron). Push to talk's mock helper
 * (features/ptt/web.ts) plays the holds (?ptt=talk | talk-send | talk-happy | talk-empty | talk-call, ?voice=1); the mock
 * engine (mock/scenarios/voice-ask.json) answers bon.ask. For shots of the answers the scenario can't give:
 *
 *   ?va-answer=failed | cap   the next bon.ask is answered with that error instead
 */
import { isElectron } from '../../bridge'
import { dispatch, onMessage } from '../../core/bus'

if (!isElectron && typeof location !== 'undefined') {
  const err = new URLSearchParams(location.search).get('va-answer')
  if (err === 'failed' || err === 'cap') {
    // The scenario's answer still comes; this one goes first, and the store then ignores the late real one.
    onMessage('bon.answer', (p) => {
      if (p.pending) setTimeout(() => dispatch({ type: 'bon.answer', payload: { askId: p.askId, question: p.question, error: err } }), 400)
    })
  }
}
