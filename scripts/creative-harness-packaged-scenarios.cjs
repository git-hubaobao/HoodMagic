'use strict'

// Native Node module boundary for the persistent Playwright REPL. The model
// fixture emits protocol tool calls only; production Main performs all work.
const path = require('node:path')
const fs = require('node:fs')
const { pathToFileURL } = require('node:url')
const root = path.resolve(__dirname, '..')

async function createPackagedCreativeScenarios(options = {}) {
  const { startCreativeHarnessFixture } = await import(pathToFileURL(path.join(__dirname, 'creative-harness-fixture.mjs')).href)
  const scenarioPath = path.join(__dirname, 'creative-harness-e2e-scenario.mjs')
  const { createCreativeE2EScenario } = await import(pathToFileURL(scenarioPath).href + '?revision=' + fs.statSync(scenarioPath).mtimeMs)
  const e2e = createCreativeE2EScenario({ pollLimit: 300, ...options.configuration })
  const extra = options.extensions
  const fixture = await startCreativeHarnessFixture({
    outputDirectory: options.output ?? path.join(root, 'output/creative-harness/packaged-model'),
    delayMs: options.delayMs ?? 250,
    scenario: { selectCalls: async context => (await e2e.selectCalls(context)) ?? (await extra?.selectCalls(context)) },
  })
  return { fixture, e2e, configure: e2e.configure }
}

module.exports = { createPackagedCreativeScenarios }
