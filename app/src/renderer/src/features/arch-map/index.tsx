/**
 * Feature: arch-map, the architecture map (Nov 29). On a step whose live network has parts (step.started
 * diagramParts), bon circles one part of the drawing at a time and draws a branch from it to the lines in VS Code that
 * make it, with a short note. Brief: app/agents/architecture-map.md; design: app/agents/architecture-map-design.md.
 *
 * One overlay layer at z 44 (ArchLayer: the board, the strokes, the note), over the drawer and its flyout (40) and
 * under annotate (48), the island (50) and bon's body (55). Side effects: ./wire (the engine and the diagram store)
 * and ./keys (Escape while the board is open). Never imported by a store module (the drawer -> diagrams -> cards load
 * order is already resolved by the time this feature loads).
 */
import { defineFeature } from '../../core/registry'
import { ArchLayer } from './ArchLayer'
import './wire'
import './keys'

export default defineFeature({
  id: 'arch-map',
  overlayLayers: [{ id: 'arch-map', z: 44, Component: ArchLayer }]
})
