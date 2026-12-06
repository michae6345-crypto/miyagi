/**
 * Feature: social. Small pieces both pages share: the initial avatar (neutral, no photos at launch), the gate for a
 * signed-out learner or a cloud without social, and the quiet note line. Chrome only: no pastel, no green, no hue.
 */
import { CloudOff, LogIn } from 'lucide-react'
import type { CSSProperties, ReactNode } from 'react'
import { color, v4c, v4type } from '../../core/theme'
import { MiyagiMark } from '../../core/ui/Mark'
import { QuietButton } from '../../core/ui/buttons'
import { openAccountSurface } from '../shell/sheet'
import { Empty } from '../shell/ui'
import type { Avail } from './store'

/** A person's initial in a neutral circle. `you` gets the ink ring, nothing louder. */
export function Avatar({ initial, size = 28, you = false, style }: { initial: string; size?: number; you?: boolean; style?: CSSProperties }): ReactNode {
  return (
    <span
      aria-hidden
      className="inline-grid shrink-0 place-items-center select-none"
      style={{
        width: size,
        height: size,
        borderRadius: '50%',
        background: v4c.fill2,
        color: color.text,
        fontSize: Math.round(size * 0.42),
        fontWeight: 600,
        boxShadow: you ? `inset 0 0 0 1.5px ${color.text}` : `inset 0 0 0 1px ${v4c.hair}`,
        ...style
      }}
    >
      {initial}
    </span>
  )
}

/** The calm line under an action. `ok` only changes the ink (never green: green means passed). */
export function Note({ text, ok }: { text: string; ok?: boolean }): ReactNode {
  return (
    <p role="status" className="m-0" style={{ ...v4type.meta, color: ok ? color.text : color.label, marginTop: 8 }}>
      {text}
    </p>
  )
}

/** What a page shows instead of itself when the learner is signed out, or friends aren't there yet. */
export function Gate({ avail, what }: { avail: Avail; what: 'friends' | 'boards' }): ReactNode {
  if (avail === 'signin')
    return (
      <Empty
        mark={<MiyagiMark size={28} />}
        title={what === 'friends' ? 'Sign in to add friends' : 'Sign in to see the boards'}
        line="Friends and boards need an account. Everything else works without one."
        action={<QuietButton label="Sign in" icon={LogIn} onClick={() => openAccountSurface('signin')} />}
      />
    )
  return (
    <Empty
      mark={<CloudOff aria-hidden size={22} strokeWidth={1.6} style={{ color: color.label }} />}
      title={what === 'friends' ? 'Friends are almost here' : 'Leaderboards are almost here'}
      line="This version of miyagi can’t reach them yet."
    />
  )
}
