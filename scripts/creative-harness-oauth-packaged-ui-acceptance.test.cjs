'use strict'

// Offline helper boundary checks only. No App, model, issuer or user profile is opened.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { createOAuthPackagedFixture, assertOAuthSafe, assertAuthorizationUrl } = require('./creative-harness-oauth-packaged-ui-acceptance.cjs')
const root = path.resolve(__dirname, '..')
const origin = 'http://127.0.0.1:46001'
async function fixture() {
  fs.mkdirSync(path.join(root, 'tmp'), { recursive: true })
  const temporary = fs.mkdtempSync(path.join(root, 'tmp/creative-oauth-helper-'))
  const output = path.join(root, 'output/creative-harness/oauth-helper-selftest', path.basename(temporary))
  fs.mkdirSync(output, { recursive: true })
  const fixtureFile = path.join(temporary, 'provider-chain.json')
  fs.writeFileSync(fixtureFile, JSON.stringify({ routes: [{ host: 'preserved.invalid', path: '/keep', method: 'GET' }], mcpLoopbackUrls: ['http://127.0.0.1:46002/mcp'], mcpOAuthLoopbackOrigins: [origin] }))
  const oauth = await createOAuthPackagedFixture({ temporary, output, fixtureFile }, { fixture: { origins: [origin], close() {} } })
  return { oauth, fixtureFile }
}
const context = (oauth, overrides = {}) => {
  const installationId = 'mcp-synthetic-exact-oauth-installation'
  const namespace = createHash('sha256').update(installationId).digest('hex').slice(0, 16)
  const name = 'ext_' + namespace + '_000000000000_fixture_echo'
  oauth.configureInstallation(installationId)
  return { body: {}, userText: oauth.marker + ' BEFORE_RESTART', tools: [{ function: { name } }, { function: { name: 'ext_sibling_000000000000_fixture_echo' } }, { function: { name: 'project_document' } }], messages: [{ role: 'user', content: oauth.marker }], call: (tool, args) => ({ tool, args }), ...overrides, expectedTool: name }
}

test('adds a deduplicated explicit OAuth issuer while preserving prior routes and exact MCP endpoints', async () => {
  const { oauth, fixtureFile } = await fixture(), stored = JSON.parse(fs.readFileSync(fixtureFile, 'utf8'))
  assert.deepEqual(stored.mcpOAuthLoopbackOrigins, [origin])
  assert.deepEqual(stored.mcpLoopbackUrls, ['http://127.0.0.1:46002/mcp'])
  assert.deepEqual(stored.routes, [{ host: 'preserved.invalid', path: '/keep', method: 'GET' }])
  assertOAuthSafe(stored, 'prelaunch fixture'); assert(oauth.output.startsWith(path.join(root, 'output/creative-harness')))
})
test('only handles the explicit OAuth marker and chooses the exact installation namespace', async () => {
  const { oauth } = await fixture(), input = context(oauth)
  assert.equal(await oauth.selectCalls({ ...input, userText: 'unrelated parent case' }), undefined)
  const calls = await oauth.selectCalls(input)
  assert.equal(calls.length, 1); assert.equal(calls[0].tool, input.expectedTool)
  assert(calls[0].args.value.includes(oauth.marker)); assert(!calls[0].tool.includes('sibling'))
})
test('requires actual emitted MCP and document calls before marking a native turn complete', async () => {
  const { oauth } = await fixture(), input = context(oauth)
  const first = await oauth.selectCalls(input); assert.equal(oauth.observed.turns.length, 0)
  const messages = [...input.messages, { role: 'assistant', tool_calls: [{ function: { name: first[0].tool } }] }]
  const second = await oauth.selectCalls({ ...input, messages })
  assert.equal(second[0].tool, 'project_document'); assert.equal(oauth.observed.turns.length, 0)
  messages.push({ role: 'assistant', tool_calls: [{ function: { name: 'project_document' } }] })
  assert.deepEqual(await oauth.selectCalls({ ...input, messages }), [])
  assert.equal(oauth.observed.turns.length, 1)
})
test('after-restart Responses selection ignores calls belonging to the earlier user turn', async () => {
  const { oauth } = await fixture(), input = context(oauth)
  const body = { input: [{ role: 'user', content: 'historical turn' }, { type: 'function_call', name: input.expectedTool }, { type: 'function_call', name: 'project_document' }, { role: 'user', content: oauth.marker + ' AFTER_RESTART' }] }
  const calls = await oauth.selectCalls({ ...input, body, userText: oauth.marker + ' AFTER_RESTART' })
  assert.equal(calls[0].tool, input.expectedTool)
  body.input.push({ type: 'function_call', name: input.expectedTool })
  const next = await oauth.selectCalls({ ...input, body, userText: oauth.marker + ' AFTER_RESTART' })
  assert.equal(next[0].tool, 'project_document'); assert.equal(next[0].args.title, oauth.documentTitle('after-restart'))
})
test('secret guard rejects OAuth token/client/code values and credential fields without recording them', () => {
  for (const secret of ['synthetic-oauth-access-test', 'synthetic-oauth-refresh-test', 'synthetic-oauth-client-test', 'synthetic-oauth-code-test', '{"access_token":"hidden"}', '{"refresh_token":"hidden"}', '{"client_secret":"hidden"}', '{"code_verifier":"hidden"}']) assert.throws(() => assertOAuthSafe(secret, 'synthetic-public-output'), /contains/)
  assert.doesNotThrow(() => assertOAuthSafe({ oauth: { state: 'connected', credentialConfigured: true }, authMode: 'oauth', encrypted: true }, 'public status'))
})
test('local browser handoff refuses remote origins, wrong paths, userinfo and fragments', () => {
  assert.equal(assertAuthorizationUrl(origin + '/authorize?state=synthetic-test', origin).origin, origin)
  for (const url of ['https://example.com/authorize', origin + '/token', origin.replace('http://', 'http://test:secret@') + '/authorize', origin + '/authorize#fragment']) assert.throws(() => assertAuthorizationUrl(url, origin))
})
