#!/usr/bin/env node
'use strict'

// Audits already-produced evidence. It never starts HoodMagic, calls a model,
// loads production modules, or modifies a source report.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const assert = require('node:assert/strict')

const repo = path.resolve(__dirname, '..')
const evidenceRoot = path.resolve(repo, process.argv[2] || 'output/creative-harness/final-repacked-PX12qK')
const outputBase = path.resolve(repo, process.argv[3] || path.join(evidenceRoot, 'tool-execution-coverage'))
const mainRoot = path.join(repo, 'output/creative-harness')
const slash = value => value.split(path.sep).join('/')
const relative = value => slash(path.relative(repo, value))
const hash = value => crypto.createHash('sha256').update(value).digest('hex')
const verificationStatuses = new Set(['passed', 'failed', 'blocked', 'unrun', 'running'])
const positivePhases = new Set(['read', 'completed', 'succeeded', 'accepted', 'queued', 'waiting', 'waiting_user', 'cancelled', 'canceled'])
const unknownPhases = new Set(['outcome_unknown', 'submission_unknown', 'cancel_unknown', 'cancellation_unknown', 'reconciliation_required'])
const rejectedPhases = new Set(['rejected', 'failed', 'denied', 'conflict'])

function readJson(file) {
  const bytes = fs.readFileSync(file)
  return { document: JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')), sha256: hash(bytes), bytes: bytes.length }
}

// Locate one literal array without evaluating/importing any TypeScript. Quoted
// descriptions and comments may contain brackets, so bracket matching is lexical.
function literalArray(source, marker) {
  const at = source.indexOf(marker)
  assert(at >= 0, `Missing catalog marker: ${marker}`)
  assert.equal(source.indexOf(marker, at + marker.length), -1, `Ambiguous catalog marker: ${marker}`)
  const start = source.indexOf('[', at + marker.length)
  assert(start >= 0, 'Missing catalog array')
  let depth = 0, quote = null, comment = null, escaped = false
  for (let index = start; index < source.length; index++) {
    const ch = source[index], next = source[index + 1]
    if (comment === 'line') { if (ch === '\n') comment = null; continue }
    if (comment === 'block') { if (ch === '*' && next === '/') { comment = null; index++ }; continue }
    if (quote) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === quote) quote = null
      continue
    }
    if (ch === '/' && next === '/') { comment = 'line'; index++; continue }
    if (ch === '/' && next === '*') { comment = 'block'; index++; continue }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; continue }
    if (ch === '[') depth++
    if (ch === ']' && --depth === 0) return { body: source.slice(start, index + 1), start, end: index + 1 }
    // Only closing brackets affect bracket depth.
    if (ch !== ']') continue
  }
  throw new Error('Unterminated catalog array')
}

