'use strict'

// Reads existing test evidence only. This does not execute business operations
// or promote a local native test to runtime, App or paid-provider evidence.
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const root = path.resolve(__dirname, '..')
const output = path.join(root, 'output/creative-harness')
const specifications = [
  ['business-scope-preparation-recovery-and-legacy-ports', 'template-and-cancellation-authority-green-final-r4.json'],
  ['central-owner-authority-and-scheduler-leases', 'owner-authority-tests.json'],
  ['legacy-central-activity-membership-and-delivery', 'legacy-central-authority-r2.json'],
  ['native-publication-and-collector-regressions', 'legacy-central-native-targeted.json'],
  ['legacy-archive-history-and-associated-originals', 'legacy-archive-history-final.json'],
  ['legacy-retention-and-archive-roots', 'legacy-retention-archive-tests.json'],
  ['legacy-merge-receipt-storage', 'legacy-storage-receipts-tests.json'],
  ['legacy-animation-original-adoption', 'legacy-animation-adoption-tests.json'],
  ['transferred-native-generation-owner', 'native-transfer-owner-tests.json'],
  ['transferred-native-history-regression', 'native-transfer-owner-regressions.json'],
  ['h3-native-generation-owner', 'h3-regeneration-owner-tests.json'],
  ['native-host-and-storyboard-owner', 'native-host-legacy-owner-final.json'],
  ['native-legacy-video-owner-final-fixture', 'native-host-legacy-video-owner-final.json'],
  ['native-ui-and-recovery-owner', 'legacy-canvas-ui-recovery-final.json'],
  ['production-main-recovery-resolver-wiring', 'legacy-final-main-recovery-wiring.json'],
  ['complete-native-originals-and-import-fixtures', 'r6-portable-originals-repair.json'],
  ['complete-native-media-lifecycle-fixtures', 'r6-media-lifecycle-repair.json'],
  ['complete-native-local-cas-fixtures', 'r6-local-cas-after.json'],
]
const checks = specifications.map(([id, name]) => {
  const file = path.join(output, name)
  if (!fs.existsSync(file)) return { id, status: 'Unrun', file: path.relative(root, file), reason: 'The required actual test report is not present.' }
  const bytes = fs.readFileSync(file), report = JSON.parse(bytes)
  const assertions = (report.testResults ?? []).flatMap(suite => suite.assertionResults ?? [])
  const passed = assertions.filter(assertion => assertion.status === 'passed').length
  const failed = assertions.filter(assertion => assertion.status === 'failed').length
  const unrun = assertions.length - passed - failed
  const success = report.success === true && assertions.length > 0 && passed === assertions.length && report.numFailedTests === 0
  return { id, status: success ? 'Passed' : failed || report.success === false ? 'Failed' : 'Unrun', file: path.relative(root, file), sha256: createHash('sha256').update(bytes).digest('hex'), assertions: assertions.length, passed, failed, unrun, nativeReportSuccess: report.success,
    suites: report.testResults.map(suite => ({ file: path.relative(root, suite.name), tests: suite.assertionResults.length })) }
})
const result = { status: checks.every(check => check.status === 'Passed') ? 'Passed' : checks.some(check => check.status === 'Failed') ? 'Failed' : 'Unrun', generatedAt: new Date().toISOString(),
  evidenceClass: 'Actual local production Main/native services, SQLite, workflow files, managed originals and focused Renderer/recovery tests; each source report retains its own scope. Duplicate tests across reports are not unique coverage.',
  runtimeAndFullAppEvidence: 'Separate reports in final-acceptance-index.json', realModels: 'Unrun', realMediaSuppliers: 'Unrun', paidRequests: 0,
  checks, preservedRedEvidence: ['template-save-authority-red.json', 'template-and-import-authority-red.json', 'template-and-cancellation-authority-green-final-r3.json', 'legacy-canvas-business-red.json', 'legacy-canvas-recovery-storyboard-red.json', 'r6-portable-originals-repair-red.json', 'r6-media-lifecycle-red.json', 'r6-local-cas-before.json'],
}
const file = path.join(output, 'permission-repair-verification.json')
fs.writeFileSync(file, JSON.stringify(result, null, 2))
process.stdout.write(JSON.stringify({ file, status: result.status, checks: checks.map(({ id, status, assertions }) => ({ id, status, assertions })) }) + '\n')
