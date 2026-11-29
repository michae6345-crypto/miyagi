/**
 * Feature: cards. card.shown (contract E14): tell the engine a card really is on screen, once per card.
 *
 * The engine assumed every card it sent was visible; card.shown says which one the learner actually sees. Sent only
 * when engine.hello lists `card.shown` (an older engine never gets it), and once per card: a card that updates in
 * place (the same stepId, kind and title, re-sent) is not news. A different card resets that, so one that comes back
 * after another took the slot says so again, as the contract asks ("send it when it shows").
 */
import { cmd, type Payload } from '../../../../common/wire'
import { bridge } from '../../bridge'
import { canSend } from '../../core/lesson'

type Card = Payload<'card'>

/** The card's id for card.shown: what the engine matches a card on (stepId, kind, title). */
export const shownKey = (c: Pick<Card, 'stepId' | 'kind' | 'title'>): string => `${c.stepId ?? ''}\u0000${c.kind}\u0000${c.title ?? ''}`

let last: string | undefined

/** The card on screen: sends card.shown {stepId?, title, kind} unless this card already said so. True when it went out. */
export function noteCardShown(c: Card, can: (type: string) => boolean = canSend, send: (m: ReturnType<typeof cmd>) => void = (m) => bridge.send(m)): boolean {
  const key = shownKey(c)
  if (key === last || !can('card.shown')) return false
  last = key
  send(cmd('card.shown', { ...(c.stepId ? { stepId: c.stepId } : {}), title: c.title ?? '', kind: c.kind }))
  return true
}

/** The slot emptied (or for tests): the next card is news again, even the same one. */
export function resetCardShown(): void {
  last = undefined
}
