/** True inside the iPad shell (ipad/src/host.ts sets `device: 'ipad'` on window.tut), or the browser stage with ?ipad. */
export function isIpad(): boolean {
  if (typeof window === 'undefined') return false
  const tut = window.tut as { device?: string } | undefined
  if (tut?.device === 'ipad') return true
  return typeof location !== 'undefined' && new URLSearchParams(location.search).has('ipad')
}
