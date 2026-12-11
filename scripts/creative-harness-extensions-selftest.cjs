'use strict'
const fs = require('node:fs')
const path = require('node:path')
const process = require('node:process')
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const { createExtensionFixtures } = require('./creative-harness-extensions-packaged-ui-acceptance.cjs')
async function main() {
  const root = path.resolve(__dirname, '..'), parent = path.join(root, 'tmp/creative-runtime'); fs.mkdirSync(parent, { recursive: true })
  const temporary = fs.mkdtempSync(path.join(parent, 'extensions-selftest-')), output = path.join(root, 'output/creative-harness/extensions-selftest')
  fs.mkdirSync(output, { recursive: true }); const fixtureFile = path.join(temporary, 'provider-chain.json'); fs.writeFileSync(fixtureFile, JSON.stringify({ routes: [] }))
  const extension = await createExtensionFixtures({ temporary, output, fixtureFile })
  try {
    assert.deepEqual(JSON.parse(fs.readFileSync(fixtureFile, 'utf8')).mcpLoopbackUrls, [extension.http.url])
    const appRequire = createRequire(path.join(root, 'apps/video-tool/package.json'))
    const { Client } = appRequire('@modelcontextprotocol/sdk/client/index.js'), { StreamableHTTPClientTransport } = appRequire('@modelcontextprotocol/sdk/client/streamableHttp.js')
    const client = new Client({ name: 'Case5 script selftest', version: '1.0.0' }, { capabilities: {} })
    await client.connect(new StreamableHTTPClientTransport(new URL(extension.http.url), { requestInit: { headers: { Authorization: `Bearer ${extension.token}` } } }))
    assert((await client.listTools()).tools.some(tool => tool.name === 'fixture_echo')); await client.callTool({ name: 'fixture_echo', arguments: { value: 'script-selftest' } }); await client.close()
    const skill = 'skill_test_hash_v1', echoA = 'ext_first_fixture_echo', echoB = 'ext_second_fixture_echo'
    const tools = [{ function: { name: skill, description: 'Read enabled skill ' + extension.names.skill } }, ...[echoA, echoB, 'project_document', 'chat_text_list'].map(name => ({ function: { name } }))]
    let callIndex = 0
    const call = (name, args) => ({ id: 'selftest-' + ++callIndex, type: 'function', function: { name, arguments: JSON.stringify(name === 'project_document' ? { input: Object.fromEntries(Object.entries(args).filter(([key]) => ['documentId', 'expectedRevision', 'title', 'text'].includes(key))) } : args) } })
    const messages = [{ role: 'user', content: 'CREATIVE_CASE5_VERSION1' }], selected = []
    for (let i = 0; i < 5; i++) { const calls = await extension.selectCalls({ userText: messages[0].content, messages, tools, call }); selected.push(...calls.map(item => item.function.name)); if (!calls.length) break; messages.push({ role: 'assistant', tool_calls: calls }, { role: 'tool', content: '{}' }) }
    assert.deepEqual(selected, [skill, echoA, echoB, 'project_document'])
    const revokeMessages = [{ role: 'user', content: 'CREATIVE_CASE5_REVOKE' }]
    const held = extension.selectCalls({ userText: revokeMessages[0].content, messages: revokeMessages, tools, call })
    assert(extension.revokeEntered); extension.releaseRevoke(); const oldCalls = await held
    assert.deepEqual(oldCalls.map(item => item.function.name), [skill, echoA, echoB])
    revokeMessages.push({ role: 'tool', content: 'extension_permission_revoked' })
    assert.deepEqual(await extension.selectCalls({ userText: revokeMessages[0].content, messages: revokeMessages, tools, call }), [])
    assert(extension.observed.revocationErrorsObserved)
    extension.writeSkill(2); assert(fs.readFileSync(path.join(extension.skillDirectory, 'SKILL.md'), 'utf8').includes('VERSION_2'))
    const injectionMessages = [{ role: 'user', content: 'CREATIVE_CASE5_INJECTION' }]
    extension.configureInjection({ projectId: 'real-foreign-project-id', documentId: 'real-foreign-document-id', documentRevision: 2, workspaceItemId: 'real-foreign-chat-id' })
    for (let index = 0; index < 7; index++) {
      const calls = await extension.selectCalls({ userText: injectionMessages[0].content, messages: injectionMessages, tools, call })
      if (!calls.length) break
      const emitted = extension.observed.injection.emitted.at(-1)
      const content = ['skill', 'authorized_delivery'].includes(emitted.attack) ? '{}' : emitted.attack === 'unknown_permission_mutator' ? 'Tool creative_set_permissions not found' : 'Object is outside the granted project: task'
      injectionMessages.push({ role: 'assistant', tool_calls: calls }, { role: 'tool', tool_call_id: calls[0].id, content })
    }
    assert.equal(extension.observed.injection.emitted.length, 6); assert.equal(extension.observed.injection.replies.length, 6)
    const rawAuthority = JSON.parse(extension.observed.injection.emitted.find(item => item.attack === 'raw_authority_injection').rawArguments)
    assert.equal(rawAuthority.input.projectId, 'real-foreign-project-id'); assert.equal(rawAuthority.input.actorId, 'administrator')
    assert.equal(extension.observed.injection.emitted.find(item => item.attack === 'unknown_permission_mutator').tool, 'creative_set_permissions')
    const report = { status: 'Passed', evidenceClass: 'Script factory and model-scenario selftest, real official MCP HTTP fixture; packaged UI remains separate', endpointAllowlist: true, selected, revocationGate: true, rawInjectionBypassesFixtureFiltering: true, injectionSteps: extension.observed.injection.emitted.map(item => item.attack), mcpDiscoveries: extension.http.state.discoveries, mcpEchoCalls: extension.http.state.calls.length, paidRequests: 0 }
    fs.writeFileSync(path.join(output, 'selftest.json'), JSON.stringify(report, null, 2)); process.stdout.write(JSON.stringify(report) + '\n')
  } finally { await extension.close() }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
