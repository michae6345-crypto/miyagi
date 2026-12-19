/**
 * Feature: onboarding. MIC-199: once Screen Recording is on, the setup step shows a small picture of what miyagi
 * sees, so the grant reads as real. main answers onboarding:preview (main/features/onboarding.ts) with a data URL, or
 * undefined when it can't take one without making macOS ask again; then nothing shows. An older main without the
 * handler rejects: nothing shows either.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { bridge } from '../../bridge'
import { color, fill, radius2 } from '../../core/theme'
import { PREVIEW_CAPTION, previewSrc } from './screenPreviewSrc'
import { Rise } from './v4'

export function ScreenPreview(): ReactNode {
  const [src, setSrc] = useState<string | undefined>(undefined)
  useEffect(() => {
    let live = true
    bridge
      .invoke<unknown>('onboarding:preview')
      .then((a) => live && setSrc(previewSrc(a)))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [])
  if (!src) return null
  return (
    <Rise style={{ marginTop: 16 }} data={{ 'data-onb-preview': 'screen' }}>
      <figure className="m-0 flex flex-col gap-[6px]">
        <img src={src} alt="A small picture of your screen" style={{ width: 240, borderRadius: radius2.card, border: `1px solid ${fill.hairline}` }} />
        <figcaption style={{ fontSize: 13, lineHeight: '19px', color: color.label }}>{PREVIEW_CAPTION}</figcaption>
      </figure>
    </Rise>
  )
}