function catalog(file, marker, expectedCount, group) {
  const bytes = fs.readFileSync(path.join(repo, file)), source = bytes.toString('utf8')
  const array = literalArray(source, marker)
  const names = [...array.body.matchAll(/\bname\s*:\s*(['"])([a-z][a-z0-9_]*)\1/g)].map(match => match[2])
  const mappedDefinitions = []
  // The ten animation definitions use one literal action list plus a fixed
  // template. Recognize that exact source construction, without executing TS.
  for (const match of array.body.matchAll(/\.\.\.\(\[([^\]]+)\]\s+as const\)\.map\(action=>\(\{name:`animation_\$\{action\}`/g)) {
    const actions = [...match[1].matchAll(/'([a-z][a-z0-9_]*)'/g)].map(item => item[1])
    assert.equal(match[1].replace(/'([a-z][a-z0-9_]*)'/g, '').replace(/[\s,]/g, ''), '', 'Unsupported animation action expression')
    mappedDefinitions.push({ template: 'animation_${action}', actions })
    names.push(...actions.map(action => `animation_${action}`))
  }
  assert.equal(names.length, expectedCount, `${group} catalog count changed; inspect the extraction and explicitly update the expectation`)
  assert.equal(new Set(names).size, names.length, `${group} catalog contains duplicate names`)
  return { group, source: file, sha256: hash(bytes), startLine: source.slice(0, array.start).split('\n').length, endLine: source.slice(0, array.end).split('\n').length, mappedDefinitions, tools: names.sort() }
}

const catalogs = [
  catalog('apps/video-tool/src/main/creative/tools/CreativeBusinessTools.ts', 'const specs: readonly Spec[] =', 88, 'business'),
  catalog('apps/video-tool/src/main/creative/CreativeHarnessService.ts', 'private definitions():readonly RuntimeToolDefinition[]{return', 22, 'harness_animation'),
]
const fixedNames = catalogs.flatMap(item => item.tools)
assert.equal(new Set(fixedNames).size, 110, 'Fixed catalogs overlap')
const fixed = new Set(fixedNames)

// Keep Main evidence explicit. Report discovery is confined to the requested
// final root; old packaged roots and red/probe artifacts are not silently added.
const mainProofNames = [
  'business-tool-coverage.json', 'local-assets-and-templates-proof.json',
  'media-firstframe-dependency-proof.json', 'model-context-native-large-event-proof.json',
  'harness-work-large-history-proof.json', 'native-worker-decision-resume-proof.json',
  'production-harness-proof.json', 'runtime-external-kill-proof.json',
  'project-deletion-proof.json', 'project-persistence-faults-proof.json',
  'cloud-upload-production-proof.json', 'delivery-video-main-original-proof.json',
  'project-move-recovery-proof.json', 'project-admission-barrier-proof.json',
  'native-target-reveal-proof.json', 'u04-main-pagination-proof.json', 'u04-render-policy-proof.json',
  'mcp-oauth-production-proof.json', 'mcp-http-proof.json', 'mcp-production-loopback-proof.json', 'mcp-stdio-proof.json',
  'skill-snapshots-proof.json', 'opencode-native-proof.json', 'opencode-responses-proof.json',
  'opencode-human-continuation-proof.json', 'opencode-unknown-submission-proof.json',
  'opencode-native-events-proof.json', 'opencode-event-compatibility-proof.json',
  'opencode-catalog-refresh-proof.json', 'opencode-installation-proof.json',
  'agent-model-probe-chat_completions-proof.json', 'agent-model-probe-responses-proof.json',
  'opencode-non-tool-model-proof.json', 'extension-credential-atomicity-proof.json',
]
const metadataOnly = new Set(['u04-main-pagination-proof.json', 'u04-render-policy-proof.json'])
function filesUnder(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(directory, entry.name)
    return entry.isDirectory() ? filesUnder(file) : [file]
  })
}
const reportFiles = filesUnder(evidenceRoot).filter(file => /report\.json$/.test(file)).sort()
const proofFiles = mainProofNames.map(name => path.join(mainRoot, name))
const sourceFiles = [...new Set([...reportFiles, ...proofFiles])]
const sources = [], observations = [], insufficient = [], aggregateEvidence = []

function selector(parent, key, isArray) {
  return isArray ? `${parent}[${key}]` : /^[A-Za-z_$][\w$]*$/.test(key) ? `${parent}.${key}` : `${parent}[${JSON.stringify(key)}]`
}

function classify(receipt) {
  const phase = String(receipt.phase ?? receipt.state ?? '').toLowerCase()
  if (unknownPhases.has(phase) || (receipt.reason && receipt.recordedAt && !phase)) return 'unknown'
  if (receipt.expectedRejection || receipt.evidenceKind === 'native_expected_rejection' || rejectedPhases.has(phase) || String(receipt.status).toLowerCase() === 'failed' || receipt.error) return 'rejected'
  return positivePhases.has(phase) ? 'executed' : 'unclassified'
}

function observe(receipt, tool, operationId, provenance, context) {
  if (typeof tool !== 'string' || typeof operationId !== 'string' || !operationId) return
  const classification = classify(receipt)
  const eligible = context.verificationStatus === 'passed' && !context.metadataOnly
  observations.push({
    tool, operationId, classification,
    phase: receipt.phase ?? receipt.state ?? null,
    ...(receipt.expectedRejection ? { expectedRejection: receipt.expectedRejection } : {}),
    ...(receipt.reason ? { reason: receipt.reason } : {}),
    ...(receipt.error ? { error: String(receipt.error).slice(0, 1000) } : {}),
    ...(receipt.callId ? { callId: receipt.callId } : {}),
    ...(receipt.context ? { runtimeContext: receipt.context } : {}),
    projectId: receipt.projectId ?? context.projectId ?? null,
    sessionId: receipt.sessionId ?? context.sessionId ?? null,
    workItemId: receipt.workItemId ?? context.workItemId ?? null,
    eligible, verificationStatus: context.verificationStatus ?? null,
    ...provenance,
  })
}

function scan(value, at, context, source, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 150) return
  if (!Array.isArray(value)) {
    const status = typeof value.status === 'string' ? value.status.toLowerCase() : ''
    if (verificationStatuses.has(status)) context = { ...context, verificationStatus: status }
    for (const key of ['projectId', 'sessionId', 'workItemId']) if (typeof value[key] === 'string') context = { ...context, [key]: value[key] }
    const provenance = { file: source.file, selector: at, sourceStatus: source.status, sourceSha256: source.sha256 }
    if (typeof value.tool === 'string' && typeof value.operationId === 'string') observe(value, value.tool, value.operationId, { ...provenance, kind: 'direct_receipt' }, context)
    for (const childKey of ['result', 'receipt']) {
      if (typeof value.tool === 'string' && value[childKey] && typeof value[childKey].operationId === 'string') {
        observe({ ...value[childKey], callId: value.callId }, value.tool, value[childKey].operationId, { ...provenance, selector: `${at}.${childKey}`, toolSelector: `${at}.tool`, kind: `named_${childKey}_envelope` }, context)
      }
    }
    if (value.type === 'tool_completed' && typeof value.operationId === 'string' && typeof value.data?.tool === 'string') {
      observe({ ...value.data, operationId: value.operationId }, value.data.tool, value.operationId, { ...provenance, kind: 'main_tool_completed_event' }, context)
    }
    // Some fixtures retain the exact native tool reply as JSON text. Only
    // decode tool-reply envelopes, never arbitrary document/message strings.
    if (typeof value.content === 'string' && (value.callId || value.role === 'tool')) {
      try {
        const reply = JSON.parse(value.content)
        if (reply && typeof reply === 'object' && reply.operationId) scan(reply, `${at}.content::JSON`, context, source, depth + 1)
      } catch { /* Plain-text rejections have no operation identity. */ }
    }
    const observedTool = typeof value.tool === 'string' ? value.tool : at.startsWith('$.modelTools[') && typeof value.name === 'string' ? value.name : null
    if (observedTool && !value.operationId && !value.result?.operationId && (value.error || value.expectedRejection || at.startsWith('$.modelTools[') || (value.phase || value.state) && (value.bytes || value.status))) {
      insufficient.push({ ...provenance, tool: observedTool, classification: classify(value), reason: 'missing_operation_id', phase: value.phase ?? value.state ?? null, ...(at.startsWith('$.modelTools[') && typeof value.bytes === 'number' ? { evidenceKind: 'instrumented_return_summary', returnedBytes: value.bytes } : {}), eligible: context.verificationStatus === 'passed' })
    }
  }
  for (const [key, child] of Object.entries(value)) scan(child, selector(at, key, Array.isArray(value)), context, source, depth + 1)
}

for (const file of sourceFiles) {
  if (!fs.existsSync(file)) { sources.push({ file: relative(file), status: 'Missing', receiptCount: 0 }); continue }
  const { document, sha256, bytes } = readJson(file)
  const source = { file: relative(file), sha256, bytes, status: document.status ?? null, kind: reportFiles.includes(file) ? 'current_packaged_app_report' : 'main_proof', metadataOnly: metadataOnly.has(path.basename(file)) }
  const start = observations.length
  scan(document, '$', { verificationStatus: typeof document.status === 'string' ? document.status.toLowerCase() : null, projectId: document.projectId, metadataOnly: source.metadataOnly }, source)
  source.receiptCount = observations.length - start
  source.eligibleReceiptCount = observations.slice(start).filter(item => item.eligible).length
  sources.push(source)
  // Preserve real aggregate invocation evidence, but never fabricate operationIds.
  if (Array.isArray(document.invokedTools)) {
    document.invokedTools.forEach((item, index) => {
      if (typeof item.tool === 'string' && !item.operationId) aggregateEvidence.push({ file: source.file, selector: `$.invokedTools[${index}]`, tool: item.tool, invocations: item.invocations ?? null, phases: item.phases ?? null, rejected: item.rejected ?? null, sourceSha256: sha256, boundary: 'aggregate_actual_invocation_without_operation_identity; excluded_from_strict_executed' })
    })
  }
  const injection = document.observed?.injection
  if (injection && Array.isArray(injection.emitted) && Array.isArray(injection.replies)) {
    injection.replies.forEach((reply, index) => {
      const emittedIndex = injection.emitted.findIndex(item => item.callId === reply.callId)
      if (emittedIndex < 0 || typeof reply.content !== 'string') return
      try { if (JSON.parse(reply.content)?.operationId) return } catch { /* Preserve the rejection below. */ }
      if (!/outside|reject|denied|revok|forbidden/i.test(reply.content)) return
      insufficient.push({ file: source.file, selector: `$.observed.injection.replies[${index}]`, emissionSelector: `$.observed.injection.emitted[${emittedIndex}]`, tool: injection.emitted[emittedIndex].tool, callId: reply.callId, classification: 'rejected', reason: 'tool_reply_without_operation_id', error: reply.content.slice(0, 1000), sourceStatus: source.status, sourceSha256: sha256, eligible: String(source.status).toLowerCase() === 'passed' })
    })
  }
}

// Operation identity is the deduplication key. A snapshot, trace and event can
// describe the same invocation; preserve all locations, count that invocation once.
const invocationMap = new Map()
for (const item of observations) {
  const key = `${item.tool}\0${item.operationId}`
  if (!invocationMap.has(key)) invocationMap.set(key, { tool: item.tool, operationId: item.operationId, observations: [] })
  invocationMap.get(key).observations.push(item)
}
const invocations = [...invocationMap.values()].sort((a, b) => a.tool.localeCompare(b.tool) || a.operationId.localeCompare(b.operationId))
for (const item of invocations) {
  item.eligibleClassifications = [...new Set(item.observations.filter(observation => observation.eligible).map(observation => observation.classification))].sort()
  const completedOrRead = item.observations.some(observation => observation.eligible && observation.classification === 'executed' && ['read', 'completed', 'succeeded'].includes(String(observation.phase).toLowerCase()))
  // A successful operation plus a rejected changed-argument replay is both
  // execution and rejection evidence. An unknown result after acceptance does
  // not acquire delivery credit merely from the earlier accepted receipt.
  item.positiveExecution = item.eligibleClassifications.includes('executed') && (!item.eligibleClassifications.includes('unknown') || completedOrRead)
  item.outcome = item.eligibleClassifications.includes('unknown') ? 'unknown' : item.positiveExecution ? 'executed' : item.eligibleClassifications.includes('rejected') ? 'rejected' : 'unrun'
}
const tools = fixedNames.sort().map(name => {
  const calls = invocations.filter(item => item.tool === name)
  const executed = calls.filter(item => item.positiveExecution)
  const completed = executed.filter(item => item.observations.some(observation => observation.eligible && ['read', 'completed', 'succeeded'].includes(String(observation.phase).toLowerCase())))
  const rejected = calls.filter(item => item.eligibleClassifications.includes('rejected'))
  const unknown = calls.filter(item => item.eligibleClassifications.includes('unknown'))
  const aggregate = aggregateEvidence.filter(item => item.tool === name)
  const instrumented = insufficient.filter(item => item.tool === name && item.eligible && item.evidenceKind === 'instrumented_return_summary' && item.returnedBytes > 0 && item.classification !== 'rejected' && item.classification !== 'unknown')
  return {
    tool: name, group: catalogs.find(item => item.tools.includes(name)).group,
    status: executed.length ? 'Passed' : 'Unrun',
    executedInvocations: executed.length, completedOrReadInvocations: completed.length,
    rejectedInvocations: rejected.length, unknownInvocations: unknown.length,
    aggregateEvidence: aggregate.map(item => ({ file: item.file, selector: item.selector })),
    instrumentedWithoutOperationIdEvidence: instrumented.map(item => ({ file: item.file, selector: item.selector })),
    evidenceTier: executed.length ? 'strict_positive' : aggregate.length || instrumented.length ? 'instrumented_actual_without_operation_id' : rejected.length || unknown.length ? 'rejected_or_unknown_only' : 'no_recorded_invocation',
    operationIds: calls.map(item => item.operationId),
    boundary: executed.length ? completed.length ? 'At least one completed/read receipt; individual delivery semantics still apply.' : 'Accepted/queued/waiting/cancelled execution only; no completed/read receipt.' : aggregate.length || instrumented.length ? 'Actual instrumented invocation evidence exists but lacks operationId; strict receipt evidence is Unrun.' : rejected.length || unknown.length ? 'Only rejected/unknown strict receipts; no positive execution outcome.' : 'No associated tool-name invocation record in the audited JSON; dedicated source/test/proof evidence outside this record shape is not disproved.',
  }
})
const named = predicate => tools.filter(predicate).map(item => item.tool)
const sourceToolNames = predicate => [...new Set(invocations.filter(item => item.positiveExecution && fixed.has(item.tool) && item.observations.some(observation => observation.eligible && observation.classification === 'executed' && predicate(observation.file))).map(item => item.tool))].sort()
const packagedAppExecutedTools = sourceToolNames(file => file.startsWith(`${relative(evidenceRoot)}/`))
const mainProofExecutedTools = sourceToolNames(file => !file.startsWith(`${relative(evidenceRoot)}/`))
const observedTools = named(item => item.executedInvocations + item.rejectedInvocations + item.unknownInvocations > 0)
const summary = {
  fixedCatalog: fixedNames.length, businessCatalog: catalogs[0].tools.length, harnessAnimationCatalog: catalogs[1].tools.length,
  strictExecuted: named(item => item.status === 'Passed').length,
  strictUnrun: named(item => item.status === 'Unrun').length,
  qualifiedObservedTools: observedTools.length,
  withoutQualifiedReceipt: fixedNames.length - observedTools.length,
  unknownOnlyTools: named(item => !item.executedInvocations && item.unknownInvocations > 0).length,
  rejectedOnlyTools: named(item => !item.executedInvocations && !item.unknownInvocations && item.rejectedInvocations > 0).length,
  packagedAppStrictExecuted: packagedAppExecutedTools.length,
  mainProofStrictExecuted: mainProofExecutedTools.length,
  completedOrRead: named(item => item.completedOrReadInvocations > 0).length,
  acceptedQueuedWaitingCancelledOnly: named(item => item.executedInvocations > 0 && !item.completedOrReadInvocations).length,
  rejectedTools: named(item => item.rejectedInvocations > 0).length,
  unknownTools: named(item => item.unknownInvocations > 0).length,
  rejectedWithoutOperationIdTools: new Set(insufficient.filter(item => item.eligible && item.classification === 'rejected' && fixed.has(item.tool)).map(item => item.tool)).size,
  aggregateWithoutOperationIdTools: new Set(aggregateEvidence.map(item => item.tool).filter(name => fixed.has(name))).size,
  aggregateWithoutStrictPositiveTools: named(item => item.status === 'Unrun' && item.aggregateEvidence.length > 0).length,
  instrumentedWithoutOperationIdTools: named(item => item.aggregateEvidence.length > 0 || item.instrumentedWithoutOperationIdEvidence.length > 0).length,
  instrumentedWithoutStrictPositiveTools: named(item => item.evidenceTier === 'instrumented_actual_without_operation_id').length,
  rejectedOrUnknownOnlyTools: named(item => item.evidenceTier === 'rejected_or_unknown_only').length,
  noRecordedInvocationTools: named(item => item.evidenceTier === 'no_recorded_invocation').length,
  uniqueQualifiedFixedInvocations: invocations.filter(item => fixed.has(item.tool) && item.outcome !== 'unrun').length,
  rawReceiptObservations: observations.length,
  sourceFiles: sources.length,
}
assert.equal(summary.strictExecuted + summary.strictUnrun, summary.fixedCatalog)
assert.equal(summary.strictExecuted + summary.instrumentedWithoutStrictPositiveTools + summary.rejectedOrUnknownOnlyTools + summary.noRecordedInvocationTools, summary.fixedCatalog)
const result = {
  status: 'Passed', generatedAt: new Date().toISOString(), auditKind: 'read_only_existing_evidence_inventory',
  evidenceRoot: relative(evidenceRoot), script: relative(__filename), scriptSha256: hash(fs.readFileSync(__filename)),
  policy: [
    'Fixed inventory comes only from literal current source definitions/specs; published catalogs and emittedToolNames are never execution evidence.',
    'Strict execution requires an exact tool plus operationId receipt and a Passed report/check scope. Main tool_completed events and named native result envelopes retain their exact selectors.',
    'Failed/Running report receipts outside explicit Passed checks remain observable but are excluded from strict positive counts.',
    'Invocation deduplication is tool+operationId across traces/events/snapshots. A completed operation and a rejected changed-argument replay retain both facts. Unknown takes precedence over acceptance-only evidence for the same invocation.',
    'Executed means a non-rejected/non-unknown Main receipt, including accepted/queued/waiting/cancelled. It does not imply generated media delivery or full tool acceptance.',
    'Native UI animation API use, membership API use, emitted requests, historical synthetic fixtures and catalog visibility do not establish execution of a similarly named Harness tool.',
    'Aggregate actual-invocation evidence without operationId is recorded separately and never inserted into strict counts. Dynamic extension names are outside the fixed110.',
    'This script makes no model/provider/App requests and does not rerun tests. Source/packaged byte identity and paid supplier acceptance require their separate evidence.',
  ],
  summary, catalogs, sources,
  executedTools: named(item => item.status === 'Passed'),
  unrunTools: named(item => item.status === 'Unrun'),
  rejectedTools: named(item => item.rejectedInvocations > 0),
  unknownTools: named(item => item.unknownInvocations > 0),
  rejectedWithoutOperationIdTools: [...new Set(insufficient.filter(item => item.eligible && item.classification === 'rejected' && fixed.has(item.tool)).map(item => item.tool))].sort(),
  packagedAppExecutedTools, mainProofExecutedTools,
  instrumentedWithoutStrictPositiveTools: named(item => item.evidenceTier === 'instrumented_actual_without_operation_id'),
  rejectedOrUnknownOnlyTools: named(item => item.evidenceTier === 'rejected_or_unknown_only'),
  noRecordedInvocationTools: named(item => item.evidenceTier === 'no_recorded_invocation'),
  namedNestedReceiptAssociations: observations.filter(item => item.kind === 'named_result_envelope' || item.kind === 'named_receipt_envelope').map(({ file, selector, toolSelector, tool, operationId, classification, eligible }) => ({ file, selector, toolSelector, tool, operationId, classification, eligible })),
  tools, invocations, dynamicExtensionInvocations: invocations.filter(item => !fixed.has(item.tool)), aggregateEvidence, insufficient,
}

const md = [
  '# Creative Harness tool execution coverage audit', '',
  `Generated: ${result.generatedAt}`, '',
  `Evidence root: \`${result.evidenceRoot}\`. This is a read-only audit of existing artifacts, not a new test or an App/provider run.`, '',
  '| Measure | Count |', '| --- | ---: |',
  `| Current fixed catalog | ${summary.fixedCatalog} (${summary.businessCatalog} business + ${summary.harnessAnimationCatalog} Harness/animation) |`,
  `| Strict executed tools | ${summary.strictExecuted} |`,
  `| Strict Unrun tools | ${summary.strictUnrun} |`,
  `| Qualified observed tools, including rejection/unknown | ${summary.qualifiedObservedTools} |`,
  `| Tools without a qualified receipt | ${summary.withoutQualifiedReceipt} |`,
  `| Unknown-only tools included in strict Unrun | ${summary.unknownOnlyTools} |`,
  `| Rejection-only tools included in strict Unrun | ${summary.rejectedOnlyTools} |`,
  `| Current packaged App strict positive tools | ${summary.packagedAppStrictExecuted} |`,
  `| Existing Main-proof strict positive tools | ${summary.mainProofStrictExecuted} |`,
  `| Tools with completed/read receipts | ${summary.completedOrRead} |`,
  `| Accepted/queued/waiting/cancelled only | ${summary.acceptedQueuedWaitingCancelledOnly} |`,
  `| Tools with rejected invocations (may overlap executed) | ${summary.rejectedTools} |`,
  `| Tools with unknown invocations (may overlap executed) | ${summary.unknownTools} |`,
  `| Rejected tools without operationId (excluded from strict counts) | ${summary.rejectedWithoutOperationIdTools} |`,
  `| Aggregate invocation tools lacking operationId | ${summary.aggregateWithoutOperationIdTools} |`,
  `| Aggregate-only additions excluded from strict executed | ${summary.aggregateWithoutStrictPositiveTools} |`,
  `| Instrumented actual tools lacking operationId (aggregate + native return summaries) | ${summary.instrumentedWithoutOperationIdTools} |`,
  `| Instrumented actual additions outside strict positive | ${summary.instrumentedWithoutStrictPositiveTools} |`,
  `| Rejected/unknown-only tools | ${summary.rejectedOrUnknownOnlyTools} |`,
  `| No associated tool-name invocation record in audited JSON | ${summary.noRecordedInvocationTools} |`,
  `| Unique qualified fixed-tool invocations | ${summary.uniqueQualifiedFixedInvocations} |`, '',
  ...result.policy.map(item => `- ${item}`), '',
  '## Fixed tool matrix', '',
  '| Tool | Strict evidence | Evidence tier | Executed operations | Completed/read | Rejected | Unknown | Instrumented without operationId |',
  '| --- | --- | --- | ---: | ---: | ---: | ---: | --- |',
  ...tools.map(item => `| \`${item.tool}\` | ${item.status} | ${item.evidenceTier} | ${item.executedInvocations} | ${item.completedOrReadInvocations} | ${item.rejectedInvocations} | ${item.unknownInvocations} | ${item.aggregateEvidence.length || item.instrumentedWithoutOperationIdEvidence.length ? 'Available; excluded from strict' : ''} |`), '',
  '## Evidence sources', '',
  '| Source | Overall status | Eligible receipt observations | SHA256 |', '| --- | --- | ---: | --- |',
  ...sources.map(item => `| \`${item.file}\` | ${item.status ?? 'No overall status'} | ${item.eligibleReceiptCount ?? 0} | \`${item.sha256 ?? ''}\` |`), '',
  'The adjacent JSON retains every invocation, exact JSON selector, source hash, source/report status, phase, rejection/unknown classification, aggregate-only observation, and excluded insufficient observation. A Passed row establishes recorded execution under this policy; it is not blanket acceptance of every branch or paid supplier integration.', '',
]
fs.mkdirSync(path.dirname(outputBase), { recursive: true })
fs.writeFileSync(`${outputBase}.json`, JSON.stringify(result, null, 2) + '\n')
fs.writeFileSync(`${outputBase}.md`, md.join('\n'))
process.stdout.write(JSON.stringify({ status: 'Passed', ...summary, json: relative(`${outputBase}.json`), markdown: relative(`${outputBase}.md`), scriptSha256: result.scriptSha256 }) + '\n')
