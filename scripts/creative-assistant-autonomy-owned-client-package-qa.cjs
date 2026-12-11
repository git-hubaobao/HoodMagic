'use strict'

// The parent owns the running packaged App. This helper creates exactly one
// explicit, independent UI grant for the final revocation scenario. It never
// uses that new client to inspect another client's original unknown operation.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const { DatabaseSync } = require('node:sqlite')
const native = require('./creative-native-tools-package-qa.cjs')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const root = path.resolve(__dirname, '..')
const evidenceRoot = path.join(root, 'output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16')
const rx = (zh, en) => new RegExp(`^(${zh}|${en})$`, 'u')
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const clone = value => JSON.parse(JSON.stringify(value))
const sha = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const sorted = (rows, key) => [...rows].sort((a, b) => a[key].localeCompare(b[key]))

function locations(t) {
  const profile = path.resolve(t.media.profile), output = path.resolve(t.output)
  for (const [base, target] of [[path.join(root, 'tmp/creative-runtime'), profile], [evidenceRoot, output]]) {
    const relative = path.relative(base, target)
    assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative), 'Use only the existing task-owned profile and execution evidence directory.')
  }
  return { profile, checkpoint: path.join(output, 'owned-client-package-checkpoint.jsonl'), database: path.join(profile, 'video-tool/generation-storage/generation-runtime.sqlite') }
}

function durableFacts(t) {
  const { database } = locations(t), db = new DatabaseSync(database, { readOnly: true })
  try {
    db.exec('PRAGMA busy_timeout=2000')
    const sessions = db.prepare('SELECT id,project_id,revision,value_json FROM creative_session').all().map(row => {
      const value = JSON.parse(row.value_json)
      return { id: row.id, projectId: row.project_id, revision: row.revision, title: value.title, role: value.role, messages: value.messages?.length ?? 0 }
    })
    const unknownOperations = db.prepare('SELECT id,project_id,revision,value_json FROM creative_operation').all().flatMap(row => {
      const value = JSON.parse(row.value_json)
      if (!['reconciliation_required', 'unknown'].includes(value.phase) && value.effect !== 'unknown' && value.state !== 'unknown') return []
      return [{ id: row.id, projectId: row.project_id, revision: row.revision, phase: value.phase, sessionId: value.sessionId ?? value.scope?.sessionId, valueSha256: sha(value) }]
    })
    return { database, sessions: sorted(sessions, 'id'), unknownOperations: sorted(unknownOperations, 'id') }
  } finally { db.close() }
}

function requireListening(status) {
  assert.equal(status.enabled, true, 'Reuse an already enabled endpoint; this helper never configures it.')
  assert.equal(status.listening, true, 'Reuse the existing listening endpoint.')
  const url = new URL(status.endpoint)
  assert.equal(url.protocol, 'http:'); assert.equal(url.hostname, '127.0.0.1'); assert.equal(url.pathname, '/mcp')
}

async function observe(t, projectIds) {
  const status = (await t.api({ type: 'localMcpStatus' })).result
  const gates = await Promise.all(projectIds.map(async projectId => ({ projectId, values: (await t.api({ type: 'effectGates', projectId, includeResolved: true })).result })))
  return { status: clone(status), facts: durableFacts(t), gates }
}

function append(t, state, stage, detail = {}) {
  Object.assign(state, detail, { stage, recordedAt: new Date().toISOString() })
  fs.appendFileSync(locations(t).checkpoint, JSON.stringify(state) + '\n', 'utf8')
  t.save()
}

