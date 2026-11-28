'use strict'

// Engine-level own-ship position guard. Approach and test cases adapted from
// community PR OpenFairWind/signalk-storm-intelligence#4 (fixes #3) by fakehec.

const test = require('node:test')
const assert = require('node:assert/strict')
const { StormEngine, vesselPoint } = require('../lib/storm-engine')

const square = (lon, lat, d = 0.05) => ({ type: 'Polygon', coordinates: [[[lon, lat], [lon + d, lat], [lon + d, lat + d], [lon, lat + d], [lon, lat]]] })
const snapshot = geometry => ({ epochMs: Date.parse('2026-11-28T12:00:00Z'), features: [{ id: 'c1', geometry, properties: { severity: 5 } }] })
const evaluate = (vessel, geometry) => new StormEngine().evaluate(snapshot(geometry), vessel)[0]

test('vesselPoint unwraps Signal K nodes and rejects non-finite or out-of-range positions', () => {
  assert.deepEqual(vesselPoint({ position: { latitude: 40, longitude: 14 } }), [14, 40])
  assert.deepEqual(vesselPoint({ position: { value: { latitude: 40, longitude: 14 }, timestamp: 'x' } }), [14, 40])
  for (const position of [null, undefined, {}, { latitude: null, longitude: null }, { latitude: '', longitude: 14 }, { latitude: 'a', longitude: 14 }, { latitude: 95, longitude: 14 }, { value: null }]) {
    assert.equal(vesselPoint({ position }), null, JSON.stringify(position))
  }
})

test('a distant cell stays normal whether the position is bare or node-wrapped', () => {
  const far = square(20, 45)
  const bare = evaluate({ position: { latitude: 40, longitude: 14 } }, far)
  const wrapped = evaluate({ position: { value: { latitude: 40, longitude: 14 } }, sog: { value: 0 }, cog: { value: 0 } }, far)
  assert.equal(bare.state, 'normal')
  assert.equal(wrapped.state, 'normal')
  assert.ok(Number.isFinite(bare.distanceMeters) && bare.distanceMeters > 100000)
  assert.equal(wrapped.distanceMeters, bare.distanceMeters)
})

test('a malformed position degrades to normal without a fabricated zero distance or intersection', () => {
  const cell = evaluate({ position: { latitude: null, longitude: null } }, square(14, 40))
  assert.equal(cell.state, 'normal')
  assert.equal(cell.distanceMeters, null)
  assert.equal(cell.threat.intersects, false)
})

test('a genuinely close severe cell still alarms from a node-wrapped position', () => {
  const cell = evaluate({ position: { value: { latitude: 40.02, longitude: 14.02 } } }, square(14, 40))
  assert.equal(cell.state, 'alarm')
  assert.equal(cell.threat.intersects, true)
})
