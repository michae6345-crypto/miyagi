/**
 * Feature: bon-walk (answers lane, Dec 6). bon explains code line by line: it circles each line in turn and says what
 * it does in its bubble, with its tour footer (Next, Done). No surface of its own: the loops and the bubble are bon's
 * (features/buddy) and the annotate layer's. All of it lives in store.ts.
 */
import { defineFeature } from '../../core/registry'
import './store'

export default defineFeature({ id: 'bon-walk' })
