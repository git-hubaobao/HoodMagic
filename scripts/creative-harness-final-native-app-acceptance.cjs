'use strict'

// Fresh final-package proof. All writes use visible UI or public production
// Main setup APIs in a newly created tmp profile. No paid service is contacted.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { pathToFileURL } = require('node:url')
const { createMediaFixtures } = require('./creative-harness-media-fixtures.cjs')
const { createCreativeHarnessPackagedSession, runBasicCreativeHarnessAcceptance } = require('./creative-harness-packaged-ui-acceptance.cjs')
const { runCreativeHarnessSettingsPackagedAcceptance } = require('./creative-harness-settings-packaged-ui-acceptance.cjs')
const root = path.resolve(__dirname, '..')

async function runCreativeHarnessFinalNativeAppAcceptance({ electronLauncher, output }) {
  assert(electronLauncher?.launch)
  output = path.resolve(output)
  assert(output.startsWith(path.join(root, 'output/creative-harness') + path.sep))
  const media = await createMediaFixtures({ label: 'final-native-proof', output })
  require('./lib/native-engines.cjs').verifyNativeBuild(root, { resources:path.join(root,'apps/video-tool/release/win-unpacked/resources') })
  // A persistent acceptance controller may have imported an older fixture. Pin
  // this run to the current source bytes instead of reusing that ESM instance.
  const fixtureSource = path.join(root, 'scripts/creative-harness-fixture.mjs')
  const fixtureUrl = pathToFileURL(fixtureSource)
  fixtureUrl.searchParams.set('source', createHash('sha256').update(fs.readFileSync(fixtureSource)).digest('hex'))
  const { startCreativeHarnessFixture } = await import(fixtureUrl.href)
  const fixture = await startCreativeHarnessFixture({ outputDirectory: path.join(output, 'model'), delayMs: 180 })
  let session, settings
  try {
    session = await createCreativeHarnessPackagedSession(electronLauncher, { temporary: media.temporary, profile: media.profile, output,
      env: { ...media.env, HOODMAGIC_CREATIVE_FIXTURE_URL: fixture.origin } })
  } catch (error) {
    await fixture.close()
    throw error
  }
  try {
    const configuration = await media.prepare(session.page)
    const result = await runBasicCreativeHarnessAcceptance(session, { afterEmptyProject: async () => {
      settings = await runCreativeHarnessSettingsPackagedAcceptance({ s: session, modelId: configuration.models.text, output: path.join(output, 'settings') })
    } })
    assert.equal(settings.status, 'Passed'); assert.equal(result.status, 'Passed')
    assert(result.checks.every(check => check.status === 'Passed'))
    result.finalPackageFollowup = { settingsReport: path.join(output, 'settings/settings-ui-report.json'), runtimeOverride: false,
      meaning: 'Fresh final package: built-in agent with two independent simultaneous workers, actual documents, human edit, draft barrier and same-profile restart without resubmission.',
      paidRequests: 0 }
    session.save()
    return { status: 'Passed', output, profile: media.profile, packageIdentity: result.packageIdentity,
      settingsChecks: settings.checks.length, basicChecks: result.checks.length, identity: result.identity }
  } finally {
    try { await session.close() } finally { await fixture.close() }
  }
}
module.exports = { runCreativeHarnessFinalNativeAppAcceptance }
