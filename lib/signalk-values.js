'use strict'

// Signal K server's app.getSelfPath() returns the full-model leaf
// ({ value, $source, timestamp, ... }). Some hosts and test doubles return the
// bare value instead. Both forms are accepted here so callers never see a
// wrapped object where a normalized value is expected.

function isWrapped(raw) {
  return raw !== null && typeof raw === 'object' && Object.hasOwn(raw, 'value')
}

function selfValue(app, path) {
  const raw = typeof app?.getSelfPath === 'function' ? app.getSelfPath(path) : undefined
  const wrapped = isWrapped(raw)
  const value = wrapped ? raw.value : raw
  const timestamp = (wrapped && (raw.timestamp || raw.time || raw.observedAt)) || (typeof app?.getSelfPathTimestamp === 'function' ? app.getSelfPathTimestamp(path) : null) || null
  return { value: value === undefined ? null : value, timestamp }
}

function finiteOrNull(value) {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function normalizePosition(value) {
  if (!value || typeof value !== 'object') return null
  const latitude = finiteOrNull(value.latitude), longitude = finiteOrNull(value.longitude)
  if (latitude === null || longitude === null || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null
  return { latitude, longitude }
}

// Own-ship kinematic state in Signal K SI units: position in WGS84 degrees,
// speedOverGround in m/s and courseOverGroundTrue in radians.
function selfVesselState(app) {
  const position = selfValue(app, 'navigation.position')
  const sog = selfValue(app, 'navigation.speedOverGround')
  const cog = selfValue(app, 'navigation.courseOverGroundTrue')
  return {
    position: normalizePosition(position.value),
    sog: finiteOrNull(sog.value),
    cog: finiteOrNull(cog.value),
    timestamps: { position: position.timestamp, sog: sog.timestamp, cog: cog.timestamp }
  }
}

module.exports = { selfValue, selfVesselState, normalizePosition, finiteOrNull }
