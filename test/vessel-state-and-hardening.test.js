'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const os = require('node:os')
const AdmZip = require('adm-zip')
const makePlugin = require('../index')
const { selfValue, selfVesselState, normalizePosition } = require('../lib/signalk-values')
const { parseHrdZip } = require('../lib/hrd-parser')

const wrapped = (value, timestamp = '2026-11-27T10:00:00.000Z') => ({ value, $source: 'test.gps', timestamp })

test('own-ship state unwraps Signal K full-model leaves', () => {
  const leaves = {
    'navigation.position': wrapped({ latitude: 40.8, longitude: 14.2 }),
    'navigation.speedOverGround': wrapped(5),
    'navigation.courseOverGroundTrue': wrapped(Math.PI / 2)
  }
  const state = selfVesselState({ getSelfPath: p => leaves[p] })
  assert.deepEqual(state.position, { latitude: 40.8, longitude: 14.2 })
  assert.equal(state.sog, 5)
  assert.equal(state.cog, Math.PI / 2)
  assert.equal(state.timestamps.position, '2026-11-27T10:00:00.000Z')
})

test('own-ship state accepts bare values and rejects malformed positions', () => {
  const bare = selfVesselState({ getSelfPath: p => p === 'navigation.position' ? { latitude: 1, longitude: 2 } : p === 'navigation.speedOverGround' ? '3.5' : null })
  assert.deepEqual(bare.position, { latitude: 1, longitude: 2 })
  assert.equal(bare.sog, 3.5)
  assert.equal(bare.cog, null)
  assert.equal(normalizePosition({ latitude: 91, longitude: 0 }), null)
  assert.equal(normalizePosition({ latitude: 'x', longitude: 0 }), null)
  assert.equal(normalizePosition(wrapped({ latitude: 1, longitude: 2 })), null, 'a still-wrapped leaf is not a position')
  assert.equal(selfVesselState({}).position, null)
  assert.deepEqual(selfValue({ getSelfPath: () => undefined }, 'x'), { value: null, timestamp: null })
})

test('hazard impact times are anchored to the inference evaluation, not to resource reads', async () => {
  const providerId = 'radar-dpc', target = `${providerId}:HRD`, epochMs = Date.parse('2026-11-27T09:55:00Z')
  // The storm polygon covers the vessel, so the kinematic detector reports an intersection at t=0.
  const geometry = { type: 'Polygon', coordinates: [[[14.1, 40.7], [14.3, 40.7], [14.3, 40.9], [14.1, 40.9], [14.1, 40.7]]] }
  const adapter = { id: providerId, name: 'Vessel-state test', products: { VMI: { title: 'Display', kind: 'raster' }, SRI: { title: 'Display', kind: 'raster' }, HRD: { title: 'Cells', kind: 'vector', raw: true, cells: true } }, recommended: { enabled: false }, create() { return { id: providerId, name: 'Vessel-state test', products: () => adapter.products, latest: async () => ({ epochMs, time: new Date(epochMs).toISOString() }), tile: async () => Buffer.alloc(0), downloadRaw: async () => ({ buffer: Buffer.from('raw'), key: 'frame.bin' }), rawExtension: () => '.bin', cellsFromRaw: async () => [{ id: 'cell-1', geometry, properties: { severity: 4 } }] } } }
  const { ADAPTERS } = makePlugin._test
  const originalAdapter = ADAPTERS.get(providerId)
  ADAPTERS.set(providerId, adapter)
  let position = wrapped({ latitude: 40.8, longitude: 14.2 })
  const providers = []
  const app = { registerResourceProvider: p => providers.push(p), getDataDirPath: () => path.join(os.tmpdir(), `storm-vessel-state-${process.pid}`), setPluginStatus() {}, debug() {}, error() {}, handleMessage() {}, getSelfPath: p => p === 'navigation.position' ? position : p === 'navigation.speedOverGround' ? wrapped(0) : p === 'navigation.courseOverGroundTrue' ? wrapped(0) : null }
  const plugin = makePlugin(app)
  try {
    plugin.start({ backgroundEnabled: false, enabledProviders: [providerId], displayLayers: [], acquisitionTargets: [target], stormSource: target, inferenceAlgorithms: ['kinematic-polygon'], lightningEnabled: false, onboardEnvironmentEnabled: false, weatherApiObservationsEnabled: false, prefetchEnabled: false })
    const cycle = await plugin._test.acquireCycle()
    assert.equal(cycle.ok, true)
    // The vessel moves after the evaluation; published hazards must keep the evaluated state.
    position = wrapped({ latitude: 0, longitude: 0 })
    await new Promise(resolve => setTimeout(resolve, 5))
    const resources = await providers.find(p => p.type === 'stormIntelligence').methods.listResources()
    const hazards = resources.hazards
    assert.deepEqual(hazards.vessel.position, { latitude: 40.8, longitude: 14.2 })
    const impact = hazards.features[0].properties.impact
    assert.ok(impact, 'intersecting cell must expose an impact')
    assert.equal(impact.seconds, 0)
    assert.equal(impact.at, hazards.generatedAt)
    assert.ok(Date.parse(hazards.generatedAt) >= epochMs)
  } finally {
    plugin.stop()
    ADAPTERS.set(providerId, originalAdapter)
  }
})

