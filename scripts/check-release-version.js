'use strict'

// Release gate used by .github/workflows/release.yml.
//   node scripts/check-release-version.js vX.Y.Z          verify tag, changelog and npm ordering
//   node scripts/check-release-version.js --notes vX.Y.Z  print the changelog section for the release
// The registry lookup is the only network access and runs only in the release
// workflow; the comparison logic is pure and covered by unit tests.

const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const ROOT = path.join(__dirname, '..')
const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/

function parseVersion(value) {
  const m = SEMVER.exec(String(value || '').replace(/^v/, ''))
  if (!m) return null
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), prerelease: m[4] || null }
}

function compareVersions(a, b) {
  const x = parseVersion(a), y = parseVersion(b)
  if (!x || !y) throw new Error(`invalid semantic version: ${!x ? a : b}`)
  for (const k of ['major', 'minor', 'patch']) if (x[k] !== y[k]) return x[k] < y[k] ? -1 : 1
  if (x.prerelease === y.prerelease) return 0
  if (!x.prerelease) return 1
  if (!y.prerelease) return -1
  return x.prerelease < y.prerelease ? -1 : 1
}

function changelogSection(changelog, version) {
  const lines = changelog.split('\n'), heading = new RegExp(`^## ${version.replace(/\./g, '\\.')}(?:\\s+-\\s+(.*))?$`)
  const start = lines.findIndex(line => heading.test(line))
  if (start < 0) return null
  const end = lines.findIndex((line, i) => i > start && /^## /.test(line))
  return { date: heading.exec(lines[start])[1] || null, body: lines.slice(start + 1, end < 0 ? undefined : end).join('\n').trim() }
}

function releaseProblems({ tag, version, changelog, publishedVersions = [] }) {
  const problems = []
  if (tag !== `v${version}`) problems.push(`tag ${tag} does not match package.json version ${version}`)
  if (!parseVersion(version)) problems.push(`package.json version ${version} is not semantic`)
  const section = changelogSection(changelog, version)
  if (!section) problems.push(`CHANGELOG.md has no "## ${version}" section`)
  else {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(section.date || '')) problems.push(`CHANGELOG.md section for ${version} must carry a release date (YYYY-MM-DD)`)
    if (!section.body) problems.push(`CHANGELOG.md section for ${version} is empty`)
  }
  if (publishedVersions.includes(version)) problems.push(`${version} is already published`)
  if (parseVersion(version) && !parseVersion(version).prerelease) {
    const stable = publishedVersions.filter(v => parseVersion(v) && !parseVersion(v).prerelease)
    const highest = stable.sort(compareVersions).at(-1)
    if (highest && compareVersions(version, highest) <= 0) problems.push(`${version} is not newer than the highest published stable version ${highest}`)
  }
  return problems
}

function publishedVersions(name) {
  try {
    const out = execFileSync('npm', ['view', name, 'versions', '--json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000 })
    const parsed = JSON.parse(out || '[]')
    return Array.isArray(parsed) ? parsed : [parsed]
  } catch (error) {
    if (/E404/.test(String(error.stderr || ''))) return []
    throw new Error(`npm registry lookup failed: ${String(error.stderr || error.message).trim()}`)
  }
}

function main(argv) {
  const notes = argv.includes('--notes'), tag = argv.filter(a => a !== '--notes')[0]
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
  const changelog = fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8')
  if (notes) {
    const section = changelogSection(changelog, pkg.version)
    process.stdout.write(`${section?.body || `Release ${pkg.version}`}\n`)
    return
  }
  const problems = releaseProblems({ tag, version: pkg.version, changelog, publishedVersions: publishedVersions(pkg.name) })
  if (problems.length) {
    console.error('Release check failed:')
    for (const p of problems) console.error(`- ${p}`)
    process.exit(1)
  }
  console.log(`Release check passed for ${pkg.name}@${pkg.version}.`)
}

if (require.main === module) main(process.argv.slice(2))

module.exports = { parseVersion, compareVersions, changelogSection, releaseProblems }