function verifyOnlyOneGrant(state, after, connected = false) {
  const before = state.before
  requireListening(after.status)
  for (const key of ['enabled', 'listening', 'revision', 'port', 'endpoint', 'authentication', 'protocolVersion']) assert.deepEqual(after.status[key], before.status[key], 'The existing endpoint configuration stays unchanged: ' + key)
  const oldClientIds = new Set(before.status.clients.map(row => row.clientId)), added = after.status.clients.filter(row => !oldClientIds.has(row.clientId))
  assert.equal(added.length, 1, 'Exactly one new client grant is permitted.')
  assert.equal(after.status.clients.length, before.status.clients.length + 1)
  assert.deepEqual(sorted(after.status.clients.filter(row => oldClientIds.has(row.clientId)), 'clientId'), sorted(before.status.clients, 'clientId'), 'Every previous grant, revision, revoked flag and connection count stays unchanged.')
  const client = added[0]
  assert.equal(client.name, state.name); assert.equal(client.projectId, state.projectId); assert.equal(client.revoked, false)
  const oldSessionIds = new Set(before.facts.sessions.map(row => row.id)), newSessions = after.facts.sessions.filter(row => !oldSessionIds.has(row.id))
  assert.equal(newSessions.length, 1, 'Exactly one independent new conversation is permitted.')
  assert.equal(after.facts.sessions.length, before.facts.sessions.length + 1)
  assert(before.facts.sessions.every(row => after.facts.sessions.some(current => current.id === row.id)), 'No previous conversation can be removed.')
  assert.equal(newSessions[0].id, client.sessionId); assert.equal(newSessions[0].projectId, state.projectId)
  assert.equal(newSessions[0].title, 'MCP · ' + state.name); assert.equal(newSessions[0].role, 'primary'); assert.equal(newSessions[0].messages, 0)
  assert.notEqual(client.sessionId, state.identitySessionId)
  assert(!oldSessionIds.has(client.sessionId) && !oldClientIds.has(client.clientId), 'The grant and session must be new identities.')
  assert.deepEqual(after.facts.unknownOperations, before.facts.unknownOperations, 'Every existing unknown operation keeps its original row identity, revision and complete value hash.')
  assert.deepEqual(after.gates, before.gates, 'Creating and connecting an independent grant cannot clear, rewrite or add an unknown gate.')
  if (connected) assert.equal(client.connectedSessions, 1, 'The new grant has exactly one real SDK connection.')
  return client
}

async function inspect(t) {
  const { checkpoint, profile } = locations(t)
  assert(fs.existsSync(checkpoint), 'Inspect only the saved original grant attempt.')
  const lines = fs.readFileSync(checkpoint, 'utf8').trim().split(/\r?\n/u).filter(Boolean)
  assert(lines.length, 'An empty reserved checkpoint still forbids a replacement create attempt.')
  const state = JSON.parse(lines.at(-1))
  assert.equal(state.profile, profile)
  const observation = await observe(t, state.projectIds)
  const result = { status: 'Passed', scope: 'read-only-original-owned-client-attempt', creationStatus: state.status, checkpoint,
    name: state.name, projectId: state.projectId, createAttempted: !!state.createAttempted, binding: state.binding,
    currentNamedGrants: observation.status.clients.filter(row => row.name === state.name), observation,
    currentInMemoryConnectionOwned: !!t.client && t.mcp?.binding?.clientId === state.binding?.clientId,
    credentialRecovered: false, clientCreated: false, sdkConnected: false, oldUnknownSdkReads: 0,
    boundary: 'Public owning-App status/gates and read-only task-profile SQLite only. No create, credential recovery, reconnect, tool invocation or replacement identity.' }
  append(t, state, 'read-only-original-observation', { lastReadOnlyObservation: result })
  return result
}

