/**
 * Feature: plans. A plan's or lesson's picture: a small illustrated scene per kind of work, drawn in SVG so it scales
 * from a 56 px row icon to a 340 px card.
 *
 * Where a real screenshot of the app exists (plans/shots, see `shotFor`), the picture is that screenshot; otherwise
 * the drawing below.
 *
 * Color (the founder, Dec 6: "they can be colored, which could help"): each picture sits on one of the brand's soft
 * pastels, with ink and white objects and the other pastels as accents. The pastel is picked per plan (`seed`, its id),
 * so a grid of plans doesn't read as one gray wall. Flat shading only: no gradients, no glow, no green (green still
 * only means passed), no emoji, no trademarks (app marks never appear; the scenes show the kind of work).
 */
import type { ReactNode } from 'react'
import { alpha, brand, radius2 } from '../../core/theme'
import { planById, PLANS, type CatalogPlan } from './catalog'
import './motion.css'

export type Art =
  | 'code'
  | 'mug'
  | 'lamp'
  | 'plate'
  | 'web'
  | 'table'
  | 'plot'
  | 'network'
  | 'terminal'
  | 'game'
  | 'level'
  | 'database'
  | 'git'
  | 'design'
  | 'phone'
  | 'circuit'
  | 'containers'
  | 'project'

const ARTS: readonly Art[] = ['code', 'mug', 'lamp', 'plate', 'web', 'table', 'plot', 'network', 'terminal', 'game', 'level', 'database', 'git', 'design', 'phone', 'circuit', 'containers', 'project']

/** A plan's picture, from its tool, topic and track. */
export function artFor(p: CatalogPlan | undefined): Art {
  if (!p) return 'code'
  const t = p.tool.id
  // A coding language (Dec 6: the language shelf read as one photo repeated): the plan's project, big, with its file.
  if (p.group === 'language' && HERO[p.track]) return 'project'
  if (p.id === 'intro-blender') return 'lamp'
  if (t === 'blender') return 'mug'
  if (t === 'unreal') return 'level'
  if (t === 'unity' || t === 'godot' || p.topic === '3d') return 'game'
  if (p.topic === 'cad') return 'plate'
  if (p.topic === 'ai') return 'network'
  if (t === 'arduino') return 'circuit'
  if (t === 'docker') return 'containers'
  if (t === 'figma' || p.topic === 'design') return 'design'
  if (t === 'xcode' || p.track === 'swift') return 'phone'
  if (p.track === 'git') return 'git'
  if (p.track === 'sql') return 'database'
  if (p.id === 'plotting' || t === 'rstudio' || p.id === 'intro-jupyter') return 'plot'
  if (p.topic === 'data' || t === 'excel' || t === 'sheets') return 'table'
  if (t === 'terminal') return 'terminal'
  if (/javascript|html|react|typescript/.test(p.id)) return 'web'
  return 'code'
}
export const artForId = (id: string): Art => (isArt(id) ? id : artFor(planById(id)))
const isArt = (s: string): s is Art => (ARTS as readonly string[]).includes(s)

// ---- color ------------------------------------------------------------------------------------------------------

type Hue = 'sky' | 'pink' | 'lilac' | 'peach' | 'seafoam' | 'sand'
const HUES: Record<Hue, string> = { sky: brand.pastel.sky, pink: brand.pastel.pink, lilac: brand.pastel.lilac, peach: brand.pastel.peachLight, seafoam: brand.pastel.seafoam, sand: brand.pastel.sand }
const ORDER: readonly Hue[] = ['sky', 'peach', 'seafoam', 'lilac', 'sand', 'pink']
/** Each kind's own pastel when there's no plan to pick one from. */
const ART_HUE: Record<Art, Hue> = { code: 'sky', mug: 'peach', lamp: 'peach', plate: 'seafoam', web: 'lilac', table: 'sand', plot: 'pink', network: 'lilac', terminal: 'seafoam', game: 'sky', level: 'lilac', database: 'sand', git: 'pink', design: 'pink', phone: 'sky', circuit: 'seafoam', containers: 'sky', project: 'sky' }
/** The first plans people see, each in its own color. */
const PLAN_HUE: Record<string, Hue> = { 'intro-c': 'sand', 'intro-csharp': 'lilac', 'intro-cpp': 'sky', 'intro-go': 'seafoam', 'intro-html-css': 'peach', 'intro-java': 'pink', 'intro-r': 'lilac', 'intro-rust': 'peach', 'intro-sql': 'seafoam', 'intro-swift': 'pink', 'intro-typescript': 'sky', 'intro-python': 'sky', 'intro-blender': 'peach', 'intro-cad': 'seafoam', 'intro-javascript': 'lilac', pandas: 'sand', plotting: 'pink', 'neural-networks': 'lilac', 'intro-terminal': 'seafoam' }

const INK = brand.ink
const WHITE = brand.surface

