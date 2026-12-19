/**
 * Feature: prebuild (MIC-197). Start here's lesson is built while the learner finishes setup (model.ts, store.ts);
 * Home reads usePrebuilt. No surface of its own: one passive overlay host for the sender.
 */
import { useEffect, type ReactNode } from 'react'
import { defineFeature } from '../../core/registry'
import { attachPrebuild } from './store'

function PrebuildHost(): ReactNode {
  useEffect(() => attachPrebuild(), [])
  return null
}

export default defineFeature({ id: 'prebuild', overlayLayers: [{ id: 'prebuild-host', z: 0, Component: PrebuildHost }] })
