/**
 * Feature: social. Small pieces both pages share: a person as their bon in their color, the gate for a signed-out
 * learner or a cloud without social, and the quiet note line. Color comes from each person's bon (founder, Dec 6:
 * "hella colorful"); chrome stays neutral and green still only means passed.
 */
import { CloudOff, LogIn } from 'lucide-react'
import { useEffect, type CSSProperties, type ReactNode } from 'react'
import { color, v4type } from '../../core/theme'
import { Character, type Mood } from '../buddy/Character'
import { useGrowth } from '../buddy/growth'
import { PICKS, SKINS, type Skin } from '../buddy/palette'
import { useSkinName } from '../buddy/skin'
import { MiyagiMark } from '../../core/ui/Mark'
import { QuietButton } from '../../core/ui/buttons'
import { openAccountSurface } from '../shell/sheet'
import { Empty } from '../shell/ui'
import type { Bon } from './model'
import { syncBon, useSocial, type Avail } from './store'

/** A person's bon colors (features/buddy palette.ts SKINS): the color they picked for their bon. */
export const skinOf = (bon: Bon): Skin => SKINS[bon.skin]
/** A wash of someone's bon color (pct of it over the page): their rows, their bubbles, their bar. */
export const hue = (bon: Bon, pct: number): string => `color-mix(in srgb, ${skinOf(bon).body} ${pct}%, transparent)`

/**
 * A person as their bon (founder, Dec 6: "each person's bon, with their color"): their own bon, grown as far as theirs
 * has, on a disc of its color. No photos, no initials: nothing that identifies the person beyond the name beside it.
 * `you` adds an ink ring. Mood: happy once they passed a step this week, calm otherwise (never sleepy or sad).
 */
export function Avatar({ bon, size = 30, you = false, mood = 'calm', style }: { bon: Bon; size?: number; you?: boolean; mood?: Mood; style?: CSSProperties }): ReactNode {
  return (
    <span
      aria-hidden
      className="relative inline-grid shrink-0 place-items-center select-none"
      style={{ width: size, height: size, borderRadius: '50%', background: hue(bon, 55), boxShadow: you ? `0 0 0 2px ${color.text}` : undefined, ...style }}
    >
      <Character skin={skinOf(bon)} level={bon.level} size={Math.round(size * 0.86)} mood={mood} />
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

/** Your own bon (the color you picked, the level it has grown to), kept in step with what friends see. */
export function useMyBon(): Bon {
  const name = useSkinName()
  const level = useGrowth((g) => g.level)
  const skin = PICKS.includes(name) ? name : 'sand'
  const loaded = useSocial((s) => !!s.me)
  useEffect(() => {
    if (loaded) void syncBon({ skin, level })
  }, [loaded, skin, level])
  return { skin, level }
}
