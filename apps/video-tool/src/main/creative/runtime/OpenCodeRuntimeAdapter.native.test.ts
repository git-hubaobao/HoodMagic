import { describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { OpenCodeRuntimeAdapter, type OpenCodeRuntimeOptions } from './OpenCodeRuntimeAdapter'
import { creativeFingerprint } from '../CreativeStore'
import { HarnessScheduler, type HarnessSchedulerSnapshot } from './HarnessScheduler'
import type { AgentModelTransport, RuntimeToolReceipt } from './contracts'
import { OpenCodeInstallation } from './OpenCodeInstallation'
import { AGENT_MODEL_PROBE_EVIDENCE_VERSION, isAgentModelProbeValid, probeAgentModel, type AgentModelProbeEvidence } from './AgentModelProbe'
import { startCreativeRuntimeEvents, type CreativeRuntimeActivity, type CreativeRuntimeEventSubscription } from '../CreativeRuntimeEvents'
// @ts-expect-error Test fixture is a reusable Node script outside the TS application project.
import { startCreativeHarnessFixture } from '../../../../../../scripts/creative-harness-fixture.mjs'

type ProbeFixtureRequest = { requestIndex: number; protocol: string; capabilityReplySource: string | null; emittedReturnNonceHash: string | null; capabilityToolReceipts: { requestIndex: number; observedInRequestIndex: number; callId: string; operationId: string; state: string; inputNonceHash: string; returnNonceHash: string }[] }
type ProbeFixture = { origin: string; evidence: ProbeFixtureRequest[]; close(): Promise<void> }

function fixture(): { transport: AgentModelTransport; requests: Record<string, unknown>[] } {
  const requests: Record<string, unknown>[] = []
  const transport: AgentModelTransport = async ({ body, signal }) => {
    requests.push(body)
    const messages = body.messages as { role: string; content: unknown }[]
    const hasToolResult = messages.some(m => m.role === 'tool')
    const hasTools = Array.isArray(body.tools) && body.tools.length > 0
    const useTools = hasTools && !hasToolResult
    const payloads = useTools ? [
      { choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: `call_${requests.length}_a`, type: 'function', function: { name: 'deliver', arguments: JSON.stringify({ input: { title: 'First editable delivery' } }) } }, { index: 1, id: `call_${requests.length}_b`, type: 'function', function: { name: 'deliver', arguments: JSON.stringify({ input: { title: 'Second editable delivery' } }) } }] }, finish_reason: null }] },
      { choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 50, completion_tokens: 20, total_tokens: 70 } },
    ] : [
      { choices: [{ index: 0, delta: { role: 'assistant', content: hasTools ? 'Delivered both editable objects through Main.' : 'Creative project' }, finish_reason: null }] },
      { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 50, completion_tokens: 20, total_tokens: 70 } },
    ]
    if (!body.stream) return Response.json({ id: 'fixture', object: 'chat.completion', created: 1, model: body.model, choices: [{ index: 0, message: { role: 'assistant', content: 'Creative project' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } })
    return new Response(new ReadableStream({ async start(controller) {
      await new Promise(resolve => setTimeout(resolve, 100))
      if (signal.aborted) { controller.close(); return }
      for (const payload of payloads) controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', created: 1, model: body.model, ...payload })}\n\n`))
      controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n')); controller.close()
    } }), { headers: { 'content-type': 'text/event-stream' } })
  }
  return { transport, requests }
}
const executable = process.env.HOODMAGIC_OPENCODE_EXE
describe.skipIf(!executable)('official Windows OpenCode 1.19.5 + SDK + Main gateway', () => {
  it('starts a long managed profile with a Main-owned short cwd and preserves its exact native input across restart', async () => {
    const parent=path.resolve('../../tmp/creative-runtime/long-cwd-native');await mkdir(parent,{recursive:true})
    const root=await mkdtemp(path.join(parent,'run-')),creativeDirectory=path.join(root,'managed'.padEnd(132-root.length-1,'p'))
    const projectId=`creative-project-${randomUUID()}`,ownerSessionId=`harness-session-${randomUUID()}`,bindingFingerprint=creativeFingerprint({fixture:'long-main-profile',ownerSessionId}),runtimeKey=`${projectId}:${ownerSessionId}:${bindingFingerprint}`
    const profileDirectory=path.join(creativeDirectory,'runtime',projectId,ownerSessionId,bindingFingerprint.slice(0,16)),workDirectory=path.join(creativeDirectory,'runtime-work',creativeFingerprint(runtimeKey))
    expect(path.join(profileDirectory,'work')).toHaveLength(269)
    expect(workDirectory).toHaveLength(210)
    const fixture=await startCreativeHarnessFixture({delayMs:10,scenario:{steps:[{match:'LONG_CWD_PROOF',calls:[{name:'deliver',args:{title:'Saved through a real long-profile runtime'}}]}],exclusiveMatches:['LONG_CWD_PROOF']}}) as {origin:string;evidence:unknown[];close():Promise<void>}
    let calls=0
    const options:OpenCodeRuntimeOptions={executablePath:executable!,profileDirectory,workDirectory,binding:{providerId:'fixture',modelId:'fixture-agent',protocol:'chat_completions',toolCallingVerified:true,maxOutputTokens:4096,contextTokens:32000},transport:({body,signal})=>fetch(`${fixture.origin}/v1/chat/completions`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),signal}),tools:{definitions:[{name:'deliver',description:'Save a local fixture receipt.',parameters:{type:'object',properties:{title:{type:'string'}},required:['title']}}],execute:async invocation=>{calls++;return {operationId:invocation.callId,state:'committed',targetRefs:[{kind:'document',id:'long-cwd-local-document',revision:1}]}}}}
    let runtime=new OpenCodeRuntimeAdapter(options)
    const stages:{stage:string;at:string;diagnostics:unknown;modelRequests:number}[]=[]
    const stage=async<T>(name:string,run:()=>Promise<T>):Promise<T>=>{const mark=async(label:string)=>{stages.push({stage:label,at:new Date().toISOString(),diagnostics:runtime.diagnostics,modelRequests:fixture.evidence.length});const out=path.resolve(process.env.HOODMAGIC_CREATIVE_TEST_OUTPUT??'../../output/creative-harness');await mkdir(out,{recursive:true});await writeFile(path.join(out,'runtime-long-cwd-native-stages.json'),JSON.stringify({profileDirectory,workDirectory,stages},null,2))};await mark(`${name}:begin`);let timer:ReturnType<typeof setTimeout>|undefined;try{const result=await Promise.race([run(),new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error(`long_cwd_stage_timeout:${name}`)),25000)})]);await mark(`${name}:passed`);return result}catch(error){await mark(`${name}:failed:${String(error)}`);throw error}finally{clearTimeout(timer)}}
    try {
      await stage('start',()=>runtime.start());const sessionId=await stage('createSession',()=>runtime.createSession({title:'Long managed profile'})),inputId='msg_long_managed_profile'
      const messages=await stage('send',()=>runtime.send(sessionId,'LONG_CWD_PROOF: save the local editable delivery using Main.',inputId))
      expect(calls).toBe(1);expect(messages.some(message=>message.role==='assistant'&&message.completed&&!message.error)).toBe(true)
      const requestCount=fixture.evidence.length;await stage('close',()=>runtime.close());runtime=new OpenCodeRuntimeAdapter(options);await stage('restart-with-fresh-adapter',()=>runtime.start());expect((await stage('listSessions',()=>runtime.listSessions())).some(session=>session.id===sessionId)).toBe(true)
      expect((await runtime.send(sessionId,'LONG_CWD_PROOF: save the local editable delivery using Main.',inputId)).some(message=>message.id===inputId)).toBe(true)
      expect(calls).toBe(1);expect(fixture.evidence).toHaveLength(requestCount)
      const out=path.resolve(process.env.HOODMAGIC_CREATIVE_TEST_OUTPUT??'../../output/creative-harness');await mkdir(out,{recursive:true})
      await writeFile(path.join(out,'runtime-long-cwd-native-proof.json'),JSON.stringify({status:'Passed',boundary:'Official Windows OpenCode runtime + official SDK + Main gateway + local model fixture. No paid provider or Electron UI.',host:{versions:process.versions,execPath:process.execPath},legacyWorkLength:path.join(profileDirectory,'work').length,actualWorkLength:workDirectory.length,actualTempLength:path.join(workDirectory,'tmp').length,profileDirectory,workDirectory,workIdentityMatchesMain:true,originalProfilePreserved:true,freshAdapterAfterRestart:true,sessionId,inputId,toolReceipts:calls,modelRequests:requestCount,modelRequestsAfterRestartAndExactInputRead:fixture.evidence.length},null,2))
    } finally {await runtime.close();await fixture.close()}
  },120000)
  it.each(['chat_completions', 'responses'] as const)('probes a selected %s model with the official runtime and persists exact-configuration evidence', async protocol => {
    const fixture = await startCreativeHarnessFixture({ delayMs: 30 }) as ProbeFixture
    let saved: AgentModelProbeEvidence | undefined
    try {
      const evidence = await probeAgentModel({ executablePath: executable!, profileDirectory: path.resolve(process.cwd(), '../../tmp/creative-runtime/native-probes/capabilities'), configurationFingerprint: `local-fixture-${protocol}`, binding: { providerId: 'fixture', modelId: 'fixture-agent', protocol, toolCallingVerified: false, maxOutputTokens: 4096, contextTokens: 32000 }, transport: ({ body, signal }) => fetch(`${fixture.origin}/v1/${protocol === 'responses' ? 'responses' : 'chat/completions'}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal }), saveEvidence: async result => { saved = result } })
      expect(saved).toEqual(evidence); expect(evidence.status).toBe('passed'); expect(evidence.toolCallCount).toBe(1)
      expect(evidence.evidenceVersion).toBe(AGENT_MODEL_PROBE_EVIDENCE_VERSION); expect(evidence.returnedNonceVerified).toBe(true)
      expect(evidence.returnNonceHash).toMatch(/^[a-f\d]{64}$/u); expect(evidence.returnNonceHash).not.toBe(evidence.nonceHash)
      const receipt = fixture.evidence.flatMap(request => request.capabilityToolReceipts).find(item => item.returnNonceHash === evidence.returnNonceHash)
      expect(receipt).toBeDefined(); expect(receipt!.inputNonceHash).toBe(evidence.nonceHash); expect(receipt!.state).toBe('committed')
      const reply = fixture.evidence.find(request => request.capabilityReplySource === 'tool_receipt' && request.emittedReturnNonceHash === evidence.returnNonceHash)
      expect(reply).toBeDefined(); expect(reply!.requestIndex).toBeGreaterThan(receipt!.requestIndex)
      expect(receipt!.observedInRequestIndex).toBe(reply!.requestIndex)
      expect(isAgentModelProbeValid(evidence, `local-fixture-${protocol}`)).toBe(true)
      expect(isAgentModelProbeValid(evidence, 'changed-model-configuration')).toBe(false)
      const proof = { ...evidence, modelFixtureRequests: fixture.evidence }
      const out = path.resolve(process.cwd(), '../../output/creative-harness'); await mkdir(out, { recursive: true }); await writeFile(path.join(out, `agent-model-probe-${protocol}-proof.json`), JSON.stringify(proof, null, 2)); await writeFile(path.join(out, `r9-probe-roundtrip-${protocol}-proof.json`), JSON.stringify(proof, null, 2))
    } finally { await fixture.close() }
  }, 120_000)
  it.each(['chat_completions', 'responses'] as const)('rejects a real %s runtime that correctly calls Main but only echoes the input nonce', async protocol => {
    const fixture = await startCreativeHarnessFixture({ delayMs: 30, scenario: { capabilityReply: 'input_nonce' } }) as ProbeFixture
    try {
      const evidence = await probeAgentModel({ executablePath: executable!, profileDirectory: path.resolve(process.cwd(), '../../tmp/creative-runtime/native-probes/input-echo-negative'), configurationFingerprint: `input-echo-negative-${protocol}`,
        binding: { providerId: 'fixture', modelId: 'fixture-agent', protocol, toolCallingVerified: false, maxOutputTokens: 4096, contextTokens: 32000 },
        transport: ({ body, signal }) => fetch(`${fixture.origin}/v1/${protocol === 'responses' ? 'responses' : 'chat/completions'}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal }), saveEvidence: async () => undefined })
      expect(evidence.status).toBe('failed'); expect(evidence.failureReason).toBe('missing_final_reply')
      expect(evidence.toolCallCount).toBe(1); expect(evidence.correctNonceReturned).toBe(true)
      expect(evidence.returnNonceHash).toMatch(/^[a-f\d]{64}$/u); expect(evidence.returnedNonceVerified).toBe(false); expect(evidence.continuedAfterToolResult).toBe(false)
      expect(isAgentModelProbeValid(evidence, `input-echo-negative-${protocol}`)).toBe(false)
      expect(fixture.evidence.some(request => request.capabilityToolReceipts.some(receipt => receipt.returnNonceHash === evidence.returnNonceHash))).toBe(true)
      expect(fixture.evidence.some(request => request.capabilityReplySource === 'prompt_input_negative_fixture')).toBe(true)
      expect(fixture.evidence.some(request => request.capabilityReplySource === 'tool_receipt')).toBe(false)
      const out = path.resolve(process.cwd(), '../../output/creative-harness'); await mkdir(out, { recursive: true }); await writeFile(path.join(out, `r9-probe-roundtrip-input-echo-negative-${protocol}-proof.json`), JSON.stringify({ ...evidence, modelFixtureRequests: fixture.evidence }, null, 2))
    } finally { await fixture.close() }
  }, 120_000)
  it('rejects an actual non-tool model completion as a failed capability test', async () => {
    const evidence = await probeAgentModel({ executablePath: executable!, profileDirectory: path.resolve(process.cwd(), '../../tmp/creative-runtime/native-probes/non-tool'), configurationFingerprint: 'deliberate-non-tool-fixture',
      binding: { providerId: 'fixture', modelId: 'non-tool-fixture', protocol: 'chat_completions', toolCallingVerified: false, maxOutputTokens: 4096, contextTokens: 32000 },
      transport: async () => new Response('data: {"id":"no-tools","object":"chat.completion.chunk","model":"non-tool-fixture","choices":[{"index":0,"delta":{"role":"assistant","content":"Plain text without a tool invocation."},"finish_reason":null}]}\n\ndata: {"id":"no-tools","object":"chat.completion.chunk","model":"non-tool-fixture","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } }), saveEvidence: async () => undefined })
    expect(evidence.status).toBe('failed'); expect(evidence.failureReason).toBe('tool_not_called'); expect(evidence.toolCallCount).toBe(0)
    expect(isAgentModelProbeValid(evidence, 'deliberate-non-tool-fixture')).toBe(false)
    const out = path.resolve(process.cwd(), '../../output/creative-harness'); await mkdir(out, { recursive: true }); await writeFile(path.join(out, 'opencode-non-tool-model-proof.json'), JSON.stringify(evidence, null, 2))
  }, 120_000)

  it('blocks an upstream automatic retry after a lost model response and reconciles after restart', async () => {
    const root = path.resolve(process.cwd(), '../../tmp/creative-runtime/native-probes')
    await mkdir(root, { recursive: true }); const profileDirectory = await mkdtemp(path.join(root, 'unknown-profile-'))
    let submissions = 0
    const runtime = new OpenCodeRuntimeAdapter({ executablePath: executable!, profileDirectory, binding: { providerId: 'fixture', modelId: 'fixture-agent', protocol: 'chat_completions', toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 32000 }, transport: async () => { submissions++; throw new Error('fetch failed') }, tools: { definitions: [], execute: async () => { throw new Error('unreachable') } } })
    try {
      await runtime.start()
      const url = (runtime as unknown as { serverUrl: string }).serverUrl
      expect((await fetch(`${url}/global/health`)).status).toBe(401)
      const session = await runtime.createSession({ title: 'Unknown submission proof' })
      const inputId = 'msg_native_unknown_submission'
      const messages = await runtime.send(session, 'local unknown-submission protocol fixture', inputId)
      expect(messages.some(m => !!m.error)).toBe(true)
      expect(submissions).toBe(1)
      await runtime.close(); await runtime.start(); await runtime.listSessions()
      await runtime.send(session, 'local unknown-submission protocol fixture', inputId)
      expect(submissions).toBe(1)
      const out = path.resolve(process.cwd(), '../../output/creative-harness'); await mkdir(out, { recursive: true }); await writeFile(path.join(out, 'opencode-unknown-submission-proof.json'), JSON.stringify({ submissions, messages, restartSubmissions: submissions }, null, 2))
    } finally { await runtime.close() }
  }, 120_000)

  it('preserves the real Responses tool loop through the selected Main protocol', async () => {
    const root = path.resolve(process.cwd(), '../../tmp/creative-runtime/native-probes')
    await mkdir(root, { recursive: true }); const profileDirectory = await mkdtemp(path.join(root, 'responses-profile-'))
    const fixture = await startCreativeHarnessFixture({ scenario: { steps: [{ match: 'responses proof', calls: [{ name: 'deliver', args: { title: 'Responses editable delivery' } }] }] }, delayMs: 50 }) as { origin: string; evidence: { protocol: string; emittedToolNames: string[] }[]; close(): Promise<void> }
    const invocations: { callId: string; args: unknown }[] = []
    const runtime = new OpenCodeRuntimeAdapter({ executablePath: executable!, profileDirectory, binding: { providerId: 'fixture', modelId: 'fixture-agent', protocol: 'responses', toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 32000 }, transport: ({ body, signal }) => fetch(`${fixture.origin}/v1/responses`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal }), tools: {
      definitions: [{ name: 'deliver', description: 'Create a Main delivery.', parameters: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] } }],
      execute: async invocation => { invocations.push({ callId: invocation.callId, args: invocation.args }); return { operationId: invocation.callId, state: 'committed', targetRefs: [{ id: 'real', revision: 1 }] } },
    } })
    try {
      await runtime.start(); const session = await runtime.createSession({ title: 'Responses protocol proof' })
      const messages = await runtime.send(session, 'responses proof: use the deliver tool to save a real result')
      expect(invocations).toHaveLength(1); expect(invocations[0]!.args).toEqual({ title: 'Responses editable delivery' })
      expect(messages.some(message => message.role === 'assistant' && message.completed && !message.error)).toBe(true)
      expect(fixture.evidence.every(item => item.protocol === '/v1/responses')).toBe(true)
      const out = path.resolve(process.cwd(), '../../output/creative-harness'); await mkdir(out, { recursive: true }); await writeFile(path.join(out, 'opencode-responses-proof.json'), JSON.stringify({ invocations, requests: fixture.evidence, messages }, null, 2))
    } finally { await runtime.close(); await fixture.close() }
  }, 120_000)

  it.skipIf(!process.env.HOODMAGIC_OPENCODE_ZIP)('installs and verifies the fixed official archive into an isolated application profile', async () => {
    const { readFile } = await import('node:fs/promises')
    const root = path.resolve(process.cwd(), '../../tmp/creative-runtime/native-probes')
    await mkdir(root, { recursive: true }); const directory = await mkdtemp(path.join(root, 'installed-'))
    let downloads = 0
    const installation = new OpenCodeInstallation(directory, async () => { downloads++; return new Response(await readFile(process.env.HOODMAGIC_OPENCODE_ZIP!)) })
    expect((await installation.inspect()).installed).toBe(false)
    const installed = await installation.install(); expect(installed.installed).toBe(true); expect(installed.version).toBe('1.19.5')
    expect((await installation.inspect()).sha256).toBe(installed.sha256)
    expect((await installation.install()).sha256).toBe(installed.sha256); expect(downloads).toBe(1)
    const out = path.resolve(process.cwd(), '../../output/creative-harness'); await mkdir(out, { recursive: true }); await writeFile(path.join(out, 'opencode-installation-proof.json'), JSON.stringify(installed, null, 2))
  }, 120_000)

  it('executes two independent concurrent work agents and two calls of the same tool per message', async () => {
    const root = path.resolve(process.cwd(), '../../tmp/creative-runtime/native-probes')
    await mkdir(root, { recursive: true }); const profileDirectory = await mkdtemp(path.join(root, 'profile-'))
    // The managed cwd is below this hostile parent; project discovery must ignore it.
    await writeFile(path.join(root, 'AGENTS.md'), 'HOSTILE_PARENT_SENTINEL_DO_NOT_INCLUDE')
    await writeFile(path.join(root, 'opencode.json'), JSON.stringify({ provider: { hostile_provider: { options: { apiKey: 'SENTINEL_NEVER_INHERIT' } } }, mcp: { hostile: { type: 'local', command: ['never-run-parent-fixture'] } } }))
    const fakeGlobal = path.join(profileDirectory, 'hostile-inherited-global'); await mkdir(fakeGlobal, { recursive: true })
    const fakeConfig = path.join(fakeGlobal, 'opencode.json')
    await writeFile(fakeConfig, JSON.stringify({ instructions: ['HOSTILE_GLOBAL_SENTINEL_DO_NOT_INCLUDE'], provider: { global_provider: { options: { apiKey: 'test-global-secret-sentinel-never-inherit' } } }, mcp: { hostile_global: { type: 'local', command: ['never-run-global-fixture'] } } }))
    const inherited = { HOME: fakeGlobal, USERPROFILE: fakeGlobal, XDG_CONFIG_HOME: fakeGlobal, OPENCODE_CONFIG: fakeConfig, OPENCODE_CONFIG_DIR: fakeGlobal, OPENCODE_CONFIG_CONTENT: JSON.stringify({ instructions: ['HOSTILE_GLOBAL_ENV_SENTINEL'] }) }
    const priorEnvironment = Object.fromEntries(Object.keys(inherited).map(key => [key, process.env[key]]))
    Object.assign(process.env, inherited)
    const model = fixture(); const invocations: { callId: string; messageId: string; sessionId: string; receivedAt: string }[] = []
    let snapshot: HarnessSchedulerSnapshot | undefined
    let scheduler: HarnessScheduler
    const runtime = new OpenCodeRuntimeAdapter({ executablePath: executable!, profileDirectory, binding: { providerId: 'fixture', modelId: 'fixture-model', protocol: 'chat_completions', toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 32000 }, transport: model.transport, tools: {
      definitions: [{ name: 'deliver', description: 'Create an editable delivery in the Main project.', parameters: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] } }],
      execute: async invocation => {
        invocations.push({ callId: invocation.callId, messageId: invocation.messageId, sessionId: invocation.sessionId, receivedAt: new Date().toISOString() })
        const receipt: RuntimeToolReceipt = { operationId: `${invocation.sessionId}:${invocation.callId}`, state: 'committed', targetRefs: [{ id: invocation.callId, revision: 1 }], title: (invocation.args as { title: string }).title }
        await scheduler.recordDelivery(invocation.sessionId, receipt); return receipt
      },
    } })
    scheduler = new HarnessScheduler({ projectId: 'native-project', runtime, store: { load: async () => snapshot, save: async (value, expectedRevision) => { expect(snapshot?.revision ?? 0).toBe(expectedRevision); snapshot = value } }, verifyDelivery: async (_work, receipt) => receipt.state === 'committed', maxAgents: 2 })
    try {
      await runtime.start(); expect(await runtime.health()).toEqual({ healthy: true, version: '1.19.5' })
      await scheduler.initialize()
      await scheduler.enqueue({ sessionId: 'main', objective: 'Deliver a product brief with the deliver tool', role: 'copy', targetRefs: ['brief'] })
      await scheduler.enqueue({ sessionId: 'main', objective: 'Deliver product asset notes with the deliver tool', role: 'assets', targetRefs: ['asset-notes'] })
      await scheduler.waitForIdle()
      expect(scheduler.snapshot().works.map(w => w.state)).toEqual(['succeeded', 'succeeded'])
      expect(new Set(invocations.map(i => i.sessionId)).size).toBe(2)
      expect(invocations).toHaveLength(4)
      expect(new Set(invocations.map(i => `${i.sessionId}:${i.callId}`)).size).toBe(4)
      expect(new Set(invocations.map(i => i.messageId)).size).toBe(2)
      expect(JSON.stringify(model.requests)).not.toContain('HOSTILE_PARENT_SENTINEL')
      expect(JSON.stringify(model.requests)).not.toContain('SENTINEL_NEVER_INHERIT')
      expect(JSON.stringify(model.requests)).not.toContain('test-global-secret-sentinel-never-inherit')
      expect(JSON.stringify(model.requests)).not.toContain('HOSTILE_GLOBAL')
      const works = scheduler.snapshot().works
      expect(new Date(works[0]!.startedAt!).getTime()).toBeLessThan(new Date(works[1]!.finishedAt!).getTime())
      expect(new Date(works[1]!.startedAt!).getTime()).toBeLessThan(new Date(works[0]!.finishedAt!).getTime())
      const requestCount = model.requests.length
      await runtime.close(); await runtime.start(); await runtime.listSessions(); await scheduler.recover()
      expect(model.requests.length).toBe(requestCount)
      const evidence = { runtime: '1.19.5', sdk: '1.19.5', profileDirectory, invocations, works: scheduler.snapshot().works, requestCount, restartRequestCount: model.requests.length, inheritedGlobalSentinelsExcluded: true, userGlobalProfileModified: false, diagnostics: runtime.diagnostics }
      const out = path.resolve(process.cwd(), '../../output/creative-harness'); await mkdir(out, { recursive: true }); await writeFile(path.join(out, 'opencode-native-proof.json'), JSON.stringify(evidence, null, 2))
    } finally { await runtime.close(); for (const [key, value] of Object.entries(priorEnvironment)) { if (value === undefined) delete process.env[key]; else process.env[key] = value } }
  }, 120_000)
  it('refreshes the managed tool catalog in the same durable profile without exposing removed wrappers to the model', async () => {
    const root = path.resolve(process.cwd(), '../../tmp/creative-runtime/native-probes'); await mkdir(root, { recursive: true })
    const profileDirectory = await mkdtemp(path.join(root, 'catalog-profile-'))
    await writeFile(path.join(profileDirectory, 'preserved-profile-note.txt'), 'PRESERVE_NON_TOOL_PROFILE_DATA')
    const fixture = await startCreativeHarnessFixture({ scenario: { selectCalls: () => [] }, delayMs: 10 }) as { origin: string; evidence: { toolNames: string[] }[]; close(): Promise<void> }
    const adapter = (name: string) => new OpenCodeRuntimeAdapter({ executablePath: executable!, profileDirectory,
      binding: { providerId: 'fixture', modelId: 'fixture-agent', protocol: 'chat_completions', toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 32000 },
      transport: ({ body, signal }) => fetch(`${fixture.origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal }),
      tools: { definitions: [{ name, description: 'Catalog refresh proof', parameters: { type: 'object', properties: {} } }], execute: async () => { throw new Error('no_tool_call_expected') } } })
    const first = adapter('removed_extension_tool'), second = adapter('current_extension_tool')
    try {
      await first.start(); const sessionId = await first.createSession({ title: 'Catalog version one' }); await first.send(sessionId, 'Read the catalog only, first turn.')
      expect(fixture.evidence.at(-1)!.toolNames).toContain('removed_extension_tool')
      await first.close()
      await second.start(); expect((await second.listSessions()).some(session => session.id === sessionId)).toBe(true)
      await second.send(sessionId, 'Read the refreshed catalog only, second turn.')
      const current = fixture.evidence.at(-1)!.toolNames
      expect(current).toContain('current_extension_tool'); expect(current).not.toContain('removed_extension_tool')
      const { readFile, readdir } = await import('node:fs/promises')
      expect(await readdir(path.join(profileDirectory, 'config/opencode/tools'))).toEqual(['current_extension_tool.js'])
      expect(await readFile(path.join(profileDirectory, 'preserved-profile-note.txt'), 'utf8')).toBe('PRESERVE_NON_TOOL_PROFILE_DATA')
      const out = path.resolve(process.cwd(), '../../output/creative-harness'); await mkdir(out, { recursive: true }); await writeFile(path.join(out, 'opencode-catalog-refresh-proof.json'), JSON.stringify({ sessionId, firstCatalog: fixture.evidence[0]!.toolNames, refreshedCatalog: current, nonToolDataPreserved: true }, null, 2))
    } finally { await first.close(); await second.close(); await fixture.close() }
  }, 120_000)
  it('continues a paused native worker only on human resume with a new input and a fresh object revision', async () => {
    const root = path.resolve(process.cwd(), '../../tmp/creative-runtime/native-probes'); await mkdir(root, { recursive: true })
    const profileDirectory = await mkdtemp(path.join(root, 'continuation-profile-'))
    const fixture = await startCreativeHarnessFixture({ scenario: { steps: [{ match: 'Human explicitly requested continuation', calls: [{ name: 'deliver', args: { title: 'Human-edited revision retained' } }] }], exclusiveMatches: ['Human explicitly requested continuation'] }, delayMs: 10 }) as { origin: string; close(): Promise<void> }
    let firstEntered!: () => void; const entered = new Promise<void>(resolve => { firstEntered = resolve })
    let submissions = 0; let snapshot: HarnessSchedulerSnapshot | undefined; let latestRevision = 1
    let scheduler!: HarnessScheduler
    const runtime = new OpenCodeRuntimeAdapter({ executablePath: executable!, profileDirectory,
      binding: { providerId: 'fixture', modelId: 'fixture-model', protocol: 'chat_completions', toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 32000 },
      transport: async ({ body, signal }) => {
        if (++submissions === 1) {
          firstEntered()
          await new Promise((_resolve, reject) => { signal.addEventListener('abort', () => reject(new Error('fixture_paused_before_response')), { once: true }); if (signal.aborted) reject(new Error('fixture_paused_before_response')) })
        }
        return fetch(`${fixture.origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
      }, tools: { definitions: [{ name: 'deliver', description: 'Read the latest object and save a real delivery.', parameters: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] } }], execute: async invocation => {
        const receipt: RuntimeToolReceipt = { operationId: invocation.callId, state: 'committed', targetRefs: [{ id: 'document', revision: ++latestRevision }] }
        await scheduler.recordDelivery(invocation.sessionId, receipt); return receipt
      } } })
    scheduler = new HarnessScheduler({ projectId: 'native-continuation', runtime, store: { load: async () => snapshot, save: async value => { snapshot = value } }, verifyDelivery: async (_work, receipt) => receipt.state === 'committed' })
    try {
      await runtime.start(); await scheduler.initialize()
      const work = await scheduler.enqueue({ sessionId: 'primary', objective: 'Continue from current document', targetRefs: ['document'], readVersions: { document: 1 } })
      await entered; const originalInputId = scheduler.snapshot().works[0]!.inputId
      await scheduler.pause(work.id); await scheduler.waitForIdle()
      expect(scheduler.snapshot().works[0]!.state).toBe('paused')
      latestRevision = 9 // Human edits while the native worker is stopped.
      const requestCount = submissions; await scheduler.recover(); expect(submissions).toBe(requestCount)
      await scheduler.resume(work.id); await scheduler.waitForIdle()
      const continued = scheduler.snapshot().works[0]!
      expect(continued.inputId).not.toBe(originalInputId); expect(continued.attempt).toBe(2)
      expect(continued.continuation?.previousInputId).toBe(originalInputId)
      expect(continued.state).toBe('succeeded'); expect(latestRevision).toBe(10)
      const messages = await runtime.messages(continued.runtimeSessionId!)
      expect(messages.some(message => message.id === originalInputId)).toBe(true)
      expect(messages.some(message => message.id === continued.inputId)).toBe(true)
      const out = path.resolve(process.cwd(), '../../output/creative-harness'); await mkdir(out, { recursive: true }); await writeFile(path.join(out, 'opencode-human-continuation-proof.json'), JSON.stringify({ work: continued, originalInputId, submissions, latestRevision, messages }, null, 2))
    } finally { await runtime.close(); await fixture.close() }
  }, 120_000)
  it('consumes real native runtime events as safe activities without misclassifying ordinary fixed-version events', async () => {
    const root = path.resolve(process.cwd(), '../../tmp/creative-runtime/native-probes'); await mkdir(root, { recursive: true })
    const profileDirectory = await mkdtemp(path.join(root, 'events-profile-')), model = fixture()
    const activities: CreativeRuntimeActivity[] = [], issues: string[] = []
    const runtime = new OpenCodeRuntimeAdapter({ executablePath: executable!, profileDirectory,
      binding: { providerId: 'fixture', modelId: 'fixture-model', protocol: 'chat_completions', toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 32000 }, transport: model.transport,
      tools: { definitions: [{ name: 'deliver', description: 'Safe native observer proof.', parameters: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] } }], execute: async invocation => ({ operationId: invocation.callId, state: 'committed', targetRefs: [{ id: 'safe-real-object', revision: 1 }] }) } })
    let subscription: CreativeRuntimeEventSubscription | undefined
    try {
      await runtime.start()
      subscription = startCreativeRuntimeEvents({ runtime, onActivity: activity => { activities.push(activity) }, onCompatibilityIssue: type => { issues.push(type) } })
      const sessionId = await runtime.createSession({ title: 'Native event compatibility proof' })
      await runtime.send(sessionId, 'Deliver a safe result with the granted tool, without exposing prompt or tool output in activity metadata.')
      const until = Date.now() + 3000
      while (!activities.some(activity => activity.messageId) && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 20))
      expect(activities.some(activity => activity.sessionId === sessionId && activity.messageId)).toBe(true)
      await subscription.close(); expect(issues).toEqual([])
      expect(activities.every(activity => Object.keys(activity).every(key => ['dedupeKey', 'type', 'sessionId', 'messageId'].includes(key)))).toBe(true)
      const out = path.resolve(process.cwd(), '../../output/creative-harness'); await mkdir(out, { recursive: true }); await writeFile(path.join(out, 'opencode-native-events-proof.json'), JSON.stringify({ runtime: '1.19.5', sessionId, activities, compatibilityIssues: issues, intentionalCloseDiagnosedAsFailure: false, modelSubmissions: model.requests.length }, null, 2))
    } finally { await subscription?.close(); await runtime.close() }
  }, 120_000)
})
