'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { compareVersions, changelogSection, releaseProblems } = require('../scripts/check-release-version')

const changelog = '# Changelog\n\n## Unreleased\n\n## 2.6.0 - 2026-12-01\n\n- Fixed things.\n\n## 2.5.9 - 2026-08-21\n\n- Older.\n'

test('semantic versions compare numerically with prereleases below releases', () => {
  assert.equal(compareVersions('2.10.0', '2.9.9'), 1)
  assert.equal(compareVersions('2.3.1', '2.5.9'), -1)
  assert.equal(compareVersions('2.6.0-rc.1', '2.6.0'), -1)
  assert.equal(compareVersions('v2.6.0', '2.6.0'), 0)
  assert.throws(() => compareVersions('2.6', '2.6.0'), /invalid semantic version/)
})

test('changelog sections are extracted with their release date', () => {
  assert.deepEqual(changelogSection(changelog, '2.6.0'), { date: '2026-12-01', body: '- Fixed things.' })
  assert.equal(changelogSection(changelog, '9.9.9'), null)
})

test('release gate accepts a newer dated version', () => {
  assert.deepEqual(releaseProblems({ tag: 'v2.6.0', version: '2.6.0', changelog, publishedVersions: ['2.3.1', '2.5.9'] }), [])
})

test('release gate rejects version regressions, mismatched tags, republishing and undated sections', () => {
  const regression = releaseProblems({ tag: 'v2.3.1', version: '2.3.1', changelog: '## 2.3.1 - 2026-08-21\n\n- x\n', publishedVersions: ['2.5.9'] })
  assert.ok(regression.some(p => /not newer than the highest published stable version 2\.5\.9/.test(p)))
  assert.ok(releaseProblems({ tag: 'v2.6.1', version: '2.6.0', changelog }).some(p => /does not match/.test(p)))
  assert.ok(releaseProblems({ tag: 'v2.6.0', version: '2.6.0', changelog, publishedVersions: ['2.6.0'] }).some(p => /already published/.test(p)))
  assert.ok(releaseProblems({ tag: 'v2.6.0', version: '2.6.0', changelog: '## 2.6.0 - unreleased\n\n- x\n' }).some(p => /release date/.test(p)))
})