async function run(t) {
  const files = locations(t)
  if (fs.existsSync(files.checkpoint)) return inspect(t)
  const identity = t.identity ?? t.report.identity
  assert(identity?.projectId && identity.sessionId, 'Use the current actual test project and human conversation.')
  const snapshot = await t.s.snapshot(), project = snapshot.projects.find(row => row.id === identity.projectId)
  assert(project?.value.lifecycle === 'active' && typeof project.value.title === 'string', 'Read the exact active current project title from Main.')
  const initial = (await t.api({ type: 'localMcpStatus' })).result
  requireListening(initial)
  const projectIds = [...new Set([identity.projectId, ...snapshot.projects.map(row => row.id), ...initial.clients.map(row => row.projectId)])].sort()
  const before = await observe(t, projectIds), suffix = randomUUID(), name = 'R2 final revocation independent ' + suffix
  assert(!before.status.clients.some(row => row.name === name))
  const state = { schemaVersion: 1, status: 'Unrun', profile: files.profile, packageIdentity: clone(t.report.packageIdentity),
    projectId: project.id, projectTitle: project.value.title, identitySessionId: identity.sessionId, projectIds, name, before,
    createAttempted: false, createClickCount: 0, connectAttempted: false, oldUnknownSdkReads: 0,
    tokenSavedToEvidence: false, modelRequestsBefore: await t.s.modelRequestCount(),
    boundary: 'One explicit UI-created independent local grant and conversation for the final revocation scenario. Existing endpoint, grants, unknown operations and gates stay unchanged. Token stays only in caller memory. No original unknown read with another client, paid model, provider, OAuth, cloud upload or private configuration.' }
  fs.closeSync(fs.openSync(files.checkpoint, 'wx'))
  append(t, state, 'attempt-created-before-settings-or-create')
  let token
  await t.check('M03-P-new-independent-owned-client-for-final-revocation', async () => {
    try {
      await native.openSettings(t, 'extensions')
      const p = t.s.page, region = p.locator('.creative-local-native-mcp'), credential = region.locator('.creative-native-mcp-credential')
      await region.locator('[data-native-mcp-state=listening]').waitFor()
      assert.equal(await credential.count(), 0, 'Do not adopt any earlier credential display.')
      const nameInput = region.getByRole('textbox', { name: rx('客户端名称', 'Client name'), exact: true })
      if (!await nameInput.isVisible()) await t.s.click(region.locator('summary').filter({ hasText: rx('客户端授权', 'Client grants') }), 'open actual local client grants')
      await nameInput.fill(name)
      await t.s.click(button(region, rx('所属项目', 'Bound project')), 'choose the actual existing owning project')
      const choice = p.locator(`[role="option"][data-value="${project.id}"]`)
      await choice.waitFor({ state: 'visible' }); assert.equal((await choice.innerText()).trim(), project.value.title)
      await t.s.click(choice, 'select exact Main project ID with its real title'); await p.keyboard.press('Escape')
      append(t, state, 'before-one-actual-create-click', { createAttempted: true, createClickCount: 1 })
      await t.s.click(button(region, rx('创建客户端及独立会话', 'Create client and independent conversation')), 'create this one independent grant and conversation once')
      await credential.locator('input[type=password]').waitFor({ state: 'visible' })
      assert((await credential.locator('strong').innerText()).includes(name), 'Read only this exact newly named credential.')
      token = await credential.locator('input[type=password]').inputValue()
      assert(token.length > 32, 'The exact newly created credential must be present in memory.')
      const admitted = await waitFor(async () => {
        const observed = await observe(t, projectIds)
        return observed.status.clients.some(row => row.name === name) && observed.facts.sessions.some(row => row.title === 'MCP · ' + name) && observed
      }, 'one actual Main grant and independent conversation', 20000)
      const binding = verifyOnlyOneGrant(state, admitted)
      assert(token.startsWith(binding.clientId + '.'), 'The in-memory token belongs to the exact new binding.')
      t.mcp = { token, endpoint: admitted.status.endpoint, binding: clone(binding) }
      append(t, state, 'original-new-binding-admitted-token-kept-in-memory', { binding: clone(binding), admitted })
      await t.s.click(button(region, rx('收起凭据', 'Dismiss credential')), 'dismiss the new credential before any screenshot')
      await credential.waitFor({ state: 'hidden' })
      await t.capture('r2-owned-client-dismissed-' + suffix)
      await native.closeSettings(t)
      append(t, state, 'before-one-sdk-connect', { connectAttempted: true })
      await native.connect(t)
      const connected = await waitFor(async () => {
        const observed = await observe(t, projectIds)
        return observed.status.clients.find(row => row.clientId === binding.clientId)?.connectedSessions === 1 && observed
      }, 'one real SDK connection belonging only to the new grant', 15000)
      verifyOnlyOneGrant(state, connected, true)
      assert.deepEqual(t.client.getServerCapabilities(), { tools: {}, resources: {}, prompts: {} })
      assert.equal(await t.s.modelRequestCount(), state.modelRequestsBefore, 'Grant creation and SDK initialization cannot request a model.')
      const proof = { status: 'Passed', scope: 'new-independent-client-for-final-revocation-only', name, binding: clone(binding), checkpoint: files.checkpoint,
        actualProjectTitle: project.value.title, addedClients: 1, addedConversations: 1, createClickCount: 1, sdkConnectCount: 1,
        oldClientsUnchanged: true, oldUnknownOperationsUnchanged: true, oldUnknownGatesUnchanged: true, oldUnknownSdkReads: 0,
        tokenSavedToEvidence: false, protocol: clone(t.protocol), endpoint: connected.status.endpoint, modelRequests: 0, boundary: state.boundary }
      append(t, state, 'new-independent-sdk-client-ready-for-final-revocation', { status: 'Passed', connected, proof })
      t.report.ownedIndependentRevocationClient = proof; t.save(); return proof
    } catch (error) {
      const detail = String(error.stack ?? error), safeError = token ? detail.split(token).join('[in-memory credential redacted]') : detail
      append(t, state, 'failed-original-attempt-retained-inspect-only', { status: 'Failed', error: safeError })
      throw new Error(safeError)
    }
  })
  return t
}

module.exports = { run, inspect }
