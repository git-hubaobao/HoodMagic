import { mkdir, mkdtemp } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { AnimationApi } from '../../shared/animation/contracts'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeProjectService } from './CreativeProjectService'
import type { AgentModelBinding, CreativeHarnessRuntimeAdapter, CreativeHarnessRuntimeFactory } from './runtime/contracts'
import { createOpenCodeHarnessRuntime, OpenCodeRuntimeAdapter } from './runtime/OpenCodeRuntimeAdapter'

const binding: AgentModelBinding = {
  providerId: 'local-factory-fixture', modelId: 'factory-model', protocol: 'chat_completions',
  toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 32000,
}

describe('Main runtime factory boundary', () => {
  it('retains the pinned OpenCode constructor as default without starting it during construction', async () => {
    const resolveExecutablePath = vi.fn(async () => 'unused-before-start')
    const runtime = await createOpenCodeHarnessRuntime({
      resolveExecutablePath, profileDirectory: 'unused', workDirectory: 'unused', binding,
      maxConcurrency: 1, transport: async () => { throw new Error('No provider call allowed.') },
      tools: { definitions: [], execute: async () => { throw new Error('No tool call allowed.') } },
      moduleForTool: {}, progress: { persist: async () => {}, commitStop: async () => undefined },
    })
    expect(resolveExecutablePath).toHaveBeenCalledTimes(1)
    expect(runtime).toBeInstanceOf(OpenCodeRuntimeAdapter)
    if (runtime instanceof OpenCodeRuntimeAdapter) expect(runtime.diagnostics.running).toBe(false)
    await runtime.close()
  })

  it('uses an injected Main adapter with the actual tool and recovery ports, not a second executable', async () => {
    const parent = path.resolve(process.cwd(), '../../tmp/creative-runtime-factory')
    await mkdir(parent, { recursive: true })
    const root = await mkdtemp(path.join(parent, 'profile-'))
    const repository = new SqliteGenerationRepository(path.join(root, 'generation.sqlite'))
    const data = new VideoToolDataStore(path.join(root, 'data.json'))
    const projects = new CreativeProjectService(repository, data)
    const mockRuntime: CreativeHarnessRuntimeAdapter = {
      start: vi.fn(async () => {}), health: async () => ({ healthy: true, version: 'fixture' }),
      createSession: async () => 'runtime-factory-session', listSessions: async () => [], messages: async () => [],
      send: vi.fn<CreativeHarnessRuntimeAdapter['send']>(async (_session, _text, inputId) => [
        { id: inputId!, role: 'user', parts: [] },
        { id: `answer-${inputId}`, role: 'assistant', parts: [{ type: 'text', text: 'A fixture draft.' }], completed: true },
      ]),
      stop: async () => {}, close: vi.fn(async () => {}),
      async *events(signal) {
        if (signal.aborted) return
        yield { type: 'server.connected', payload: {}, reconciliationRequired: false }
        if (!signal.aborted) await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
      },
      selectNativeModules: () => [], nativeToolSelection: vi.fn(() => undefined),
    }
    const runtimeFactory = vi.fn<CreativeHarnessRuntimeFactory>(() => mockRuntime)
    const runtimeExecutable = vi.fn(async () => { throw new Error('The injected adapter does not launch OpenCode.') })
    const transport = vi.fn(async () => { throw new Error('The fixture never calls a provider.') })
    const service = new CreativeHarnessService({
      projects, directory: path.join(root, 'creative'), animation: {} as AnimationApi, ports: {},
      extensions: new CreativeExtensions({ projects, root: path.join(root, 'extensions'),
        credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }),
      runtimeFactory, runtimeExecutable, runtimeCheck: async () => ({ installed: true, state: 'ready', version: '1.19.5' }),
      resolveModel: async () => ({ binding, transport }),
    })
    try {
      await data.read()
      await service.initialize()
      const settings = await service.settings()
      await service.request({
        type: 'saveSettings', operationId: 'factory-fixture-settings', expectedRevision: settings.revision,
        settings: { ...settings.settings, modelId: binding.modelId },
      })
      const { projectId, sessionId } = await projects.createProject({
        operationId: 'factory-fixture-project', title: 'Adapter fixture', creationMode: 'mixed',
      }) as { projectId: string; sessionId: string }
      const input = { type: 'send' as const, operationId: 'factory-fixture-input', sessionId, text: 'Write a fixture draft.' }
      await service.request(input)
      await vi.waitFor(() => expect(mockRuntime.send).toHaveBeenCalledTimes(1), { timeout: 5000 })
      await service.request(input)
      expect(runtimeFactory).toHaveBeenCalledTimes(1)
      // Both the host and scheduler can ensure an idempotent adapter is started.
      expect(mockRuntime.start).toHaveBeenCalled()
      expect(mockRuntime.send).toHaveBeenCalledTimes(1)
      expect(mockRuntime.nativeToolSelection).toHaveBeenCalledWith('runtime-factory-session')
      expect((await projects.get('operation', input.operationId))?.projectId).toBe(projectId)
      const [options] = runtimeFactory.mock.calls[0]!
      expect(options.binding).toBe(binding)
      expect(options.tools.definitions.some(tool => tool.name === 'native_modules')).toBe(true)
      expect(options.tools.execute).toEqual(expect.any(Function))
      expect(options.progress.commitStop).toEqual(expect.any(Function))
      expect(runtimeExecutable).not.toHaveBeenCalled()
      expect(transport).not.toHaveBeenCalled()
      await vi.waitFor(async () => expect((await projects.get('operation', input.operationId))?.value.phase).toBe('completed'), { timeout: 5000 })

      const owner = await projects.session(sessionId)
      await service.request({ type: 'saveSessionDraft', operationId: 'factory-draft', sessionId, expectedRevision: owner.revision, draft: 'Unrelated next draft.' })
      const decision = await service.decisions.request({ projectId, sessionId, operationId: 'factory-decision-source' }, {
        question: 'Choose the draft tone.', choices: [{ id: 'calm', label: 'Calm' }, { id: 'bold', label: 'Bold' }],
      })
      const answer = { type: 'answerDecision' as const, operationId: 'factory-decision-answer', projectId, decisionId: decision.decisionId, expectedRevision: decision.revision, answer: 'calm' }
      await service.request(answer)
      await service.request(answer)
      await vi.waitFor(async () => expect((await projects.get('operation', 'factory-decision-answer:continue'))?.value.phase).toBe('completed'), { timeout: 5000 })
      expect(mockRuntime.send).toHaveBeenCalledTimes(2)
      expect((await projects.get('operation', 'factory-decision-answer:continue'))?.value.decisionFollowup).toEqual({ decisionId: decision.decisionId, revision: decision.revision + 1 })
      expect((await projects.get('document', decision.decisionId))?.value).toMatchObject({ answer: 'calm', answeredBy: 'human' })
      expect((await projects.session(sessionId)).value.draft).toBe('Unrelated next draft.')
      expect((await projects.session(sessionId)).value.messages.filter(message => message.role === 'user').map(message => message.text)).toEqual([input.text])
    } finally {
      await service.close()
      repository.close()
    }
    expect(mockRuntime.close).toHaveBeenCalledTimes(1)
  }, 10000)
})
