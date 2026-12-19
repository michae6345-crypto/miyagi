/**
 * Feature: starter (MIC-196, brief app/agents/starter.md). The ready-made first lesson right after setup: a practice
 * page of the setup window (Starter.tsx) that onboarding's You're ready hands over to, once. No island mode, no
 * overlay layer and no window of its own: it lives inside the setup page it follows.
 */
import { defineFeature } from '../../core/registry'

export default defineFeature({ id: 'starter' })
