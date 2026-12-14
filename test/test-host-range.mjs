import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import path from 'node:path'

// Reuse npm's semver (the CI entry point is npm test), without adding a runtime dependency.
const npm = process.env.npm_execpath || path.resolve(path.dirname(process.execPath),
  process.platform === 'win32' ? 'node_modules/npm/bin/npm-cli.js' : '../lib/node_modules/npm/bin/npm-cli.js')
const { satisfies } = createRequire(npm)('semver')
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const range = pkg.peerDependencies['@deepseek-ai/dsh-tools']
const accepts = version => satisfies(version, range, { includePrerelease: true })

test('Studio keeps historical DSH support and accepts 0.3.x from rc.1 up to, but not including, 0.4 prereleases', () => {
  assert.equal(range, '>=0.1.0-rc.1 <0.2.0-0 || >=0.2.0-rc.1 <0.3.0-0 || >=0.3.0-rc.1 <0.4.0-0')
  for (const version of ['0.1.0-rc.1', '0.1.1', '0.2.0-rc.1', '0.2.2-rc.5', '0.2.7',
    '0.3.0-rc.1', '0.3.0-rc.2', '0.3.0-rc.3', '0.3.0', '0.3.1-rc.1', '0.3.12']) {
    assert.equal(accepts(version), true, version)
  }
  for (const version of ['0.1.0-alpha.1', '0.2.0-alpha.1', '0.3.0-alpha.1', '0.3.0-rc.0',
    '0.4.0-0', '0.4.0-alpha.1', '0.4.0-rc.1', '0.4.0', '1.0.0']) {
    assert.equal(accepts(version), false, version)
  }
})