function zipOf(entries) {
  const zip = new AdmZip()
  for (const [name, data] of entries) zip.addFile(name, Buffer.from(data))
  return zip.toBuffer()
}

test('HRD ZIP parser rejects oversized, ambiguous and incomplete archives', async () => {
  const limits = { maxEntries: 4, maxEntryBytes: 16, maxTotalBytes: 24 }
  await assert.rejects(parseHrdZip(zipOf([['a.shp', 'x'.repeat(17)], ['a.dbf', 'y']]), limits), /excessive declared size/)
  await assert.rejects(parseHrdZip(zipOf([['a.shp', 'x'.repeat(16)], ['a.dbf', 'y'.repeat(16)]]), limits), /excessive declared size/)
  await assert.rejects(parseHrdZip(zipOf([['a.shp', 'x'], ['b.shp', 'x'], ['a.dbf', 'y']]), limits), /ambiguous \.shp/)
  await assert.rejects(parseHrdZip(zipOf([['a.dbf', 'y']]), limits), /no \.shp\/\.dbf/)
  await assert.rejects(parseHrdZip(zipOf([['1', '1'], ['2', '2'], ['3', '3'], ['4', '4'], ['5', '5']]), limits), /too many entries/)
})

test('lightning observed during an in-flight provider request is fresh; future-dated strikes are still rejected', async () => {
  const providerId = 'http-json-lightning'
  const definition = { id: providerId, name: 'Latency test', defaults: { enabled: true }, create() { return { id: providerId, name: 'Latency test', capabilities: { points: true }, observations: async () => {
    await new Promise(resolve => setTimeout(resolve, 30))
    return [
      { id: 'during-request', provider: providerId, time: new Date().toISOString(), latitude: 40, longitude: 14 },
      { id: 'future', provider: providerId, time: new Date(Date.now() + 10 * 60000).toISOString(), latitude: 40, longitude: 14 }
    ]
  } } } }
  const original = makePlugin._test.OBSERVATION_ADAPTERS.get(providerId)
  makePlugin._test.OBSERVATION_ADAPTERS.set(providerId, definition)
  const resources = []
  const app = { registerResourceProvider: p => resources.push(p), getDataDirPath: () => path.join(os.tmpdir(), `storm-lightning-latency-${process.pid}`), setPluginStatus() {}, error() {}, handleMessage() {}, getSelfPath: p => p === 'navigation.position' ? wrapped({ latitude: 40, longitude: 14 }) : null }
  const plugin = makePlugin(app)
  try {
    plugin.start({ backgroundEnabled: false, displayLayers: [], acquisitionTargets: [], prefetchEnabled: false, stormEnabled: false, inferenceAlgorithms: [], lightningEnabled: true, lightningProviders: [providerId], onboardEnvironmentEnabled: false, weatherApiObservationsEnabled: false })
    await plugin._test.lightningCycle()
    const lightning = (await resources.find(p => p.type === 'stormIntelligence').methods.listResources()).status.lightning
    assert.deepEqual(lightning.observations.map(o => o.id), ['during-request'])
  } finally {
    plugin.stop()
    makePlugin._test.OBSERVATION_ADAPTERS.set(providerId, original)
  }
})
