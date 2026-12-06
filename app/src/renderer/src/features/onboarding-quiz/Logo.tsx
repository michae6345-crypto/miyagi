/**
 * Feature: onboarding-quiz. An app's real logo on its quiz tile (the founder, Dec 6: "use the actual logos").
 *
 * Every file in ./logos/<id>.svg (or .png) is picked up by itself (import.meta.glob), keyed by the app's id in answers.ts
 * QUIZ_APPS: to add an integration, add its entry there and drop its logo here. No logo yet: the tile shows a neutral
 * glyph instead, so a missing file never breaks the screen.
 *
 * The logos are the makers' own marks, unaltered (no recolor, no crop), drawn as <img> so nothing in a file runs.
 * Sources and trademark notes: logos/SOURCES.md.
 */
import type { ReactNode } from 'react'

const FILES = import.meta.glob<string>('./logos/*.{svg,png}', { eager: true, query: '?url', import: 'default' })

/** logos/<id>.svg, else logos/<id>.png (a maker that only publishes a raster icon, e.g. Onshape). */
export const logoUrl = (id: string): string | undefined => FILES[`./logos/${id}.svg`] ?? FILES[`./logos/${id}.png`]

/** The logo at `size` px, or `fallback` when the app has no logo file. */
export function AppLogo({ id, size, fallback }: { id: string; size: number; fallback?: ReactNode }): ReactNode {
  const url = logoUrl(id)
  if (!url) return fallback ?? null
  return <img src={url} alt="" aria-hidden width={size} height={size} draggable={false} style={{ width: size, height: size, objectFit: 'contain', display: 'block' }} />
}
