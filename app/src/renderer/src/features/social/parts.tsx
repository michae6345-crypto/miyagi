/**
 * Feature: social. Small pieces both pages share: a person as their bon, the gate for a signed-out learner or a cloud
 * without social, the quiet note line, and the league badges. Each bon wears the color its owner picked, on a neutral
 * disc; rows, chat and cards stay neutral and the leagues color the page (founder, Dec 6). Green only means passed.
 */
import { Bean, CloudOff, Flower2, Leaf, Lock, LogIn, Sprout, Trees, type LucideIcon } from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import { useEffect, type CSSProperties, type ReactNode } from 'react'
import { color, spring, v4c, v4type } from '../../core/theme'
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
 * the league's), flat with no gradient or glow. Each is a little rosette medal (Medal below). The one place these colors
 * are used; green is still only "passed".
 */
const MEDAL: readonly { fill: string; deep: string }[] = [
  { fill: '#F2C94C', deep: '#C99A1A' },
  { fill: '#C3C9D2', deep: '#8D96A3' },
  { fill: '#D7965B', deep: '#A9683A' }
]
export const rankColor = (rank: number | null): string | undefined => (rank && rank <= MEDAL.length ? MEDAL[rank - 1].fill : undefined)

/**
 * A podium rank as a tiny rosette: a scalloped disc in the medal's color, two ribbon tails under it, a little leaf on
 * top (bon's sprout), and the number on white in the middle. It pops in once on the spring; still with reduced motion.
 */
export function Medal({ rank, size = 38 }: { rank: 1 | 2 | 3; size?: number }): ReactNode {
  const m = MEDAL[rank - 1]
  const reduce = useReducedMotion() ?? false
  const bumps = Array.from({ length: 12 }, (_, i) => {
    const a = (i / 12) * Math.PI * 2
    return { x: 20 + Math.cos(a) * 12.2, y: 19 + Math.sin(a) * 12.2 }
  })
  return (
    <motion.span
      role="img"
      aria-label={['1st', '2nd', '3rd'][rank - 1]}
      className="relative inline-grid shrink-0 place-items-center"
      style={{ width: size, height: size * 1.15 }}
      initial={reduce ? false : { scale: 0.4, rotate: -18, opacity: 0 }}
      animate={{ scale: 1, rotate: 0, opacity: 1 }}
      transition={{ ...spring, delay: reduce ? 0 : rank * 0.06 }}
      whileHover={reduce ? undefined : { rotate: [0, -8, 6, 0], transition: { duration: 0.45 } }}
    >
      <svg viewBox="0 0 40 46" width="100%" height="100%" aria-hidden style={{ overflow: 'visible' }}>
        {/* ribbon tails */}
        <path d="M13 26 L9 44 L14.5 40.5 L17.5 45 L20 28 Z" fill={m.deep} />
        <path d="M27 26 L31 44 L25.5 40.5 L22.5 45 L20 28 Z" fill={m.fill} />
        {/* the leaf on top, bon's sprout */}
        <path d="M20 6.5 C20 3.5 22 1.2 25.5 0.8 C25.4 4.2 23.2 6.4 20 6.5 Z" fill={m.deep} />
        {/* the scalloped rosette */}
        {bumps.map((b, i) => (
          <circle key={i} cx={b.x} cy={b.y} r={3.6} fill={m.fill} />
        ))}
        <circle cx={20} cy={19} r={12.4} fill={m.fill} />
        <circle cx={20} cy={19} r={12.4} fill="none" stroke={m.deep} strokeWidth={1.2} strokeDasharray="1.6 2.2" opacity={0.7} />
        {/* white under the number */}
        <circle cx={20} cy={19} r={8.6} fill="white" />
        <text
          x={20}
          y={19}
          textAnchor="middle"
          dominantBaseline="central"
          fontSize={11.5}
          fontWeight={800}
          fill={m.deep}
          style={{ fontVariantNumeric: 'tabular-nums' }}
        >
          {rank}
        </text>
      </svg>
    </motion.span>
  )
}

/** A soft wash of a podium rank's color for its row (undefined for the rest). */
export const medalWash = (rank: number | null): string | undefined =>
  rank && rank <= MEDAL.length ? `color-mix(in srgb, ${MEDAL[rank - 1].fill} 16%, transparent)` : undefined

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
