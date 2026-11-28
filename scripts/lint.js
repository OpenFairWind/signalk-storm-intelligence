'use strict'

// Syntax-checks every first-party JavaScript file. Files are discovered rather
// than enumerated so new providers, algorithms and helpers are never skipped.

const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const DIRECTORIES = ['.', 'lib', 'providers', 'observation-providers', 'inference-algorithms', 'scripts', 'public', 'test']

function javascriptFiles() {
  const files = []
  for (const directory of DIRECTORIES) {
    const full = path.join(ROOT, directory)
    if (!fs.existsSync(full)) continue
    for (const entry of fs.readdirSync(full, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith('.js')) files.push(path.join(full, entry.name))
    }
  }
  return files.sort()
}

const failures = []
const files = javascriptFiles()
for (const file of files) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' })
  } catch (error) {
    failures.push(`${path.relative(ROOT, file)}\n${String(error.stderr || error.message).trim()}`)
  }
}

if (failures.length) {
  console.error(`Syntax check failed for ${failures.length} file(s):`)
  for (const failure of failures) console.error(failure)
  process.exit(1)
}
console.log(`Syntax check passed (${files.length} JavaScript files).`)
