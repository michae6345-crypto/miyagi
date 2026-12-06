/**
 * Feature: shell / flow. The order of the first run's screens after the intro, pure (no bridge, no window), so
 * test/consent.test.ts checks it with node --test: the login while it is needed, then consent while it is needed
 * (R05, R06), then the quick questions once (onboarding-quiz), then guided setup. Consent always comes before setup, so no macOS prompt can come first.
 */
export type AfterPhase = 'login' | 'consent' | 'quiz' | 'setup'

/**
 * The phase after `at` ('intro': the intro just ended; 'login': the login just ended or isn't needed; 'consent': the
 * learner agreed). `quiz`: the few questions (features/onboarding-quiz) are still to be asked on this Mac. They come
 * after consent and before setup, so their answers can trim setup (no VS Code step for a Blender-only learner).
 */
export function phaseAfter(at: 'intro' | 'login' | 'consent', s: { login: boolean; consent: boolean; quiz?: boolean }): AfterPhase {
  if (at === 'intro' && s.login) return 'login'
  if (at !== 'consent' && s.consent) return 'consent'
  return s.quiz ? 'quiz' : 'setup'
}
