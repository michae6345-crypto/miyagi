/**
 * integrations (docs/INTEGRATIONS.md, Dec 6): how deep miyagi reads each app, said honestly. A plan in an app miyagi
 * only sees on screen never claims to read its model; the picker's "Soon" says what that means; Excel is supported now
 * that the engine reads the saved workbook's cells.
 */
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { APP_BUNDLES } from '../src/main/features/apps'
import { appForTool, APPS, catalogApps, integrationFor, SOON_NOTE } from '../src/renderer/src/features/apps/model'
import { AppIcon } from '../src/renderer/src/features/apps/ui'
import { checkedBy, PLANS } from '../src/renderer/src/features/plans/catalog'

;(globalThis as { React?: unknown }).React = React
const words = (s: string): number => s.split(/\s+/).filter(Boolean).length

describe('integration depth per tool', () => {
  test('every supported app reads real state or saved files, never the screen alone', () => {
    for (const a of APPS) for (const t of a.tools) assert.notEqual(integrationFor(t).depth, 'screen', t)
  })
  test('an unlisted tool is screen only and says so, by name, in 12 words or fewer', () => {
    const i = integrationFor('maya', 'Maya')
    assert.equal(i.depth, 'screen')
    assert.match(i.how, /screen only/)
    assert.match(i.how, /Maya/)
    assert.ok(words(i.how) <= 12, i.how)
  })
  test('every line is short (cards and plan facts: 12 words at most)', () => {
    for (const p of PLANS) assert.ok(words(checkedBy(p)) <= 12, `${p.id}: ${checkedBy(p)}`)
  })
})

describe('plans say how they are checked, honestly', () => {
  test('a plan in a "soon" app never claims to read its model or files', () => {
    // Dec 6: every catalog tool is supported now, so a made-up plan in an unsupported app stands in
    const all = [...PLANS, { ...PLANS[0], id: 'x-maya', tool: { id: 'maya', label: 'Maya' } }]
    const soon = new Set(catalogApps(all).filter((a) => a.soon).map((a) => a.id))
    const plans = all.filter((p) => soon.has(p.tool.id))
    assert.ok(plans.length > 0)
    for (const p of plans) {
      assert.match(checkedBy(p), /screen only/, p.id)
      assert.doesNotMatch(checkedBy(p), /Reading/, p.id)
    }
  })
  test('Blender and Excel plans name what is really read', () => {
    const by = (tool: string) => PLANS.find((p) => p.tool.id === tool)!
    assert.match(checkedBy(by('blender')), /add-on/)
    assert.equal(checkedBy(by('excel')), 'Reading the cells and formulas you save')
  })
  test('nothing in the copy names the demo lesson', () => {
    for (const p of PLANS) assert.doesNotMatch(checkedBy(p), /PINN|loss|β/)
  })
})

describe('Excel is a supported app', () => {
  test('listed, scanned in /Applications, with its own glyph', () => {
    assert.equal(appForTool('excel')?.id, 'excel')
    assert.deepEqual(APP_BUNDLES.excel, ['Microsoft Excel.app'])
    assert.match(renderToStaticMarkup(React.createElement(AppIcon, { id: 'excel' })), /<svg/)
  })
  test('Google Sheets is supported now: a web app the learner connects (its link) in Settings', () => {
    const sheets = catalogApps(PLANS).find((a) => a.id === 'sheets')
    assert.equal(sheets?.soon, false)
    assert.equal(appForTool('sheets')?.web, true)
  })
  test('the Soon note is calm and short', () => {
    assert.ok(words(SOON_NOTE) <= 12)
    assert.doesNotMatch(SOON_NOTE, /!/)
  })
})

describe('quick integrations (Dec 6): Terminal, Jupyter in the browser, Godot, Docker', () => {
  test('Godot and Docker are supported apps with their own glyph, scanned in /Applications', () => {
    assert.equal(appForTool('godot')?.id, 'godot')
    assert.equal(appForTool('docker')?.id, 'docker')
    assert.deepEqual(APP_BUNDLES.docker, ['Docker.app'])
    assert.ok(APP_BUNDLES.godot.includes('Godot.app'))
    for (const id of ['godot', 'docker']) assert.match(renderToStaticMarkup(React.createElement(AppIcon, { id })), /<svg/)
  })
  test('their plans say what is read, in 12 words or fewer', () => {
    const by = (tool: string) => PLANS.find((p) => p.tool.id === tool)!
    assert.equal(checkedBy(by('godot')), 'Reading the scenes and scripts you save')
    assert.equal(checkedBy(by('docker')), 'Reading your containers, images and compose services')
    assert.equal(integrationFor('godot').depth, 'files')
    assert.equal(integrationFor('docker').depth, 'state')
  })
  test('Terminal says Terminal.app needs the learner to allow it', () => {
    assert.match(integrationFor('terminal').how, /Terminal if allowed/)
    assert.ok(words(integrationFor('terminal').how) <= 12)
    assert.match(integrationFor('jupyter').how, /browser/)
  })
  test('second pass: Unity, Xcode, RStudio and Arduino say what is read; Figma, Google Sheets and Onshape are supported (they need the learner to connect them)', () => {
    for (const t of ['unity', 'xcode', 'rstudio', 'arduino']) {
      assert.notEqual(integrationFor(t).depth, 'screen', t)
      assert.ok(words(integrationFor(t).how) <= 12, t)
    }
    for (const t of ['figma', 'sheets', 'onshape']) assert.equal(appForTool(t)?.id, t)
  })
})

describe('Unreal Engine (Dec 7, MIC-144)', () => {
  const plan = PLANS.find((p) => p.id === 'intro-unreal')
  test('a supported app with a Get link, found through the Epic Games Launcher', () => {
    assert.equal(appForTool('unreal')?.id, 'unreal')
    assert.equal(appForTool('unreal')?.getUrl, 'https://www.unrealengine.com/download')
    assert.ok(APP_BUNDLES.unreal.includes('Epic Games Launcher.app'))
    assert.match(renderToStaticMarkup(React.createElement(AppIcon, { id: 'unreal' })), /<svg/)
  })
  test('its plan says exactly what is read: the level, through the miyagi script', () => {
    assert.ok(plan)
    assert.equal(integrationFor('unreal').depth, 'state')
    assert.equal(checkedBy(plan!), 'Reading your level through the miyagi script in Unreal')
  })
  test('8 to 10 beginner lessons, each with one verifiable sentence, ending in a project', () => {
    assert.ok(plan!.lessons.length >= 8 && plan!.lessons.length <= 10)
    assert.equal(plan!.level, 'start')
    for (const l of plan!.lessons) assert.ok(l.passes.length > 20 && words(l.passes) <= 20, l.title)
    // the engine builds each lesson from its goal and picks Unreal's check guide from it
    for (const l of plan!.lessons) assert.match(l.goal, /\bUnreal\b/, l.title)
    assert.ok(plan!.project.checks.length >= 3)
  })
})
