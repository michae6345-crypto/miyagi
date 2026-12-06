/**
 * Feature: social (friends, friend chat, weekly leaderboards). Plan: docs/SOCIAL.md · brief: app/agents/social.md
 *
 * Two pages of the home window (features/shell: Friends and Leaderboards, after Progress in the sidebar, ⌘7 / ⌘8). No
 * island mode and no window of its own yet: a new message as a pill notice comes after launch (docs/SOCIAL.md 1).
 * Data: main's `social:*` handles (a Core request) → miyagi-cloud /v1/social (cloud/social.py); the browser stage
 * answers from web.ts.
 * Stage: ?scenario=social&window=library&size=1440x900&clean&auth=signedin&page=friends  (·  &page=leaderboards,
 * &social=joined|teen|empty|signedout|off)
 *
 * Off for launch (common/flags.ts SOCIAL_ENABLED = false): not registered, and features/shell leaves both pages out of
 * the sidebar, the ⌘ shortcuts and every way to open a page. Flip the flag to bring it all back.
 */
import { SOCIAL_ENABLED } from '../../../../common/flags'
import { defineFeature } from '../../core/registry'
import './store'

export default defineFeature({ id: 'social', enabled: SOCIAL_ENABLED })
