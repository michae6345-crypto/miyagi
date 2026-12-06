/**
 * Feature: social. Small pieces both pages share: a person as their bon, the gate for a signed-out learner or a cloud
 * without social, the quiet note line, and the league badges. Each bon wears the color its owner picked, on a neutral
 * disc; rows, chat and cards stay neutral and the leagues color the page (founder, Dec 6). Green only means passed.
 */
import { Bean, CloudOff, Flower2, Leaf, Lock, LogIn, Sprout, Trees, type LucideIcon } from 'lucide-react'
import { useEffect, type CSSProperties, type ReactNode } from 'react'
import { color, v4c, v4type } from '../../core/theme'
import { Character, type Mood } from '../buddy/Character'
import { useGrowth } from '../buddy/growth'
import { PICKS, SKINS, type Skin, type SkinName } from '../buddy/palette'
import { useSkinName } from '../buddy/skin'
import { MiyagiMark } from '../../core/ui/Mark'
import { QuietButton } from '../../core/ui/buttons'
import { openAccountSurface } from '../shell/sheet'
import { Empty } from '../shell/ui'
import type { Bon } from './model'
import { syncBon, useSocial, type Avail } from './store'

/** A bon's own colors: the color its owner picked (features/buddy palette). Only the bon wears it. */
const skinOf = (bon: Bon): Skin => SKINS[bon.skin]

/** A person as their bon, in their color and grown to their level, on a light tint of that color. `you` adds an ink ring. */
export function Avatar({
  bon,
  size = 30,
  you = false,
  mood = 'calm',
  style
}: {
  bon: Bon
  size?: number
  you?: boolean
  mood?: Mood
  style?: CSSProperties
}): ReactNode {
  return (
    <span
      aria-hidden
      className="relative inline-grid shrink-0 place-items-center select-none"
      style={{
        width: size,
        height: size,
        borderRadius: '50%',
        background: `color-mix(in srgb, ${skinOf(bon).body} 32%, transparent)`,
        boxShadow: you ? `0 0 0 2px ${color.text}` : undefined,
        ...style
      }}
    >
      <Character skin={skinOf(bon)} level={bon.level} size={Math.round(size * 0.86)} mood={mood} />
    </span>
  )
}

/** A bon on its own (no disc), in its color. */
export function BonOnly({ bon, size, mood = 'calm' }: { bon: Bon; size: number; mood?: Mood }): ReactNode {
  return <Character skin={skinOf(bon)} level={bon.level} size={size} mood={mood} />
}

// ---- leagues: the one place with color (each league its own pastel, lowest first) -------------------------------------

const LEAGUE_SKIN: readonly SkinName[] = ['sand', 'mint', 'sky', 'pink', 'lilac', 'peach']
const LEAGUE_ICON: readonly LucideIcon[] = [Bean, Sprout, Leaf, Flower2, Trees]
/** A league's color: its pastel. */
export const leagueColor = (tier: number): string => SKINS[LEAGUE_SKIN[Math.max(0, Math.min(LEAGUE_SKIN.length - 1, tier))]].body

/**
 * The podium (founder, Dec 6): gold, silver and bronze for 1st to 3rd, colors of their own (not the app's pastels or
 * the league's), flat with no gradient or glow, ink numbers, each on a white ring. Every other rank sits on a white disc.
 * The one place these three colors are used; green is still only "passed".
 */
const MEDAL: readonly string[] = ['#F2C94C', '#C3C9D2', '#D7965B']
export const rankColor = (rank: number | null): string | undefined => (rank && rank <= MEDAL.length ? MEDAL[rank - 1] : undefined)

/** A league's badge: a rounded shield of its color with its glyph (the top league: the bonsai). Locked ones are ghosts. */
export function LeagueBadge({ tier, size = 44, state = 'on' }: { tier: number; size?: number; state?: 'on' | 'done' | 'locked' }): ReactNode {
  const I = LEAGUE_ICON[tier]
  const locked = state === 'locked'
  return (
    <span
      aria-hidden
      className="inline-grid shrink-0 place-items-center"
      style={{
        width: size,
        height: size * 1.12,
        borderRadius: `${size * 0.32}px ${size * 0.32}px ${size * 0.5}px ${size * 0.5}px`,
        background: locked ? v4c.fill2 : leagueColor(tier),
        color: locked ? color.faint : color.onPastel,
        boxShadow: state === 'on' ? `0 0 0 3px ${v4c.page}, 0 0 0 5px ${color.text}` : undefined
      }}
    >
      {locked ? <Lock size={size * 0.34} strokeWidth={2} /> : I ? <I size={size * 0.48} strokeWidth={2} /> : <MiyagiMark size={Math.round(size * 0.6)} />}
    </span>
  )
}

/** The calm line under an action. `ok` only changes the ink (never green: green means passed). */
export function Note({ text, ok }: { text: string; ok?: boolean }): ReactNode {
  return (
    <p
      role="status"
      className="m-0"
      style={{
        ...v4type.meta,
        color: ok ? color.text : color.label,
        marginTop: 8
      }}
    >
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
