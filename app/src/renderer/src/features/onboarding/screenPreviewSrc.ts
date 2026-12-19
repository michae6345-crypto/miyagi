/** Feature: onboarding. ScreenPreview.tsx's pure parts (MIC-199). Tested in node (test/permissionOneWindow.test.ts). */

/** Only a PNG data URL is drawn (never a remote address). */
export function previewSrc(answer: unknown): string | undefined {
  return typeof answer === 'string' && answer.startsWith('data:image/png;base64,') && answer.length > 30 ? answer : undefined
}

export const PREVIEW_CAPTION = 'What miyagi sees right now.'