/** Two #RRGGBB colors mixed: t = 0 is a, 1 is b. */
function mix(a: string, b: string, t: number): string {
  const p = (h: string, i: number): number => parseInt(h.slice(1 + i * 2, 3 + i * 2), 16)
  const c = [0, 1, 2].map((i) => Math.round(p(a, i) + (p(b, i) - p(a, i)) * t))
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`
}

type Pal = { bg: string; soft: string; mid: string; deep: string; acc: string; accDeep: string; acc2: string; shade: string; line: string }
function pal(h: Hue): Pal {
  const i = ORDER.indexOf(h)
  const bg = HUES[h]
  const acc = HUES[ORDER[(i + 2) % ORDER.length]]
  const acc2 = HUES[ORDER[(i + 4) % ORDER.length]]
  return { bg, soft: mix(bg, WHITE, 0.5), mid: mix(bg, INK, 0.12), deep: mix(bg, INK, 0.45), acc: mix(acc, INK, 0.06), accDeep: mix(acc, INK, 0.3), acc2: mix(acc2, INK, 0.06), shade: alpha(INK, 0.13), line: mix(bg, INK, 0.22) }
}
const hueOf = (seed: string | undefined, art: Art): Hue => {
  if (!seed) return ART_HUE[art]
  if (PLAN_HUE[seed]) return PLAN_HUE[seed]
  let n = 0
  for (const ch of seed) n = (n * 31 + ch.charCodeAt(0)) >>> 0
  return ORDER[n % ORDER.length]
}

// ---- drawing helpers --------------------------------------------------------------------------------------------

type Pt = [number, number]
const pts = (...ps: Pt[]): string => ps.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
/** Isometric projection around an origin: x runs right-down, y left-down, z up. */
const isoAt =
  (ox: number, oy: number, s = 1) =>
  (x: number, y: number, z = 0): Pt => [ox + (x - y) * 0.866 * s, oy + (x + y) * 0.5 * s - z * s]
type Iso = ReturnType<typeof isoAt>

/** An isometric box: its top, its left (front) face and its right face, lit from the top left. */
function Box({ f, at, size, top, left, right }: { f: Iso; at: [number, number, number]; size: [number, number, number]; top: string; left: string; right: string }): ReactNode {
  const [x, y, z] = at
  const [w, d, h] = size
  return (
    <g strokeLinejoin="round">
      <polygon points={pts(f(x, y + d, z), f(x + w, y + d, z), f(x + w, y + d, z + h), f(x, y + d, z + h))} fill={left} />
      <polygon points={pts(f(x + w, y, z), f(x + w, y + d, z), f(x + w, y + d, z + h), f(x + w, y, z + h))} fill={right} />
      <polygon points={pts(f(x, y, z + h), f(x + w, y, z + h), f(x + w, y + d, z + h), f(x, y + d, z + h))} fill={top} />
    </g>
  )
}

/** A window: a rounded body with a title bar and three soft dots. */
function Win({ x, y, w, h, body, bar, dots, r = 10 }: { x: number; y: number; w: number; h: number; body: string; bar: string; dots: [string, string, string]; r?: number }): ReactNode {
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx={r} fill={body} />
      <path d={`M${x} ${y + r} a${r} ${r} 0 0 1 ${r} -${r} h${w - 2 * r} a${r} ${r} 0 0 1 ${r} ${r} v8 h-${w} z`} fill={bar} />
      {dots.map((c, i) => (
        <circle key={i} cx={x + 12 + i * 10} cy={y + 9} r={3} fill={c} />
      ))}
    </g>
  )
}

/** A flat drop shadow under a card: the same shape, offset down, in ink at a low alpha. */
const Drop = ({ x, y, w, h, r = 10, p }: { x: number; y: number; w: number; h: number; r?: number; p: Pal }): ReactNode => <rect x={x + 3} y={y + 6} width={w} height={h} rx={r} fill={p.shade} />

/** A bar of text: a round-capped line. */
const Bar = ({ x, y, w, c, t = 5 }: { x: number; y: number; w: number; c: string; t?: number }): ReactNode => <line x1={x} y1={y} x2={x + w} y2={y} stroke={c} strokeWidth={t} strokeLinecap="round" />

/** The big soft circle behind every scene, for depth. */
const Backdrop = ({ p, cx = 236, cy = 64, r = 96 }: { p: Pal; cx?: number; cy?: number; r?: number }): ReactNode => <circle cx={cx} cy={cy} r={r} fill={p.soft} />

// ---- the scenes (viewBox 320 x 180) -----------------------------------------------------------------------------

function Code({ p, m }: { p: Pal; m: MotifId }): ReactNode {
  const rows: Array<Array<[number, string]>> = [
    [[22, p.acc], [40, alpha(WHITE, 0.85)]],
    [[30, alpha(WHITE, 0.55)], [18, p.acc2], [26, alpha(WHITE, 0.85)]],
    [[16, p.acc], [52, alpha(WHITE, 0.4)]],
    [[34, alpha(WHITE, 0.85)], [30, p.acc2]],
    [[60, alpha(WHITE, 0.28)]],
    [[20, p.acc], [28, alpha(WHITE, 0.85)], [16, p.acc2]],
    [[40, alpha(WHITE, 0.55)]]
  ]
  const indent = [0, 12, 12, 24, 12, 0, 12]
  return (
    <g>
      <Backdrop p={p} />
      <Drop x={34} y={24} w={206} h={132} p={p} />
      <Win x={34} y={24} w={206} h={132} body={INK} bar={mix(INK, WHITE, 0.08)} dots={[p.acc, p.acc2, p.bg]} />
      {rows.map((segs, r) => {
        let x = 66 + indent[r]
        const y = 52 + r * 15
        return (
          <g key={r}>
            <Bar x={46} y={y} w={6} c={alpha(WHITE, 0.18)} t={4} />
            {segs.map(([w, c], i) => {
              const el = <Bar key={i} x={x} y={y} w={w} c={c} />
              x += w + 9
              return el
            })}
          </g>
        )
      })}
      <rect x={66 + 12 + 49} y={140 - 6} width={3} height={12} rx={1} fill={WHITE} />
      {/* What the program makes, floating over the editor. */}
      <Drop x={196} y={84} w={100} h={72} r={12} p={p} />
      <rect x={196} y={84} width={100} height={72} rx={12} fill={WHITE} />
      <Motif m={m} p={p} />
    </g>
  )
}

/** A coding plan's project, drawn small on the card beside its editor (so eight coding plans don't look alike). */
type MotifId = 'run' | 'guess' | 'train' | 'check' | 'cards' | 'printer' | 'vend' | 'car' | 'temp'
const MOTIF: Record<string, MotifId> = { python: 'guess', c: 'train', 'c#': 'check', 'c++': 'cards', go: 'printer', java: 'vend', rust: 'car', 'vs code': 'temp' }

function Motif({ m, p }: { m: MotifId; p: Pal }): ReactNode {
  const x = 196
  const y = 84
  switch (m) {
    case 'guess':
      return (
        <g>
          {[0, 1, 2].map((i) => (
            <rect key={i} x={x + 12 + i * 27} y={y + 18} width={22} height={30} rx={6} fill={i === 1 ? INK : p.bg} />
          ))}
          <path d={`M${x + 44} ${y + 28} a6 6 0 1 1 8 5.5 v3`} fill="none" stroke={WHITE} strokeWidth={3} strokeLinecap="round" />
          <circle cx={x + 52} cy={y + 41} r={1.8} fill={WHITE} />
          <Bar x={x + 14} y={y + 60} w={72} c={p.line} t={4} />
        </g>
      )
    case 'train':
      return (
        <g>
          <line x1={x + 10} y1={y + 46} x2={x + 90} y2={y + 46} stroke={p.line} strokeWidth={2} />
          {[0, 1, 2].map((i) => (
            <g key={i}>
              <rect x={x + 10 + i * 28} y={y + 20} width={24} height={20} rx={5} fill={i === 0 ? INK : p.bg} />
              <rect x={x + 14 + i * 28} y={y + 25} width={7} height={6} rx={1.5} fill={i === 0 ? p.acc : WHITE} />
              <circle cx={x + 16 + i * 28} cy={y + 42} r={3.5} fill={INK} />
              <circle cx={x + 28 + i * 28} cy={y + 42} r={3.5} fill={INK} />
            </g>
          ))}
          <Bar x={x + 14} y={y + 60} w={52} c={p.line} t={4} />
        </g>
      )
    case 'check':
      return (
        <g>
          {[0, 1, 2, 3, 4].map((i) => (
            <g key={i}>
              <rect x={x + 10 + i * 17} y={y + 22} width={13} height={13} rx={3.5} fill={i < 3 ? INK : p.bg} />
              {i < 3 && <path d={`M${x + 13 + i * 17} ${y + 28.5} l3 3 l5 -6`} fill="none" stroke={WHITE} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />}
            </g>
          ))}
          <Bar x={x + 12} y={y + 48} w={60} c={INK} t={4.5} />
          <Bar x={x + 12} y={y + 60} w={40} c={p.line} t={4} />
        </g>
      )
    case 'cards':
      return (
        <g>
          <rect x={x + 22} y={y + 12} width={32} height={46} rx={5} fill={p.bg} stroke={INK} strokeWidth={2} transform={`rotate(-12 ${x + 38} ${y + 35})`} />
          <rect x={x + 46} y={y + 12} width={32} height={46} rx={5} fill={WHITE} stroke={INK} strokeWidth={2} transform={`rotate(10 ${x + 62} ${y + 35})`} />
          <path d={`M${x + 62} ${y + 26} l7 9 l-7 9 l-7 -9 z`} fill={p.accDeep} transform={`rotate(10 ${x + 62} ${y + 35})`} />
        </g>
      )
    case 'printer':
      return (
        <g>
          <rect x={x + 32} y={y + 12} width={36} height={18} rx={2} fill={p.bg} />
          <rect x={x + 18} y={y + 26} width={64} height={24} rx={6} fill={INK} />
          <circle cx={x + 72} cy={y + 34} r={2.5} fill={p.acc} />
          <rect x={x + 30} y={y + 44} width={40} height={20} rx={2} fill={WHITE} stroke={p.line} strokeWidth={1.6} />
          <Bar x={x + 36} y={y + 52} w={26} c={p.line} t={3} />
          <Bar x={x + 36} y={y + 58} w={18} c={p.line} t={3} />
        </g>
      )
    case 'vend':
      return (
        <g>
          <rect x={x + 26} y={y + 8} width={48} height={58} rx={6} fill={INK} />
          {[0, 1, 2].flatMap((r) =>
            [0, 1].map((c) => <rect key={`${r}-${c}`} x={x + 31 + c * 15} y={y + 13 + r * 13} width={11} height={9} rx={2} fill={[p.acc, p.acc2, WHITE][(r + c) % 3]} />)
          )}
          <rect x={x + 62} y={y + 14} width={7} height={20} rx={2} fill={alpha(WHITE, 0.3)} />
          <rect x={x + 31} y={y + 54} width={30} height={7} rx={2} fill={alpha(WHITE, 0.3)} />
        </g>
      )
    case 'car':
      return (
        <g>
          <rect x={x + 10} y={y + 14} width={22} height={22} rx={5} fill={INK} />
          <path d={`M${x + 17} ${y + 31} v-12 h5 a3.5 3.5 0 0 1 0 7 h-5`} fill="none" stroke={WHITE} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" />
          <path d={`M${x + 40} ${y + 46} v-8 l8 -10 h22 l10 10 h6 v8 z`} fill={p.accDeep} />
          <rect x={x + 52} y={y + 31} width={8} height={7} rx={1.5} fill={WHITE} />
          <rect x={x + 63} y={y + 31} width={8} height={7} rx={1.5} fill={WHITE} />
          <circle cx={x + 52} cy={y + 47} r={5} fill={INK} />
          <circle cx={x + 76} cy={y + 47} r={5} fill={INK} />
          <Bar x={x + 12} y={y + 60} w={74} c={p.line} t={3} />
        </g>
      )
    case 'temp':
      return (
        <g>
          <rect x={x + 22} y={y + 10} width={14} height={40} rx={7} fill={p.bg} stroke={INK} strokeWidth={2} />
          <rect x={x + 26} y={y + 24} width={6} height={26} rx={3} fill={p.accDeep} />
          <circle cx={x + 29} cy={y + 54} r={9} fill={p.accDeep} stroke={INK} strokeWidth={2} />
          <Bar x={x + 50} y={y + 26} w={34} c={INK} t={6} />
          <Bar x={x + 50} y={y + 40} w={24} c={p.line} t={4} />
        </g>
      )
    case 'run':
      return (
        <g>
          <circle cx={x + 22} cy={y + 24} r={10} fill={p.bg} />
          <path d={`M${x + 19} ${y + 19} l8 5 l-8 5 z`} fill={INK} />
          <Bar x={x + 40} y={y + 20} w={46} c={INK} />
          <Bar x={x + 40} y={y + 30} w={30} c={p.line} />
          <Bar x={x + 14} y={y + 52} w={72} c={p.mid} />
        </g>
      )
  }
}

function Mug({ p }: { p: Pal }): ReactNode {
  const f = isoAt(160, 108, 1)
  const band = [mix(WHITE, p.bg, 0.55), mix(WHITE, p.bg, 0.2), WHITE, mix(WHITE, p.bg, 0.12), mix(WHITE, p.bg, 0.4), mix(WHITE, p.deep, 0.35)]
  return (
    <g>
      <Backdrop p={p} cx={160} cy={80} r={92} />
      {/* The viewport floor: a grid on a soft disc. */}
      <ellipse cx={160} cy={138} rx={138} ry={36} fill={p.mid} />
      <clipPath id="mg-thumb-floor">
        <ellipse cx={160} cy={138} rx={138} ry={36} />
      </clipPath>
      <g clipPath="url(#mg-thumb-floor)" stroke={alpha(WHITE, 0.32)} strokeWidth={1.2}>
        {[-6, -4, -2, 0, 2, 4, 6].map((i) => (
          <g key={i}>
            <line x1={f(i * 12, -90)[0]} y1={f(i * 12, -90)[1] + 30} x2={f(i * 12, 90)[0]} y2={f(i * 12, 90)[1] + 30} />
            <line x1={f(-90, i * 12)[0]} y1={f(-90, i * 12)[1] + 30} x2={f(90, i * 12)[0]} y2={f(90, i * 12)[1] + 30} />
          </g>
        ))}
      </g>
      {/* A cube and a ball beside the mug. */}
      <ellipse cx={74} cy={140} rx={24} ry={7} fill={p.shade} />
      <Box f={isoAt(74, 112, 1)} at={[-14, -14, 0]} size={[28, 28, 28]} top={mix(p.acc, WHITE, 0.4)} left={p.acc} right={p.accDeep} />
      <ellipse cx={252} cy={144} rx={20} ry={6} fill={p.shade} />
      <circle cx={252} cy={126} r={18} fill={p.acc2} />
      <circle cx={246} cy={120} r={11} fill={mix(p.acc2, WHITE, 0.45)} />
      <circle cx={243} cy={116} r={3.5} fill={WHITE} />
      {/* The mug: a faceted white cylinder with a handle. */}
      <ellipse cx={156} cy={138} rx={48} ry={12} fill={p.shade} />
      <path d="M186 74 h10 a20 22 0 0 1 0 44 h-10" fill="none" stroke={mix(WHITE, p.deep, 0.35)} strokeWidth={12} />
      <path d="M186 74 h10 a20 22 0 0 1 0 44 h-10" fill="none" stroke={mix(WHITE, p.bg, 0.25)} strokeWidth={6} />
      <clipPath id="mg-thumb-mug">
        <path d="M120 62 V124 A36 12 0 0 0 192 124 V62 Z" />
      </clipPath>
      <g clipPath="url(#mg-thumb-mug)">
        {band.map((c, i) => (
          <rect key={i} x={120 + i * 12} y={50} width={12.5} height={100} fill={c} />
        ))}
      </g>
      <ellipse cx={156} cy={62} rx={36} ry={12} fill={WHITE} />
      <ellipse cx={156} cy={63} rx={30} ry={9} fill={p.deep} />
      <ellipse cx={156} cy={65} rx={26} ry={6.5} fill={mix(p.deep, INK, 0.35)} />
      {/* The axes gizmo, top left. */}
      <g strokeWidth={2.5} strokeLinecap="round">
        <line x1={30} y1={40} x2={48} y2={30} stroke={p.deep} />
        <line x1={30} y1={40} x2={30} y2={20} stroke={p.deep} />
        <line x1={30} y1={40} x2={14} y2={30} stroke={p.deep} />
        <circle cx={48} cy={30} r={4} fill={p.acc} />
        <circle cx={30} cy={20} r={4} fill={p.acc2} />
        <circle cx={14} cy={30} r={4} fill={WHITE} />
      </g>
    </g>
  )
}

function Lamp({ p }: { p: Pal }): ReactNode {
  const arm = mix(INK, WHITE, 0.1)
  return (
    <g>
      <Backdrop p={p} cx={96} cy={60} r={90} />
      {/* The desk. */}
      <rect x={0} y={140} width={320} height={40} fill={p.mid} />
      <rect x={0} y={140} width={320} height={5} fill={mix(p.mid, WHITE, 0.3)} />
      {/* The light on the desk: a flat pool, not a glow. */}
      <polygon points={pts([206, 74], [232, 92], [276, 148], [138, 148])} fill={alpha(WHITE, 0.45)} />
      <ellipse cx={208} cy={148} rx={70} ry={10} fill={alpha(WHITE, 0.55)} />
      {/* A book under the light. */}
      <rect x={176} y={134} width={58} height={10} rx={2} fill={p.acc} />
      <rect x={180} y={127} width={50} height={8} rx={2} fill={p.acc2} />
      {/* The lamp. */}
      <ellipse cx={92} cy={146} rx={34} ry={7} fill={p.shade} />
      <path d="M62 140 a30 8 0 0 0 60 0 v-6 a30 8 0 0 0 -60 0 z" fill={INK} />
      <ellipse cx={92} cy={134} rx={30} ry={8} fill={arm} />
      <g stroke={arm} strokeWidth={8} strokeLinecap="round" fill="none">
        <line x1={92} y1={130} x2={128} y2={70} />
        <line x1={128} y1={70} x2={186} y2={52} />
      </g>
      <circle cx={128} cy={70} r={7} fill={WHITE} />
      <circle cx={92} cy={130} r={6} fill={WHITE} />
      {/* The shade: a cone pointing down-right, white inside. */}
      <g transform="rotate(32 196 60)">
        <path d="M176 44 h40 l14 34 h-68 z" fill={p.acc} />
        <path d="M176 44 h40 l2 6 h-44 z" fill={mix(p.acc, WHITE, 0.4)} />
        <ellipse cx={196} cy={78} rx={34} ry={7} fill={WHITE} />
        <circle cx={196} cy={44} r={6} fill={arm} />
      </g>
    </g>
  )
}

function Plate({ p }: { p: Pal }): ReactNode {
  const f = isoAt(150, 70, 1)
  const top = WHITE
  const left = mix(WHITE, p.bg, 0.6)
  const right = mix(p.bg, INK, 0.2)
  const hole = (x: number, y: number, z: number, r: number): ReactNode => {
    const [cx, cy] = f(x, y, z)
    return <ellipse key={`${x}-${y}`} cx={cx} cy={cy} rx={r * 1.22} ry={r * 0.7} fill={p.deep} />
  }
  return (
    <g>
      <Backdrop p={p} cx={80} cy={50} r={84} />
      {/* The build plate grid. */}
      <polygon points={pts(f(-60, -30, -14), f(140, -30, -14), f(140, 120, -14), f(-60, 120, -14))} fill={p.mid} />
      {[0, 1, 2, 3, 4].map((i) => (
        <g key={i} stroke={alpha(WHITE, 0.3)} strokeWidth={1}>
          <line x1={f(-60 + i * 50, -30, -14)[0]} y1={f(-60 + i * 50, -30, -14)[1]} x2={f(-60 + i * 50, 120, -14)[0]} y2={f(-60 + i * 50, 120, -14)[1]} />
          <line x1={f(-60, -30 + i * 37.5, -14)[0]} y1={f(-60, -30 + i * 37.5, -14)[1]} x2={f(140, -30 + i * 37.5, -14)[0]} y2={f(140, -30 + i * 37.5, -14)[1]} />
        </g>
      ))}
      {/* The phone stand: a base, a back that leans, a lip at the front. */}
      <Box f={f} at={[0, 0, 0]} size={[90, 64, 10]} top={top} left={left} right={right} />
      {hole(20, 20, 10, 6)}
      {hole(70, 20, 10, 6)}
      <Box f={f} at={[0, 0, 10]} size={[90, 12, 54]} top={top} left={left} right={right} />
      <Box f={f} at={[0, 52, 10]} size={[90, 12, 12]} top={top} left={left} right={right} />
      {/* The phone resting in it. */}
      <polygon points={pts(f(14, 24, 10), f(76, 24, 10), f(76, 14, 76), f(14, 14, 76))} fill={INK} />
      <polygon points={pts(f(19, 23.4, 15), f(71, 23.4, 15), f(71, 15, 71), f(19, 15, 71))} fill={p.acc} />
      {/* A dimension line. */}
      <g stroke={p.deep} strokeWidth={1.8} strokeLinecap="round">
        <line x1={f(0, 84, 0)[0]} y1={f(0, 84, 0)[1]} x2={f(90, 84, 0)[0]} y2={f(90, 84, 0)[1]} />
        <line x1={f(0, 78, 0)[0]} y1={f(0, 78, 0)[1]} x2={f(0, 90, 0)[0]} y2={f(0, 90, 0)[1]} />
        <line x1={f(90, 78, 0)[0]} y1={f(90, 78, 0)[1]} x2={f(90, 90, 0)[0]} y2={f(90, 90, 0)[1]} />
      </g>
    </g>
  )
}

function Web({ p }: { p: Pal }): ReactNode {
  return (
    <g>
      <Backdrop p={p} cx={60} cy={150} r={90} />
      <Drop x={26} y={22} w={214} h={140} p={p} />
      <Win x={26} y={22} w={214} h={140} body={WHITE} bar={mix(WHITE, p.bg, 0.4)} dots={[p.acc, p.acc2, p.mid]} />
      <rect x={90} y={26} width={90} height={10} rx={5} fill={WHITE} />
      {/* The hero: a picture with hills and a sun. */}
      <rect x={38} y={46} width={190} height={58} rx={8} fill={p.acc} />
      <circle cx={196} cy={64} r={9} fill={WHITE} />
      <polygon points={pts([38, 104], [86, 70], [124, 104])} fill={p.accDeep} />
      <polygon points={pts([96, 104], [146, 62], [196, 104])} fill={mix(p.accDeep, INK, 0.25)} />
      <Bar x={44} y={118} w={96} c={INK} t={8} />
      <Bar x={44} y={132} w={140} c={p.line} />
      <rect x={44} y={142} width={44} height={12} rx={6} fill={INK} />
      {/* The phone view of the same page. */}
      <Drop x={222} y={40} w={70} h={126} r={14} p={p} />
      <rect x={222} y={40} width={70} height={126} rx={14} fill={INK} />
      <rect x={227} y={45} width={60} height={116} rx={10} fill={WHITE} />
      <rect x={232} y={58} width={50} height={34} rx={5} fill={p.acc} />
      <circle cx={272} cy={67} r={5} fill={WHITE} />
      <Bar x={236} y={102} w={36} c={INK} t={5} />
      <Bar x={236} y={112} w={42} c={p.line} t={3.5} />
      <Bar x={236} y={120} w={30} c={p.line} t={3.5} />
      <rect x={236} y={130} width={26} height={9} rx={4.5} fill={INK} />
      <rect x={248} y={49} width={18} height={4} rx={2} fill={INK} />
    </g>
  )
}

function Table({ p }: { p: Pal }): ReactNode {
  const cols = [60, 112, 164, 216]
  return (
    <g>
      <Backdrop p={p} cx={262} cy={150} r={92} />
      <Drop x={22} y={20} w={232} h={140} p={p} />
      <rect x={22} y={20} width={232} height={140} rx={10} fill={WHITE} />
      <path d="M22 30 a10 10 0 0 1 10 -10 h212 a10 10 0 0 1 10 10 v10 h-232 z" fill={p.deep} />
      <rect x={22} y={40} width={26} height={120} fill={mix(WHITE, p.bg, 0.45)} />
      {/* A highlighted column. */}
      <rect x={160} y={40} width={50} height={110} fill={mix(p.acc, WHITE, 0.25)} />
      {cols.map((x, c) => (
        <Bar key={`h${c}`} x={x} y={30} w={28} c={alpha(WHITE, 0.85)} t={4.5} />
      ))}
      {[0, 1, 2, 3, 4, 5].map((r) => (
        <g key={r}>
          <line x1={22} y1={58 + r * 18} x2={254} y2={58 + r * 18} stroke={mix(WHITE, p.bg, 0.7)} strokeWidth={1} />
          <Bar x={31} y={49 + r * 18} w={8} c={p.line} t={4} />
          {cols.map((x, c) => (
            <Bar key={c} x={x} y={49 + r * 18} w={[34, 22, 30, 18][(c + r) % 4]} c={c === 2 ? INK : mix(p.bg, INK, 0.3)} t={4} />
          ))}
        </g>
      ))}
      {/* The selected cell. */}
      <rect x={106} y={76} width={50} height={18} rx={2} fill="none" stroke={INK} strokeWidth={2.4} />
      <rect x={152} y={90} width={6} height={6} fill={INK} />
      {/* A chart from the table. */}
      <Drop x={208} y={86} w={92} h={74} r={12} p={p} />
      <rect x={208} y={86} width={92} height={74} rx={12} fill={INK} />
      {[
        [22, p.acc],
        [38, p.acc2],
        [28, WHITE],
        [46, p.acc],
        [34, p.acc2]
      ].map(([h, c], i) => (
        <rect key={i} x={220 + i * 15} y={148 - (h as number)} width={10} height={h as number} rx={3} fill={c as string} />
      ))}
    </g>
  )
}

function Plot({ p }: { p: Pal }): ReactNode {
  const line: Pt[] = [
    [58, 128],
    [82, 118],
    [106, 122],
    [130, 100],
    [154, 106],
    [178, 84],
    [202, 90],
    [226, 66],
    [250, 58]
  ]
  return (
    <g>
      <Backdrop p={p} cx={70} cy={40} r={80} />
      <rect x={48} y={30} width={240} height={136} rx={12} fill={mix(WHITE, p.bg, 0.35)} />
      <Drop x={30} y={18} w={240} h={136} r={12} p={p} />
      <rect x={30} y={18} width={240} height={136} rx={12} fill={WHITE} />
      {[0, 1, 2, 3].map((i) => (
        <line key={i} x1={48} y1={40 + i * 28} x2={256} y2={40 + i * 28} stroke={mix(WHITE, p.bg, 0.7)} strokeWidth={1.2} />
      ))}
      <polygon points={pts(...line, [250, 136], [58, 136])} fill={mix(p.acc, WHITE, 0.15)} />
      <polyline points={pts(...line)} fill="none" stroke={INK} strokeWidth={3} strokeLinejoin="round" strokeLinecap="round" />
      {line.map(([x, y], i) => (i % 2 ? null : <circle key={i} cx={x} cy={y} r={4.5} fill={WHITE} stroke={INK} strokeWidth={2.4} />))}
      <line x1={48} y1={136} x2={256} y2={136} stroke={p.line} strokeWidth={2} />
      {/* The point being read. */}
      <circle cx={226} cy={66} r={7} fill={p.acc2} stroke={INK} strokeWidth={2.4} />
      <rect x={186} y={30} width={52} height={20} rx={6} fill={INK} />
      <Bar x={194} y={40} w={28} c={WHITE} t={4} />
      <path d="M220 50 l6 6 l6 -6 z" fill={INK} />
    </g>
  )
}

function Network({ p }: { p: Pal }): ReactNode {
  const L: Array<[number, number[]]> = [
    [120, [52, 82, 112, 142]],
    [178, [40, 70, 100, 130, 160]],
    [234, [76, 112]]
  ]
  // A "7" on a 5 x 6 grid: the picture the network reads.
  const on = new Set(['0,0', '1,0', '2,0', '3,0', '4,0', '4,1', '3,2', '2,3', '2,4', '2,5'])
  return (
    <g>
      <Backdrop p={p} cx={176} cy={96} r={88} />
      <Drop x={20} y={50} w={70} h={82} r={10} p={p} />
      <rect x={20} y={50} width={70} height={82} rx={10} fill={WHITE} />
      {[0, 1, 2, 3, 4].flatMap((x) =>
        [0, 1, 2, 3, 4, 5].map((y) => <rect key={`${x}-${y}`} x={29 + x * 11} y={58 + y * 11} width={9} height={9} rx={2} fill={on.has(`${x},${y}`) ? INK : mix(WHITE, p.bg, 0.55)} />)
      )}
      <g strokeWidth={1.6}>
        {L.slice(0, 2).flatMap(([x, ys], li) =>
          ys.flatMap((y, a) => L[li + 1][1].map((y2, b) => <line key={`${x}-${y}-${y2}`} x1={x} y1={y} x2={L[li + 1][0]} y2={y2} stroke={(a + b) % 3 === 0 ? INK : alpha(INK, 0.16)} />))
        )}
        {[52, 82, 112, 142].map((y) => (
          <line key={y} x1={92} y1={91} x2={120} y2={y} stroke={alpha(INK, 0.16)} />
        ))}
      </g>
      {L.flatMap(([x, ys], li) => ys.map((y, i) => <circle key={`${x}-${y}`} cx={x} cy={y} r={li === 1 ? 9 : 10} fill={li === 2 && i === 0 ? p.acc : WHITE} stroke={INK} strokeWidth={2.4} />))}
      {/* The answer. */}
      <rect x={256} y={64} width={48} height={60} rx={10} fill={INK} />
      <Bar x={266} y={80} w={28} c={p.acc} t={6} />
      <Bar x={266} y={94} w={12} c={alpha(WHITE, 0.4)} t={6} />
      <Bar x={266} y={108} w={6} c={alpha(WHITE, 0.4)} t={6} />
    </g>
  )
}

function Terminal({ p }: { p: Pal }): ReactNode {
  const lines: Array<[number, string]> = [
    [86, alpha(WHITE, 0.85)],
    [120, alpha(WHITE, 0.4)],
    [96, alpha(WHITE, 0.4)],
    [70, alpha(WHITE, 0.85)],
    [104, alpha(WHITE, 0.4)]
  ]
  const folder = (x: number, y: number, c: string, key: string): ReactNode => (
    <g key={key}>
      <path d={`M${x} ${y + 6} a6 6 0 0 1 6 -6 h18 l6 6 h30 a6 6 0 0 1 6 6 v34 a6 6 0 0 1 -6 6 h-54 a6 6 0 0 1 -6 -6 z`} fill={mix(c, INK, 0.18)} />
      <rect x={x} y={y + 12} width={66} height={36} rx={6} fill={c} />
    </g>
  )
  return (
    <g>
      <Backdrop p={p} cx={250} cy={130} r={90} />
      <Drop x={24} y={22} w={200} h={136} p={p} />
      <Win x={24} y={22} w={200} h={136} body={INK} bar={mix(INK, WHITE, 0.08)} dots={[p.acc, p.acc2, p.bg]} />
      {lines.map(([w, c], i) => (
        <g key={i}>
          {i % 3 === 0 && <path d={`M38 ${46 + i * 18} l6 4 l-6 4`} fill="none" stroke={p.acc} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" />}
          <Bar x={i % 3 === 0 ? 52 : 38} y={50 + i * 18} w={w} c={c} />
        </g>
      ))}
      <path d="M38 136 l6 4 l-6 4" fill="none" stroke={p.acc} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" />
      <rect x={52} y={134} width={8} height={12} rx={1.5} fill={p.acc2} />
      {/* The folders it tidies, sorted. */}
      {folder(222, 54, p.acc, 'a')}
      {folder(236, 82, WHITE, 'b')}
      {folder(250, 110, p.acc2, 'c')}
    </g>
  )
}

function Game({ p }: { p: Pal }): ReactNode {
  const ground = p.deep
  return (
    <g>
      <circle cx={262} cy={40} r={20} fill={WHITE} />
      <rect x={34} y={30} width={60} height={16} rx={8} fill={p.soft} />
      <rect x={48} y={22} width={34} height={16} rx={8} fill={p.soft} />
      <rect x={176} y={56} width={52} height={14} rx={7} fill={p.soft} />
      {/* The ground, in blocks. */}
      {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
        <g key={i}>
          <rect x={i * 40} y={144} width={40} height={36} fill={i % 2 ? ground : mix(ground, INK, 0.12)} />
          <rect x={i * 40} y={144} width={40} height={7} fill={mix(p.mid, WHITE, 0.2)} />
        </g>
      ))}
      {/* A floating platform with coins over it. */}
      <rect x={120} y={96} width={84} height={14} rx={4} fill={ground} />
      <rect x={120} y={96} width={84} height={5} rx={2} fill={mix(p.mid, WHITE, 0.2)} />
      {[136, 162, 188].map((x) => (
        <g key={x}>
          <circle cx={x} cy={80} r={7} fill={p.acc2} stroke={INK} strokeWidth={2} />
          <line x1={x} y1={76} x2={x} y2={84} stroke={INK} strokeWidth={2} strokeLinecap="round" />
        </g>
      ))}
      {/* The player. */}
      <rect x={58} y={114} width={28} height={30} rx={8} fill={p.acc} stroke={INK} strokeWidth={2.4} />
      <circle cx={68} cy={126} r={2.6} fill={INK} />
      <circle cx={78} cy={126} r={2.6} fill={INK} />
      {/* The door at the end. */}
      <rect x={250} y={96} width={36} height={48} rx={4} fill={INK} />
      <rect x={256} y={102} width={24} height={42} rx={3} fill={WHITE} />
      <circle cx={274} cy={124} r={2.6} fill={INK} />
    </g>
  )
}

/**
 * A tiny 3D level (Intro to Unreal's project, MIC-144): an isometric room with a crate, a pillar and a lamp, the
 * player walking up to a door that has swung open over its dashed trigger box. No engine marks, just the work.
 */
function Level({ p }: { p: Pal }): ReactNode {
  const f = isoAt(160, 46, 0.92)
  const wallTop = mix(p.bg, WHITE, 0.35)
  const wallL = mix(p.mid, WHITE, 0.15)
  const wallR = p.line
  const [px, py] = f(70, 40, 0)
  const [lx, ly] = f(30, 74, 52)
  return (
    <g>
      <circle cx={276} cy={30} r={16} fill={WHITE} />
      <rect x={22} y={22} width={58} height={14} rx={7} fill={p.soft} />
      {/* The floor slab. */}
      <Box f={f} at={[0, 0, -10]} size={[124, 124, 10]} top={mix(p.bg, WHITE, 0.55)} left={p.line} right={p.deep} />
      {/* The back walls, with a doorway in the right one. */}
      <Box f={f} at={[0, 0, 0]} size={[6, 124, 36]} top={wallTop} left={wallL} right={wallR} />
      <Box f={f} at={[6, 0, 0]} size={[62, 6, 36]} top={wallTop} left={wallL} right={wallR} />
      <Box f={f} at={[90, 0, 0]} size={[34, 6, 36]} top={wallTop} left={wallL} right={wallR} />
      <Box f={f} at={[68, 0, 28]} size={[22, 6, 8]} top={wallTop} left={wallL} right={wallR} />
      {/* The trigger box on the floor, and the door swung open on its hinge. */}
      <polygon points={pts(f(62, 6, 0.5), f(98, 6, 0.5), f(98, 38, 0.5), f(62, 38, 0.5))} fill="none" stroke={INK} strokeWidth={1.6} strokeDasharray="4 3" strokeLinejoin="round" />
      <Box f={f} at={[84, 6, 0]} size={[5, 22, 27]} top={mix(p.acc, WHITE, 0.3)} left={p.acc} right={p.accDeep} />
      {/* The player, walking up to the door. */}
      <rect x={px - 9} y={py - 30} width={18} height={30} rx={9} fill={p.acc2} stroke={INK} strokeWidth={2.2} />
      <circle cx={px - 3} cy={py - 21} r={2} fill={INK} />
      <circle cx={px + 3} cy={py - 21} r={2} fill={INK} />
      {/* A crate and a pillar. */}
      <Box f={f} at={[20, 62, 0]} size={[24, 24, 24]} top={mix(p.acc, WHITE, 0.35)} left={p.acc} right={p.accDeep} />
      <Box f={f} at={[86, 88, 0]} size={[14, 14, 44]} top={WHITE} left={mix(p.bg, WHITE, 0.6)} right={p.mid} />
      {/* The lamp over the crate. */}
      <line x1={lx} y1={ly - 22} x2={lx} y2={ly - 7} stroke={INK} strokeWidth={1.6} />
      <circle cx={lx} cy={ly} r={7} fill={WHITE} stroke={INK} strokeWidth={2} />
      {[-1, 1].map((d) => (
        <line key={d} x1={lx + d * 11} y1={ly + 6} x2={lx + d * 16} y2={ly + 12} stroke={INK} strokeWidth={1.6} strokeLinecap="round" />
      ))}
    </g>
  )
}

function Database({ p }: { p: Pal }): ReactNode {
  const disc = (y: number, c: string, key: string): ReactNode => (
    <g key={key}>
      <path d={`M60 ${y} v22 a44 13 0 0 0 88 0 v-22`} fill={mix(c, INK, 0.12)} />
      <ellipse cx={104} cy={y} rx={44} ry={13} fill={c} />
    </g>
  )
  return (
    <g>
      <Backdrop p={p} cx={104} cy={90} r={84} />
      <ellipse cx={104} cy={150} rx={56} ry={13} fill={p.shade} />
      {disc(114, p.acc2, 'c')}
      {disc(84, WHITE, 'b')}
      {disc(54, p.acc, 'a')}
      {/* A ticket from the box office. */}
      <Drop x={176} y={36} w={118} h={112} r={12} p={p} />
      <rect x={176} y={36} width={118} height={112} rx={12} fill={WHITE} />
      <rect x={176} y={36} width={118} height={26} rx={12} fill={INK} />
      <rect x={176} y={50} width={118} height={12} fill={INK} />
      <Bar x={188} y={49} w={50} c={WHITE} t={5} />
      {[0, 1, 2, 3].map((r) => (
        <g key={r}>
          <Bar x={188} y={78 + r * 18} w={30} c={p.deep} t={4.5} />
          <Bar x={228} y={78 + r * 18} w={[40, 26, 34, 20][r]} c={r === 1 ? INK : p.line} t={4.5} />
          {r < 3 && <line x1={182} y1={87 + r * 18} x2={288} y2={87 + r * 18} stroke={mix(WHITE, p.bg, 0.6)} strokeWidth={1} />}
        </g>
      ))}
    </g>
  )
}

function Git({ p }: { p: Pal }): ReactNode {
  const commit = (x: number, y: number, c: string): ReactNode => <circle key={`${x}-${y}`} cx={x} cy={y} r={9} fill={c} stroke={INK} strokeWidth={2.6} />
  return (
    <g>
      <Backdrop p={p} cx={160} cy={180} r={110} />
      <line x1={20} y1={120} x2={300} y2={120} stroke={INK} strokeWidth={4} strokeLinecap="round" />
      <path d="M72 120 C 96 120, 96 64, 124 64 H 196 C 224 64, 224 120, 248 120" fill="none" stroke={p.accDeep} strokeWidth={4} strokeLinecap="round" />
      {[40, 72, 160, 248, 284].map((x) => commit(x, 120, WHITE))}
      {[124, 160, 196].map((x) => commit(x, 64, p.acc))}
      {commit(248, 120, p.acc2)}
      {/* The pull request. */}
      <Drop x={20} y={22} w={88} h={40} r={10} p={p} />
      <rect x={20} y={22} width={88} height={40} rx={10} fill={WHITE} />
      <circle cx={38} cy={42} r={9} fill={p.acc2} />
      <Bar x={54} y={37} w={40} c={INK} t={5} />
      <Bar x={54} y={48} w={26} c={p.line} t={4} />
      <rect x={232} y={140} width={66} height={22} rx={11} fill={INK} />
      <Bar x={246} y={151} w={38} c={WHITE} t={4.5} />
    </g>
  )
}

function Design({ p }: { p: Pal }): ReactNode {
  const screen = (x: number, y: number, key: string, first: boolean): ReactNode => (
    <g key={key}>
      <Drop x={x} y={y} w={84} h={132} r={12} p={p} />
      <rect x={x} y={y} width={84} height={132} rx={12} fill={WHITE} />
      <circle cx={x + 42} cy={y + 30} r={12} fill={first ? p.acc : p.acc2} />
      <rect x={x + 12} y={y + 54} width={60} height={12} rx={4} fill={mix(WHITE, p.bg, 0.6)} />
      <rect x={x + 12} y={y + 72} width={60} height={12} rx={4} fill={mix(WHITE, p.bg, 0.6)} />
      <rect x={x + 12} y={y + 96} width={60} height={14} rx={7} fill={INK} />
      <Bar x={x + 30} y={y + 120} w={24} c={p.line} t={3.5} />
    </g>
  )
  return (
    <g>
      {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((i) => [0, 1, 2, 3, 4, 5].map((j) => <circle key={`${i}-${j}`} cx={16 + i * 32} cy={14 + j * 32} r={1.6} fill={p.line} />))}
      {screen(52, 24, 'a', true)}
      {screen(172, 24, 'b', false)}
      <path d="M136 90 h28" stroke={INK} strokeWidth={2.4} strokeLinecap="round" />
      <path d="M158 84 l6 6 l-6 6" fill="none" stroke={INK} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" />
      {/* The selection on the second screen's button. */}
      <rect x={180} y={116} width={68} height={22} fill="none" stroke={p.accDeep} strokeWidth={2} />
      {[
        [180, 116],
        [248, 116],
        [180, 138],
        [248, 138]
      ].map(([x, y]) => (
        <rect key={`${x}-${y}`} x={x - 3.5} y={y - 3.5} width={7} height={7} fill={WHITE} stroke={p.accDeep} strokeWidth={2} />
      ))}
      {/* The pointer. */}
      <path d="M252 140 l0 22 l6 -6 l5 10 l5 -2 l-5 -10 l8 0 z" fill={INK} stroke={WHITE} strokeWidth={1.6} strokeLinejoin="round" />
    </g>
  )
}

function Phone({ p }: { p: Pal }): ReactNode {
  const covers = [p.acc, p.acc2, p.deep, mix(p.acc, INK, 0.2)]
  return (
    <g>
      <Backdrop p={p} cx={160} cy={96} r={92} />
      <Drop x={112} y={10} w={96} h={174} r={18} p={p} />
      <rect x={112} y={10} width={96} height={174} rx={18} fill={INK} />
      <rect x={118} y={16} width={84} height={162} rx={13} fill={WHITE} />
      <rect x={146} y={20} width={28} height={7} rx={3.5} fill={INK} />
      <Bar x={128} y={42} w={44} c={INK} t={7} />
      {covers.map((c, i) => (
        <g key={i}>
          <rect x={128} y={56 + i * 28} width={16} height={22} rx={3} fill={c} />
          <Bar x={152} y={63 + i * 28} w={38} c={INK} t={4.5} />
          <Bar x={152} y={72 + i * 28} w={24} c={p.line} t={3.5} />
        </g>
      ))}
      {/* Books beside it. */}
      <rect x={30} y={96} width={22} height={70} rx={3} fill={p.acc} />
      <rect x={56} y={110} width={18} height={56} rx={3} fill={WHITE} />
      <rect x={78} y={102} width={20} height={64} rx={3} fill={p.acc2} transform="rotate(8 88 134)" />
      <rect x={232} y={150} width={62} height={16} rx={3} fill={p.acc2} />
      <rect x={238} y={136} width={52} height={14} rx={3} fill={WHITE} />
      <rect x={228} y={166} width={70} height={14} rx={3} fill={p.acc} />
    </g>
  )
}

function Circuit({ p }: { p: Pal }): ReactNode {
  const leds = [p.acc, WHITE, p.acc2, WHITE]
  return (
    <g>
      <Backdrop p={p} cx={70} cy={150} r={84} />
      <Drop x={40} y={36} w={150} h={110} r={12} p={p} />
      <rect x={40} y={36} width={150} height={110} rx={12} fill={p.deep} />
      {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => (
        <rect key={i} x={56 + i * 12} y={44} width={6} height={8} rx={1} fill={INK} />
      ))}
      <rect x={88} y={74} width={56} height={40} rx={4} fill={INK} />
      {[0, 1, 2, 3].map((i) => (
        <g key={i}>
          <rect x={92 + i * 13} y={68} width={4} height={6} fill={alpha(WHITE, 0.6)} />
          <rect x={92 + i * 13} y={114} width={4} height={6} fill={alpha(WHITE, 0.6)} />
        </g>
      ))}
      <circle cx={60} cy={128} r={6} fill={alpha(WHITE, 0.6)} />
      {/* Wires out to a row of lights. */}
      <g fill="none" strokeWidth={3} strokeLinecap="round">
        {leds.map((c, i) => (
          <path key={i} d={`M${62 + i * 12} 48 C ${62 + i * 12} 16, ${222 + i * 22} 16, ${222 + i * 22} 90`} stroke={i % 2 ? INK : p.accDeep} />
        ))}
      </g>
      <rect x={206} y={110} width={102} height={36} rx={8} fill={WHITE} />
      {leds.map((c, i) => (
        <g key={i}>
          <line x1={222 + i * 22} y1={90} x2={222 + i * 22} y2={110} stroke={INK} strokeWidth={2} />
          <circle cx={222 + i * 22} cy={128} r={9} fill={c} stroke={INK} strokeWidth={2.4} />
        </g>
      ))}
    </g>
  )
}

function Containers({ p }: { p: Pal }): ReactNode {
  const f = isoAt(150, 70, 1)
  const box = (x: number, y: number, z: number, c: string, key: string): ReactNode => (
    <g key={key}>
      <Box f={f} at={[x, y, z]} size={[44, 30, 26]} top={mix(c, WHITE, 0.45)} left={c} right={mix(c, INK, 0.22)} />
      {[8, 18, 28, 38].map((i) => {
        const a = f(x + i, y + 30, z + 4)
        const b = f(x + i, y + 30, z + 22)
        return <line key={i} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke={mix(c, INK, 0.25)} strokeWidth={1.6} />
      })}
    </g>
  )
  return (
    <g>
      <Backdrop p={p} cx={70} cy={60} r={80} />
      <Box f={f} at={[-20, -20, -12]} size={[124, 84, 12]} top={p.mid} left={p.deep} right={mix(p.deep, INK, 0.2)} />
      {box(0, 0, 0, p.acc, 'a')}
      {box(50, 0, 0, WHITE, 'b')}
      {box(0, 34, 0, p.acc2, 'c')}
      {box(50, 34, 0, p.acc, 'd')}
      {box(0, 0, 26, WHITE, 'e')}
      {box(25, 17, 52, p.acc2, 'f')}
      {/* The file that runs them. */}
      <Drop x={226} y={40} w={76} h={96} r={10} p={p} />
      <rect x={226} y={40} width={76} height={96} rx={10} fill={INK} />
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <Bar key={i} x={236 + (i % 3 ? 8 : 0)} y={56 + i * 13} w={[40, 28, 34, 44, 22, 30][i]} c={i % 3 ? alpha(WHITE, 0.45) : p.acc} t={4.5} />
      ))}
    </g>
  )
}

// ---- coding languages: the project, big ----------------------------------------------------------------------------

/** Each language's project and the file it lives in (the catalog's `project`), drawn big so no two look alike. */
const HERO: Record<string, { file: string; Draw: (props: { p: Pal }) => ReactNode }> = {
  c: { file: 'line.c', Draw: Train },
  'c#': { file: 'Habits.cs', Draw: Habits },
  'c++': { file: 'deck.cpp', Draw: Cards },
  go: { file: 'shop.go', Draw: Printers },
  web: { file: 'index.html', Draw: Portfolio },
  java: { file: 'Vending.java', Draw: Vending },
  javascript: { file: 'log.js', Draw: Workout },
  python: { file: 'guess.py', Draw: Guess },
  r: { file: 'air.R', Draw: Air },
  rust: { file: 'garage.rs', Draw: Garage },
  sql: { file: 'tickets.sql', Draw: Tickets },
  swift: { file: 'Coin.swift', Draw: Coin },
  typescript: { file: 'loans.ts', Draw: Books }
}

const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
const SANS = '"Bricolage Grotesque", system-ui, sans-serif'

/** `aside`: the project drawn smaller on the left, leaving the right for a lesson's real snapshot (LessonOnProject). */
function Project({ p, track, aside = false }: { p: Pal; track: string; aside?: boolean }): ReactNode {
  const h = HERO[track] ?? HERO.python
  const chip = h.file.length * 7.4 + 34
  return (
    <g>
      <Backdrop p={p} cx={aside ? 90 : 250} cy={150} r={110} />
      <circle cx={aside ? 280 : 40} cy={160} r={46} fill={p.soft} />
      <g transform={aside ? 'translate(-30 46) scale(0.64)' : undefined}>
        <h.Draw p={p} />
      </g>
      {/* The file the project lives in. */}
      <rect x={14} y={12} width={chip} height={24} rx={12} fill={INK} />
      <circle cx={28} cy={24} r={4} fill={p.acc} />
      <text x={38} y={28.5} fill={WHITE} fontFamily={MONO} fontSize={12.5} fontWeight={700}>
        {h.file}
      </text>
    </g>
  )
}

function Train({ p }: { p: Pal }): ReactNode {
  const car = (x: number, body: string, win: string, i: number): ReactNode => (
    <g key={i}>
      <rect x={x} y={86} width={66} height={44} rx={10} fill={body} stroke={INK} strokeWidth={2.4} />
      <rect x={x + 10} y={96} width={18} height={14} rx={3} fill={win} />
      <rect x={x + 36} y={96} width={18} height={14} rx={3} fill={win} />
      <circle cx={x + 16} cy={134} r={7} fill={INK} />
      <circle cx={x + 50} cy={134} r={7} fill={INK} />
    </g>
  )
  return (
    <g>
      <rect x={0} y={141} width={320} height={5} fill={p.deep} />
      {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((i) => (
        <rect key={i} x={i * 30 + 4} y={146} width={16} height={5} rx={1} fill={p.mid} />
      ))}
      {car(40, INK, p.acc, 0)}
      {car(124, WHITE, p.acc2, 1)}
      {car(208, WHITE, p.acc, 2)}
      {/* The links: each car points at the next. */}
      {[106, 190].map((x) => (
        <g key={x}>
          <line x1={x} y1={112} x2={x + 18} y2={112} stroke={INK} strokeWidth={3} />
          <circle cx={x + 2} cy={112} r={4} fill={p.accDeep} />
        </g>
      ))}
      <path d="M40 92 v-22 h18 v16" fill="none" stroke={INK} strokeWidth={2.4} />
      <circle cx={52} cy={60} r={7} fill={WHITE} opacity={0.8} />
    </g>
  )
}

function Habits({ p }: { p: Pal }): ReactNode {
  const done = new Set([0, 1, 2, 4, 5, 6, 7, 9, 10, 11, 12, 14, 15, 16])
  return (
    <g>
      <Drop x={72} y={46} w={176} h={118} r={14} p={p} />
      <rect x={72} y={46} width={176} height={118} rx={14} fill={WHITE} />
      <path d="M72 60 a14 14 0 0 1 14 -14 h148 a14 14 0 0 1 14 14 v12 h-176 z" fill={p.deep} />
      <Bar x={86} y={59} w={60} c={WHITE} t={5} />
      {Array.from({ length: 18 }, (_, i) => {
        const x = 86 + (i % 6) * 26
        const y = 84 + Math.floor(i / 6) * 26
        const on = done.has(i)
        return (
          <g key={i}>
            <rect x={x} y={y} width={20} height={20} rx={6} fill={on ? INK : mix(WHITE, p.bg, 0.6)} />
            {on && <path d={`M${x + 5} ${y + 10.5} l4 4 l7 -8`} fill="none" stroke={WHITE} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" />}
          </g>
        )
      })}
      {/* The streak. */}
      <path d="M262 98 c10 12 14 22 4 32 c-8 8 -22 4 -22 -8 c0 -8 6 -12 8 -20 c4 6 6 8 10 -4 z" fill={p.acc2} stroke={INK} strokeWidth={2.2} strokeLinejoin="round" />
    </g>
  )
}

function Cards({ p }: { p: Pal }): ReactNode {
  const suits = [
    <path key="d" d="M0 -12 L9 0 L0 12 L-9 0 Z" fill={p.accDeep} />,
    <path key="h" d="M0 10 C-14 0 -10 -12 0 -5 C10 -12 14 0 0 10 Z" fill={brand.pastel.pinkDeep} />,
    <path key="s" d="M0 -12 C10 -2 14 8 4 8 L6 14 L-6 14 L-4 8 C-14 8 -10 -2 0 -12 Z" fill={INK} />,
    <g key="c" fill={INK}><circle cx={0} cy={-6} r={5} /><circle cx={-6} cy={3} r={5} /><circle cx={6} cy={3} r={5} /><rect x={-2} y={2} width={4} height={10} /></g>
  ]
  return (
    <g>
      {[-27, -9, 9, 27].map((a, i) => (
        <g key={a} transform={`translate(170 168) rotate(${a}) translate(-34 -122)`}>
          <rect x={0} y={0} width={68} height={96} rx={8} fill={WHITE} stroke={INK} strokeWidth={2.4} />
          <g transform="translate(34 48) scale(1.4)">{suits[i]}</g>
          <g transform="translate(13 15) scale(0.55)">{suits[i]}</g>
        </g>
      ))}
    </g>
  )
}

function Printers({ p }: { p: Pal }): ReactNode {
  return (
    <g>
      {[60, 136, 212].map((x, i) => (
        <g key={x}>
          <rect x={x + 10} y={62 - i * 8} width={46} height={i === 1 ? 44 : 30} rx={2} fill={WHITE} stroke={p.line} strokeWidth={1.6} />
          {[0, 1, 2].map((r) => (
            <Bar key={r} x={x + 18} y={72 - i * 8 + r * 7} w={[26, 18, 22][r]} c={p.line} t={3} />
          ))}
          <rect x={x} y={90} width={66} height={42} rx={10} fill={INK} />
          <rect x={x + 8} y={98} width={30} height={6} rx={3} fill={i === 1 ? p.acc2 : p.acc} />
          <circle cx={x + 54} cy={101} r={4} fill={i === 1 ? p.acc2 : WHITE} />
          <rect x={x + 12} y={124} width={42} height={18} rx={2} fill={WHITE} stroke={p.line} strokeWidth={1.6} />
        </g>
      ))}
      <rect x={0} y={150} width={320} height={30} fill={p.mid} />
    </g>
  )
}

function Portfolio({ p }: { p: Pal }): ReactNode {
  return (
    <g>
      <Drop x={50} y={44} w={220} h={126} p={p} />
      <Win x={50} y={44} w={220} h={126} body={WHITE} bar={mix(WHITE, p.bg, 0.4)} dots={[p.acc, p.acc2, p.mid]} />
      <circle cx={78} cy={78} r={12} fill={p.accDeep} />
      <Bar x={98} y={74} w={80} c={INK} t={7} />
      <Bar x={98} y={86} w={56} c={p.line} t={4} />
      {[0, 1, 2].map((i) => (
        <g key={i}>
          <rect x={64 + i * 66} y={104} width={58} height={40} rx={6} fill={[p.acc, p.acc2, p.bg][i]} />
          <Bar x={66 + i * 66} y={154} w={34} c={INK} t={4} />
        </g>
      ))}
    </g>
  )
}

function Vending({ p }: { p: Pal }): ReactNode {
  const items = [p.acc, p.acc2, WHITE, p.acc2, WHITE, p.acc, WHITE, p.acc, p.acc2]
  return (
    <g>
      <Drop x={104} y={30} w={104} h={142} r={12} p={p} />
      <rect x={104} y={30} width={104} height={142} rx={12} fill={INK} />
      <rect x={114} y={42} width={64} height={96} rx={6} fill={mix(INK, WHITE, 0.12)} />
      {items.map((c, i) => (
        <rect key={i} x={120 + (i % 3) * 19} y={50 + Math.floor(i / 3) * 28} width={14} height={20} rx={3} fill={c} />
      ))}
      <rect x={186} y={46} width={12} height={22} rx={3} fill={alpha(WHITE, 0.25)} />
      {[0, 1, 2].map((r) => (
        <circle key={r} cx={192} cy={84 + r * 12} r={3.5} fill={alpha(WHITE, 0.5)} />
      ))}
      <rect x={120} y={148} width={52} height={14} rx={4} fill={alpha(WHITE, 0.22)} />
      {/* A coin going in. */}
      <circle cx={244} cy={70} r={16} fill={p.acc2} stroke={INK} strokeWidth={2.4} />
      <circle cx={244} cy={70} r={9} fill="none" stroke={INK} strokeWidth={1.8} />
    </g>
  )
}

function Workout({ p }: { p: Pal }): ReactNode {
  return (
    <g>
      <Drop x={60} y={38} w={124} h={134} r={12} p={p} />
      <rect x={60} y={38} width={124} height={134} rx={12} fill={WHITE} />
      <rect x={98} y={30} width={48} height={16} rx={6} fill={INK} />
      {[0, 1, 2, 3].map((r) => (
        <g key={r}>
          <rect x={74} y={62 + r * 26} width={16} height={16} rx={5} fill={r < 3 ? INK : mix(WHITE, p.bg, 0.6)} />
          {r < 3 && <path d={`M78 ${70 + r * 26} l3 3 l6 -7`} fill="none" stroke={WHITE} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />}
          <Bar x={100} y={70 + r * 26} w={[52, 40, 60, 34][r]} c={r < 3 ? INK : p.line} t={5} />
        </g>
      ))}
      {/* The dumbbell. */}
      <g transform="rotate(-18 240 110)">
        <rect x={204} y={104} width={72} height={10} rx={5} fill={INK} />
        <rect x={196} y={86} width={18} height={46} rx={6} fill={p.acc} stroke={INK} strokeWidth={2.4} />
        <rect x={266} y={86} width={18} height={46} rx={6} fill={p.acc} stroke={INK} strokeWidth={2.4} />
      </g>
    </g>
  )
}

function Guess({ p }: { p: Pal }): ReactNode {
  const tile = (x: number, y: number, label: string, fill: string, ink: string, key: string): ReactNode => (
    <g key={key}>
      <rect x={x} y={y} width={56} height={64} rx={12} fill={fill} stroke={INK} strokeWidth={2.4} />
      <text x={x + 28} y={y + 44} textAnchor="middle" fill={ink} fontFamily={SANS} fontSize={34} fontWeight={800}>
        {label}
      </text>
    </g>
  )
  return (
    <g>
      {tile(58, 74, '17', WHITE, INK, 'a')}
      {tile(132, 60, '?', INK, WHITE, 'b')}
      {tile(206, 74, '82', WHITE, INK, 'c')}
      {/* Higher, lower. */}
      <path d="M86 160 l8 -10 l8 10" fill="none" stroke={p.accDeep} strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M226 150 l8 10 l8 -10" fill="none" stroke={p.accDeep} strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={160} cy={152} r={6} fill={p.acc2} stroke={INK} strokeWidth={2} />
    </g>
  )
}

function Air({ p }: { p: Pal }): ReactNode {
  const pts2: Pt[] = [[60, 120], [90, 104], [120, 112], [150, 84], [180, 92], [210, 70], [240, 80], [270, 62]]
  return (
    <g>
      <Drop x={44} y={44} w={240} h={120} r={12} p={p} />
      <rect x={44} y={44} width={240} height={120} rx={12} fill={WHITE} />
      <rect x={56} y={56} width={216} height={30} fill={mix(p.acc2, WHITE, 0.4)} />
      <rect x={56} y={86} width={216} height={30} fill={mix(p.acc, WHITE, 0.4)} />
      <rect x={56} y={116} width={216} height={36} fill={mix(p.bg, WHITE, 0.3)} />
      <polyline points={pts(...pts2)} fill="none" stroke={INK} strokeWidth={3} strokeLinejoin="round" strokeLinecap="round" />
      {pts2.map(([x, y], i) => (i % 2 ? <circle key={i} cx={x} cy={y} r={4.5} fill={WHITE} stroke={INK} strokeWidth={2.2} /> : null))}
      {/* A cloud. */}
      <path d="M232 40 a12 12 0 0 1 22 -4 a10 10 0 0 1 16 10 a8 8 0 0 1 -2 16 h-36 a10 10 0 0 1 0 -22 z" fill={WHITE} stroke={INK} strokeWidth={2.2} />
    </g>
  )
}

function Garage({ p }: { p: Pal }): ReactNode {
  const car = (x: number, y: number, c: string, k: string): ReactNode => (
    <g key={k}>
      <path d={`M${x} ${y + 16} v-8 l8 -9 h20 l9 9 h5 v8 z`} fill={c} stroke={INK} strokeWidth={2} strokeLinejoin="round" />
      <circle cx={x + 10} cy={y + 17} r={4} fill={INK} />
      <circle cx={x + 32} cy={y + 17} r={4} fill={INK} />
    </g>
  )
  return (
    <g>
      <rect x={60} y={44} width={200} height={126} rx={6} fill={p.deep} />
      {[0, 1, 2].map((f) => (
        <g key={f}>
          <rect x={68} y={52 + f * 40} width={184} height={32} rx={3} fill={mix(p.deep, INK, 0.35)} />
          {[0, 1, 2, 3].map((s2) => (f + s2) % 3 !== 2 && car(74 + s2 * 44, 60 + f * 40, [p.acc, WHITE, p.acc2][(f + s2) % 3], `${f}-${s2}`))}
        </g>
      ))}
      <rect x={232} y={18} width={36} height={36} rx={8} fill={WHITE} stroke={INK} strokeWidth={2.4} />
      <text x={250} y={45} textAnchor="middle" fill={INK} fontFamily={SANS} fontSize={26} fontWeight={800}>
        P
      </text>
    </g>
  )
}

function Tickets({ p }: { p: Pal }): ReactNode {
  const ticket = (x: number, y: number, rot: number, c: string, k: string): ReactNode => (
    <g key={k} transform={`rotate(${rot} ${x + 70} ${y + 34})`}>
      <path d={`M${x} ${y} h140 v22 a8 8 0 0 0 0 24 v22 h-140 v-22 a8 8 0 0 0 0 -24 z`} fill={c} stroke={INK} strokeWidth={2.4} />
      <line x1={x + 104} y1={y + 6} x2={x + 104} y2={y + 62} stroke={INK} strokeWidth={1.6} strokeDasharray="4 4" />
      <text x={x + 14} y={y + 30} fill={INK} fontFamily={SANS} fontSize={15} fontWeight={800}>
        ADMIT ONE
      </text>
      <Bar x={x + 14} y={y + 46} w={60} c={INK} t={4} />
      <text x={x + 122} y={y + 42} textAnchor="middle" fill={INK} fontFamily={SANS} fontSize={16} fontWeight={800}>
        7
      </text>
    </g>
  )
  return (
    <g>
      {ticket(70, 46, -8, p.acc, 'a')}
      {ticket(96, 86, 6, WHITE, 'b')}
    </g>
  )
}

function Coin({ p }: { p: Pal }): ReactNode {
  return (
    <g>
      <rect x={114} y={40} width={92} height={140} rx={18} fill={INK} />
      <rect x={120} y={46} width={80} height={130} rx={13} fill={WHITE} />
      <path d="M150 140 C 130 110, 150 70, 190 70" fill="none" stroke={p.line} strokeWidth={2} strokeDasharray="4 6" />
      <ellipse cx={194} cy={66} rx={26} ry={26} fill={p.acc2} stroke={INK} strokeWidth={2.6} />
      <ellipse cx={194} cy={66} rx={16} ry={16} fill="none" stroke={INK} strokeWidth={1.8} />
      <text x={194} y={73} textAnchor="middle" fill={INK} fontFamily={SANS} fontSize={18} fontWeight={800}>
        H
      </text>
      <rect x={136} y={150} width={48} height={14} rx={7} fill={INK} />
    </g>
  )
}

function Books({ p }: { p: Pal }): ReactNode {
  const book = (y: number, w: number, c: string, k: string): ReactNode => (
    <g key={k}>
      <rect x={160 - w / 2} y={y} width={w} height={22} rx={4} fill={c} stroke={INK} strokeWidth={2.2} />
      <rect x={160 - w / 2 + 10} y={y + 8} width={w * 0.3} height={6} rx={3} fill={alpha(INK, 0.25)} />
    </g>
  )
  return (
    <g>
      {book(140, 150, p.accDeep, 'a')}
      {book(116, 136, WHITE, 'b')}
      {book(92, 144, p.acc2, 'c')}
      {book(68, 124, p.acc, 'd')}
      {/* The due date. */}
      <g transform="rotate(10 252 70)">
        <rect x={226} y={44} width={54} height={52} rx={8} fill={WHITE} stroke={INK} strokeWidth={2.4} />
        <rect x={226} y={44} width={54} height={14} rx={6} fill={INK} />
        <text x={253} y={86} textAnchor="middle" fill={INK} fontFamily={SANS} fontSize={22} fontWeight={800}>
          14
        </text>
      </g>
    </g>
  )
}

function Scene({ art, p, seed }: { art: Art; p: Pal; seed?: string }): ReactNode {
  switch (art) {
    case 'code':
      return <Code p={p} m={MOTIF[planById(seed)?.track ?? ''] ?? 'run'} />
    case 'mug':
      return <Mug p={p} />
    case 'lamp':
      return <Lamp p={p} />
    case 'plate':
      return <Plate p={p} />
    case 'web':
      return <Web p={p} />
    case 'table':
      return <Table p={p} />
    case 'plot':
      return <Plot p={p} />
    case 'network':
      return <Network p={p} />
    case 'terminal':
      return <Terminal p={p} />
    case 'game':
      return <Game p={p} />
    case 'level':
      return <Level p={p} />
    case 'database':
      return <Database p={p} />
    case 'git':
      return <Git p={p} />
    case 'design':
      return <Design p={p} />
    case 'phone':
      return <Phone p={p} />
    case 'circuit':
      return <Circuit p={p} />
    case 'containers':
      return <Containers p={p} />
    case 'project':
      return <Project p={p} track={planById(seed)?.track ?? 'python'} />
  }
}

// ---- real screenshots --------------------------------------------------------------------------------------------

/**
 * Real screenshots of the real apps (the founder, Dec 6: "take actual photos or screenshots from the actual
 * software"), one per plan: plans/shots/<plan-id>.webp, captured from the app itself with that plan's project in it.
 * A plan without one keeps its drawing. Vite resolves the glob; outside Vite (the tests) there are none.
 */
const SHOTS: Record<string, string> = (() => {
  try {
    const found = import.meta.glob<string>('./shots/*.webp', { eager: true, query: '?url', import: 'default' })
    return Object.fromEntries(Object.entries(found).map(([path, url]) => [path.replace(/^.*\/(.+)\.webp$/, '$1'), url]))
  } catch {
    return {}
  }
})()

/**
 * Real snapshots of single lessons (the founder, Dec 6: a lesson's picture should be that lesson, not its plan's):
 * plans/lessons/<plan-id>--<n>.webp, n counted from 1, each showing the app in the state the lesson passes on.
 */
const LESSON_SHOTS: Record<string, string> = (() => {
  try {
    const found = import.meta.glob<string>('./lessons/*.webp', { eager: true, query: '?url', import: 'default' })
    return Object.fromEntries(Object.entries(found).map(([path, url]) => [path.replace(/^.*\/(.+)\.webp$/, '$1'), url]))
  } catch {
    return {}
  }
})()

/** A catalog lesson's key for its snapshot: "<plan-id>--<n>" (index counted from 0 here, from 1 in the name). */
export const lessonKey = (planId: string, index: number): string => `${planId}--${index + 1}`

/** The key of the catalog lesson with this title, in `planId`'s plan if given, else in any plan. */
export function lessonKeyFor(title: string | undefined, planId?: string): string | undefined {
  if (!title) return undefined
  for (const p of planId ? [planById(planId)] : PLANS) {
    const i = p ? p.lessons.findIndex((l) => l.title === title) : -1
    if (p && i >= 0) return lessonKey(p.id, i)
  }
  return undefined
}

/** For a picture with no plan of its own (a saved lesson, a cover): the screenshot of the plan its kind stands for. */
// Only kinds that mean one app: a spreadsheet picture could be Excel, Sheets or pandas, so 'table' borrows nothing.
const ART_SHOT: Partial<Record<Art, string>> = { mug: 'blender-materials', lamp: 'intro-blender', plate: 'intro-cad', plot: 'plotting', network: 'neural-networks', game: 'intro-godot' }

/** The screenshot for this picture, if there is one. A catalog plan only ever shows its own (never another app's). */
export function shotFor(seed: string | undefined, art: Art): string | undefined {
  if (seed && SHOTS[seed]) return SHOTS[seed]
  if (seed && planById(seed)) return undefined
  const stand = ART_SHOT[art]
  return stand ? SHOTS[stand] : undefined
}

/** The coding-language plan a lesson key belongs to ("intro-python--4"), if it is one with a drawn project. */
function codingPlanOf(lesson: string): CatalogPlan | undefined {
  const plan = planById(lesson.replace(/--\d+$/, ''))
  return plan && plan.group === 'language' && HERO[plan.track] ? plan : undefined
}

/** The plan's project on the left and the lesson's real snapshot on the right, framed (rounded, a soft drop, a white rim). */
function LessonOnProject({ shot, plan }: { shot: string; plan: CatalogPlan }): ReactNode {
  const p = pal(hueOf(plan.id, 'project'))
  return (
    <>
      <svg viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 h-full w-full">
        <Project p={p} track={plan.track} aside />
      </svg>
      <span className="mg-thumb-svg absolute block overflow-hidden" style={{ right: '4%', bottom: '8%', width: '60%', aspectRatio: '16 / 9', borderRadius: 8, boxShadow: `0 0 0 2px ${WHITE}, 3px 6px 0 ${alpha(INK, 0.16)}` }}>
        <img src={shot} alt="" loading="lazy" decoding="async" draggable={false} className="block h-full w-full" style={{ objectFit: 'cover', objectPosition: '30% 50%' }} />
      </span>
    </>
  )
}

/**
 * The picture. `w` sets the width; height follows a 16:9 card (or `h`). `seed` (a plan's id) picks its pastel, so
 * neighbouring plans differ; without one, the kind's own pastel.
 */
export function Thumb({ art, w, h, radius, seed, lesson }: { art: Art; w: number | string; h?: number; radius?: number; seed?: string; lesson?: string | null }): ReactNode {
  const p = pal(hueOf(seed, art))
  // A lesson's picture is that lesson's own snapshot, or its drawing: never its plan's or another lesson's screenshot.
  const shot = lesson !== undefined ? (lesson ? LESSON_SHOTS[lesson] : undefined) : shotFor(seed, art)
  // A coding lesson (founder, Dec 6: "combine B and C"): its plan's colored project, with the lesson's real snapshot
  // floating over it as a framed card, so it's both the real thing and in color.
  const coding = shot && lesson ? codingPlanOf(lesson) : undefined
  return (
    <span aria-hidden data-thumb={art} data-shot={shot ? '' : undefined} className="relative block shrink-0 overflow-hidden" style={{ width: w, height: h, aspectRatio: h ? undefined : '16 / 9', borderRadius: radius ?? radius2.control, background: coding ? pal(hueOf(coding.id, 'project')).bg : p.bg }}>
      {coding && shot ? (
        <LessonOnProject shot={shot} plan={coding} />
      ) : shot ? (
        <img src={shot} alt="" loading="lazy" decoding="async" draggable={false} className="mg-thumb-svg absolute inset-0 h-full w-full" style={{ objectFit: 'cover' }} />
      ) : (
        <svg viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice" className="mg-thumb-svg absolute inset-0 h-full w-full">
          <Scene art={art} p={p} seed={seed} />
        </svg>
      )}
    </span>
  )
}
