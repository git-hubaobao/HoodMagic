import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { GenerationRun } from '@hoodmagic/generation-core'
import { createDocumentTextSnapshotIdentity, createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveTextInputPolicy } from '../../../media/textModelCapabilities'
import { CanvasGenerationApplicationService } from '../canvas/CanvasGenerationApplicationService'
import { GenerationRuntimeHost } from '../GenerationRuntimeHost'
import { ManagedImageInputStore } from '../image/ManagedImageInputStore'
import { FileTextContentStore } from './FileTextContentStore'
import { ManagedMarkdownInputStore } from './ManagedMarkdownInputStore'
import { TextGenerationExecutor } from './TextGenerationExecutor'
import { type CommitGeneratedTextDocumentRequest, TextGenerationRuntime } from './TextGenerationRuntime'
import { TextMaterializer } from './TextMaterializer'
import { FileTextOutputCheckpointStore } from './TextOutputCheckpointStore'
import type { TextRuntimeBindingSnapshot } from './TextRequestMapper'

const temporaryDirectories: string[] = []
let generatedId = 0
const temporaryRoot = join(process.cwd(), '..', '..', 'tmp', 'main-tests')

const createTemporaryDirectory = async (prefix: string): Promise<string> => {
  await mkdir(temporaryRoot, { recursive: true })
  return mkdtemp(join(temporaryRoot, prefix))
}

type TextRuntimeFixtureOptions = Readonly<{
  dataDirectory: string
  executor: TextGenerationExecutor
  contentStore?: Pick<FileTextContentStore, 'getText'>
  getWorkflow: (workflowId: string) => Promise<WorkflowDocument>
  now?: () => string
  createId?: (scope: 'artifact' | 'event' | 'run' | 'selection') => string
  onRunUpdated?: (run: GenerationRun) => void
  onExecutionError?: (error: unknown, runId: string) => void
  commitGeneratedDocumentText?: (request: CommitGeneratedTextDocumentRequest) => Promise<unknown>
  runtimeV2Enabled?: boolean
  resolveRuntimeBinding?: (providerId: string, model: string) => Promise<TextRuntimeBindingSnapshot>
}>

const createTextRuntime = (options: TextRuntimeFixtureOptions): TextGenerationRuntime => {
  const host = new GenerationRuntimeHost({
    dataDirectory: options.dataDirectory,
    getWorkflow: options.getWorkflow,
    reconcileDelayMs: 0,
    ...(options.now ? { now: options.now } : {}),
    ...(options.createId ? { createId: options.createId } : {}),
    ...(options.onRunUpdated ? { onRunUpdated: options.onRunUpdated } : {}),
    ...(options.onExecutionError ? { onExecutionError: options.onExecutionError } : {}),
  })
  host.registerExecutor(options.executor)
  return new TextGenerationRuntime({
    host,
    getWorkflow: options.getWorkflow,
    ...(options.contentStore ? { contentStore: options.contentStore } : {}),
    ...(options.commitGeneratedDocumentText
      ? { commitGeneratedDocumentText: options.commitGeneratedDocumentText }
      : {}),
    ...(options.runtimeV2Enabled === undefined ? {} : { runtimeV2Enabled: options.runtimeV2Enabled }),
    ...(options.resolveRuntimeBinding === undefined ? {} : { resolveRuntimeBinding: options.resolveRuntimeBinding }),
  })
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

describe('shared Main text parameter admission', () => {
  it.each([
    { maxTokens: -1 }, { maxTokens: 0 }, { maxTokens: 1.5 }, { maxTokens: NaN }, { maxTokens: Infinity }, { maxTokens: 128000 },
    { maxTokens: '4096' }, { maxTokens: null }, { temperature: -0.1 }, { temperature: 2.1 }, { temperature: NaN }, { temperature: Infinity }, { temperature: '0.4' },
  ])('rejects invalid new standalone preferences before creating a run: %j', async parameters => {
    const start = vi.fn()
    const runtime = new TextGenerationRuntime({ host: { registerRunUpdatedListener: () => () => {}, start } as unknown as GenerationRuntimeHost, getWorkflow: async () => { throw new Error('Standalone must not read Canvas') }, resolveModelConfig: async modelConfigId => ({
      runtimeBinding: { modelConfigId, providerProfileId: 'p', providerConnectionId: 'c', adapterId: 'openai.chat-completions', contractVersion: 1, upstreamModel: 'gpt-6.1-sol' },
      supportsImageInput: false, textInputPolicy: resolveTextInputPolicy('gpt-6.1-sol', { connectionMaxOutputTokens: 1500, supportsTemperature: false }, { adapterId: 'openai.chat-completions' }),
    }) })
    await expect(runtime.prepareStandalone({ modelConfigId: 'm', prompt: 'Must not submit', ...parameters } as never)).rejects.toMatchObject({ code: 'text_parameter_invalid' })
    expect(start).not.toHaveBeenCalled()
  })
  it('preserves a saved 4096 token preference while freezing execution at the current 1500 token limit', async () => {
    const runtime = new TextGenerationRuntime({ host: { registerRunUpdatedListener: () => () => {} } as unknown as GenerationRuntimeHost, getWorkflow: async () => { throw new Error('Standalone must not read Canvas') }, resolveModelConfig: async modelConfigId => ({
      runtimeBinding: { modelConfigId, providerProfileId: 'p', providerConnectionId: 'c', adapterId: 'openai.chat-completions', contractVersion: 1, upstreamModel: 'gpt-6.1-sol' },
      supportsImageInput: false, textInputPolicy: resolveTextInputPolicy('gpt-6.1-sol', { connectionMaxOutputTokens: 1500, supportsTemperature: false }, { adapterId: 'openai.chat-completions' }),
    }) })
    const saved = { modelConfigId: 'm', prompt: 'Keep the original preference', maxTokens: 4096, temperature: 0.4 }
    const prepared = await runtime.prepareStandalone(saved)
    expect(prepared.configurationSnapshot).toMatchObject({ maxTokens: 1500 })
    expect(prepared.configurationSnapshot).not.toHaveProperty('temperature')
    expect(saved).toEqual({ modelConfigId: 'm', prompt: 'Keep the original preference', maxTokens: 4096, temperature: 0.4 })
  })
  it('uses effective model/connection limits and omits unsupported temperature for a new standalone request', async () => {
    const runtime = new TextGenerationRuntime({ host: { registerRunUpdatedListener: () => () => {} } as unknown as GenerationRuntimeHost, getWorkflow: async () => { throw new Error('Standalone must not read Canvas') }, resolveModelConfig: async modelConfigId => ({
      runtimeBinding: { modelConfigId, providerProfileId: 'p', providerConnectionId: 'c', adapterId: 'openai.chat-completions', contractVersion: 1, upstreamModel: 'gpt-6.1-sol' },
      supportsImageInput: false, textInputPolicy: resolveTextInputPolicy('gpt-6.1-sol', { maxOutputTokens: 12000, connectionMaxOutputTokens: 9000, supportsTemperature: false }, { adapterId: 'openai.chat-completions' }),
    }) })
    expect((await runtime.prepareStandalone({ modelConfigId: 'm', prompt: 'Write an answer' })).configurationSnapshot).toMatchObject({ maxTokens: 9000 })
    expect((await runtime.prepareStandalone({ modelConfigId: 'm', prompt: 'Write an answer', temperature: 0.7 })).configurationSnapshot).not.toHaveProperty('temperature')
    expect((await runtime.prepareStandalone({ modelConfigId: 'm', prompt: 'Write an answer', maxTokens: 9001 })).configurationSnapshot.maxTokens).toBe(9000)
    const historicalDraft = { modelConfigId: 'm', prompt: 'Preserved old explicit budget', maxTokens: 128000, temperature: 0.4 }
    await expect(runtime.prepareStandalone(historicalDraft)).rejects.toThrow()
    expect(historicalDraft).toEqual({ modelConfigId: 'm', prompt: 'Preserved old explicit budget', maxTokens: 128000, temperature: 0.4 })
  })
})

describe('incomplete visible text recovery', () => {
  it('persists only visible partial text separately from successful artifacts across restart', async () => {
    const directory = await createTemporaryDirectory('hoodmagic-text-partial-')
    temporaryDirectories.push(directory)
    const workflow = workflowWithDocumentText('Original body retained')
    const generate = vi.fn(async () => { throw Object.assign(new Error('Explicit incomplete terminal'), { code: 'responses_incomplete', textExecutionOutcome: 'failed', partialText: 'Visible incomplete paragraph' }) })
    const checkpoints = new FileTextOutputCheckpointStore(directory), commitGeneratedDocumentText = vi.fn(async () => 'applied' as const)
    const firstHost = new GenerationRuntimeHost({ dataDirectory: directory, getWorkflow: async () => workflow })
    firstHost.registerExecutor(new TextGenerationExecutor({ generate }, undefined, undefined, undefined, undefined, checkpoints))
    const first = new TextGenerationRuntime({ host: firstHost, getWorkflow: async () => workflow, commitGeneratedDocumentText })
    const run = await first.start(canonicalStartInput('visible-partial-only'))
    await first.waitForIdle()
    const failed = await first.getNodeView(workflow.id, 'text-node-1')
    expect(failed.runs[0]).toMatchObject({ status: 'failed', error: { code: 'responses_incomplete' } })
    expect(failed.partialOutputs).toEqual([{ runId: run.id, text: 'Visible incomplete paragraph' }])
    expect(failed.artifacts).toHaveLength(0)
    expect(failed.selection).toBeUndefined()
    expect(await checkpoints.get(run)).toBeUndefined()
    expect(await checkpoints.getPartial(run)).toMatchObject({ text: 'Visible incomplete paragraph', metadata: { completeness: 'incomplete' } })
    expect(commitGeneratedDocumentText).not.toHaveBeenCalled()
    await firstHost.dispose()
    const nextHost = new GenerationRuntimeHost({ dataDirectory: directory, getWorkflow: async () => workflow })
    const next = new TextGenerationRuntime({ host: nextHost, getWorkflow: async () => workflow })
    expect((await next.getNodeView(workflow.id, 'text-node-1')).partialOutputs).toEqual(failed.partialOutputs)
    expect(generate).toHaveBeenCalledTimes(1)
    expect(workflow.nodes[0]!.data).toMatchObject({ documentText: 'Original body retained' })
    await nextHost.dispose()
  })
})

const workflowFixture = (): WorkflowDocument => {
  const workflow = createPrimaryWorkflow('project-text', '2026-07-28T00:00:00.000Z')
  return {
    ...workflow,
    revision: 7,
    nodes: [
      {
        id: 'text-node-1',
        type: 'text_generation',
        position: { x: 0, y: 0 },
        data: {
          label: 'Text',
          prompt: 'Legacy prompt is configuration only.',
          modelConfigId: 'text-model-config-1',
          providerId: 'provider-1',
          model: 'model-1',
          temperature: 0.4,
          maxTokens: 300,
          output: 'Legacy output remains read-only and is not selected.',
        },
      },
    ],
    edges: [],
  }
}

const canonicalStartInput = (commandId: string) => ({
  commandId,
  workflowId: workflowFixture().id,
  nodeId: 'text-node-1',
  expectedNodeRevision: 7,
  prompt: 'Legacy prompt is configuration only.',
  providerId: 'provider-1',
  model: 'model-1',
  temperature: 0.4,
  maxTokens: 300,
})

const workflowWithDocumentText = (documentText: string): WorkflowDocument => {
  const workflow = workflowFixture()
  const node = workflow.nodes[0]
  if (!node || node.type !== 'text_generation') throw new Error('Expected the text generation fixture node.')
  return {
    ...workflow,
    nodes: [{ ...node, data: { ...node.data, documentText } }],
  }
}

const createRuntime = async (
  directory: string,
  outputs: string[],
  onRunUpdated: (status: string) => void = () => undefined,
): Promise<TextGenerationRuntime> => {
  let outputIndex = 0
  return createTextRuntime({
    dataDirectory: directory,
    executor: new TextGenerationExecutor({
      generate: async (request) => ({
        text: outputs[outputIndex++] ?? `retry:${request.messages[0]?.content ?? ''}`,
        model: request.model,
        requestId: `request-${outputIndex}`,
        warnings: [],
      }),
    }),
    getWorkflow: async () => workflowFixture(),
    now: (() => {
      let tick = 0
      return () => `2026-07-28T00:00:${String(tick++).padStart(2, '0')}.000Z`
    })(),
    createId: (prefix) => `${prefix}-${++generatedId}`,
    onRunUpdated: (run) => onRunUpdated(run.status),
  })
}

describe('TextGenerationRuntime', () => {
  it.each(['openai.chat-completions', 'minimax.chat-completions', 'volcengine.ark-chat-completions'] as const)(
    'routes %s Canvas text through the Main runtime, graph guard and modelConfigId resolver',
    async (adapterId) => {
      const directory = await createTemporaryDirectory('hoodmagic-canvas-text-v5-start-')
      temporaryDirectories.push(directory)
      const originalWorkflow = workflowFixture()
      const workflow = {
        ...originalWorkflow,
        nodes: originalWorkflow.nodes.map((candidate) =>
          candidate.type === 'text_generation'
            ? {
                ...candidate,
                data: {
                  ...candidate.data,
                  providerId: '',
                  model: 'Reviewed text model',
                },
              }
            : candidate,
        ),
      }
      const node = workflow.nodes[0]
      if (!node || node.type !== 'text_generation') throw new Error('Expected the text generation fixture node.')
      const resolveLegacyRuntimeBinding = vi.fn(async () => {
        throw new Error('Legacy provider and model fields must not resolve a new Canvas text node.')
      })
      const resolveModelConfig = vi.fn(async (modelConfigId: string) => {
        expect(modelConfigId).toBe('text-model-config-1')
        return Object.freeze({
          runtimeBinding: Object.freeze({
            modelConfigId,
            providerProfileId: 'provider-1',
            providerConnectionId: 'text-connection-1',
            adapterId,
            contractVersion: 1 as const,
            upstreamModel: 'model-1',
          }),
          supportsImageInput: false,
        })
      })
      const generate = vi.fn(async (_request: Readonly<{ runtimeBinding?: TextRuntimeBindingSnapshot }>) => ({
        text: 'Canvas text output',
        model: 'model-1',
        warnings: [],
      }))
      const host = new GenerationRuntimeHost({
        dataDirectory: directory,
        getWorkflow: async () => workflow,
        getRuntimeCatalog: async () =>
          ({
            version: 5,
            providerProfiles: [
              {
                id: 'provider-1',
                providerDefinitionId: 'openai-compatible',
                name: 'OpenAI-compatible',
                enabled: true,
              },
            ],
            providerConnections: [
              {
                id: 'text-connection-1',
                providerProfileId: 'provider-1',
                slotId: 'text-generation',
                enabled: true,
                endpoint: { status: 'configured' },
                credential: { fields: [], complete: true, usable: true },
                configurationStatus: { state: 'complete' },
              },
            ],
            mediaModelConfigs: [
              {
                id: 'text-model-config-1',
                providerConnectionId: 'text-connection-1',
                mediaKind: 'text',
                label: 'Reviewed text model',
                upstreamModel: 'model-1',
                adapterId,
                contractVersion: 1,
                capabilitySchemaId: 'capability.openai.chat-completions.v1',
                capabilityValues: { textToText: true, supportsImageInput: false },
                enabled: true,
                buildStatus: { state: 'supported' },
                configurationStatus: { state: 'complete' },
                connectionTestSupport: { mode: 'unsupported', reasonCode: 'not_required' },
                runtimeReadiness: { state: 'ready' },
                surfaceAvailability: {
                  chat: { state: 'not_applicable' },
                  canvas: { state: 'ready' },
                },
              },
            ],
            retiredModelBindings: [],
            defaults: { defaultTextModelId: 'text-model-config-1' },
          }) as never,
        reconcileDelayMs: 0,
      })
      host.registerExecutor(new TextGenerationExecutor({ generate }))
      const textRuntime = new TextGenerationRuntime({
        host,
        getWorkflow: async () => workflow,
        resolveRuntimeBinding: resolveLegacyRuntimeBinding,
        resolveModelConfig,
      })
      const genericCanvasStart = vi.fn(async () => {
        throw new Error('Generic Canvas host bypassed the Main text runtime.')
      })
      const preflight = {
        preflight: vi.fn(async () => ({
          ok: true,
          workflowId: workflow.id,
          nodeId: node.id,
          workflowRevision: workflow.revision,
          mediaKind: 'text',
          fingerprint: 'canvas-text-v5',
          diagnostics: [],
          workflow,
          node,
          snapshot: {
            workflowId: workflow.id,
            workflowRevision: workflow.revision,
            targetNodeId: node.id,
            outputMediaKind: 'text',
            model: {
              providerId: node.data.providerId,
              modelId: node.data.model,
              modelConfigId: node.data.modelConfigId,
            },
            prompt: {
              sourceNodeId: node.id,
              contentIdentity: 'inline:canvas-text-v5',
              text: node.data.prompt,
            },
            references: [],
            invocationInputs: [],
            configuration: {
              providerId: node.data.providerId,
              model: node.data.model,
              modelConfigId: node.data.modelConfigId,
              providerProfileId: 'provider-1',
              providerConnectionId: 'text-connection-1',
              adapterId,
              contractVersion: 1,
              upstreamModel: 'model-1',
              textInputPolicy: resolveTextInputPolicy(
                'model-1',
                { textToText: true, supportsImageInput: false },
                { adapterId },
              ),
              temperature: node.data.temperature,
              maxTokens: node.data.maxTokens,
            },
          },
          capability: {
            providerId: 'provider-1',
            modelId: 'model-1',
            modelConfigId: node.data.modelConfigId,
            outputMediaKind: 'text',
            acceptedInputMediaKinds: [],
          },
        })),
      }
      const service = new CanvasGenerationApplicationService({
        preflight: preflight as never,
        generationHost: { startCanvas: genericCanvasStart },
        textRuntime,
      })

      const run = await service.start({
        commandId: 'canvas-text-v5-start',
        workflowId: workflow.id,
        nodeId: node.id,
        expectedWorkflowRevision: workflow.revision,
      })

      expect(run.configurationSnapshot).toMatchObject({
        modelConfigId: 'text-model-config-1',
        providerProfileId: 'provider-1',
        providerConnectionId: 'text-connection-1',
        adapterId,
        contractVersion: 1,
        upstreamModel: 'model-1',
      })
      expect(resolveModelConfig).toHaveBeenCalledExactlyOnceWith('text-model-config-1')
      expect(resolveLegacyRuntimeBinding).not.toHaveBeenCalled()
      expect(genericCanvasStart).not.toHaveBeenCalled()
      await textRuntime.waitForIdle()
      expect((await host.queries.requireRun(run.id)).status).toBe('succeeded')
      expect(generate).toHaveBeenCalledOnce()
      expect(generate.mock.calls[0]?.[0]?.runtimeBinding).toEqual({
        modelConfigId: 'text-model-config-1',
        providerProfileId: 'provider-1',
        providerConnectionId: 'text-connection-1',
        adapterId,
        contractVersion: 1,
        upstreamModel: 'model-1',
      })
    },
  )

  it('freezes the V5 adapter, contract, and connection identity for a new run', async () => {
    const directory = await createTemporaryDirectory('hoodmagic-text-v5-binding-')
    temporaryDirectories.push(directory)
    const runtime = createTextRuntime({
      dataDirectory: directory,
      executor: new TextGenerationExecutor({
        generate: async () => ({ text: 'unused', model: 'model-1', warnings: [] }),
      }),
      getWorkflow: async () => workflowFixture(),
      resolveRuntimeBinding: async () => ({
        modelConfigId: 'text-model-config-1',
        providerProfileId: 'provider-1',
        providerConnectionId: 'text-connection-1',
        adapterId: 'openai.chat-completions',
        contractVersion: 1,
        upstreamModel: 'model-1',
      }),
    })

    const run = await runtime.start({
      commandId: 'command-v5-binding',
      workflowId: workflowFixture().id,
      nodeId: 'text-node-1',
      expectedNodeRevision: workflowFixture().revision,
    })

    expect(run.configurationSnapshot).toMatchObject({
      providerId: 'provider-1',
      model: 'model-1',
      modelConfigId: 'text-model-config-1',
      providerProfileId: 'provider-1',
      providerConnectionId: 'text-connection-1',
      adapterId: 'openai.chat-completions',
      contractVersion: 1,
      upstreamModel: 'model-1',
    })
    await runtime.waitForIdle()
  })

  it('commits a successful generated text artifact against the submitted document snapshot', async () => {
    const directory = await createTemporaryDirectory('hoodmagic-text-document-commit-')
    temporaryDirectories.push(directory)
    const workflow = workflowWithDocumentText('Original approved draft')
    const commitGeneratedDocumentText = vi.fn(async () => 'applied' as const)
    const runtime = createTextRuntime({
      dataDirectory: directory,
      executor: new TextGenerationExecutor({
        generate: async () => ({ text: 'Generated approved draft', model: 'model-1', warnings: [] }),
      }),
      getWorkflow: async () => workflow,
      commitGeneratedDocumentText,
    })

    const run = await runtime.start(canonicalStartInput('command-document-commit'))
    await runtime.waitForRun(run.id)

    expect(commitGeneratedDocumentText).toHaveBeenCalledExactlyOnceWith({
      workflowId: workflow.id,
      nodeId: 'text-node-1',
      expectedWorkflowRevision: workflow.revision,
      expectedDocumentTextIdentity: createDocumentTextSnapshotIdentity('Original approved draft'),
      documentText: 'Generated approved draft',
    })
  })

  it('keeps the successful text artifact as a candidate when the Main document commit conflicts', async () => {
    const directory = await createTemporaryDirectory('hoodmagic-text-document-conflict-')
    temporaryDirectories.push(directory)
    const workflow = workflowWithDocumentText('User revised this draft after submission')
    const commitGeneratedDocumentText = vi.fn(async () => 'conflict' as const)
    const runtime = createTextRuntime({
      dataDirectory: directory,
      executor: new TextGenerationExecutor({
        generate: async () => ({ text: 'Generated candidate remains available', model: 'model-1', warnings: [] }),
      }),
      getWorkflow: async () => workflow,
      commitGeneratedDocumentText,
    })

    const run = await runtime.start(canonicalStartInput('command-document-conflict'))
    await runtime.waitForRun(run.id)

    expect(commitGeneratedDocumentText).toHaveBeenCalledTimes(1)
    await expect(runtime.getNodeView(workflow.id, 'text-node-1')).resolves.toMatchObject({
      activeText: 'User revised this draft after submission',
      runs: [expect.objectContaining({ textAdoption: 'user_edited' })],
      artifacts: [expect.objectContaining({ runId: run.id, mediaKind: 'text', availability: 'available' })],
    })
  })

  it('commits a locally recovered output to its unchanged Canvas document once without another provider request', async () => {
    const directory = await createTemporaryDirectory('hoodmagic-text-recovery-document-')
    temporaryDirectories.push(directory)
    const workflow = workflowWithDocumentText('Original body')
    const generate = vi.fn(async () => ({ text: 'Recovered complete output', model: 'model-1', warnings: [] }))
    const materializer = new TextMaterializer()
    vi.spyOn(materializer, 'materialize').mockRejectedValueOnce(new Error('Synthetic local storage failure'))
    const commitGeneratedDocumentText = vi.fn(async () => 'applied' as const)
    const runtime = createTextRuntime({ dataDirectory: directory, executor: new TextGenerationExecutor({ generate }, undefined, undefined, materializer, undefined, new FileTextOutputCheckpointStore(directory)), getWorkflow: async () => workflow, commitGeneratedDocumentText })
    const source = await runtime.start(canonicalStartInput('recover-document-source'))
    await runtime.waitForIdle()
    expect(commitGeneratedDocumentText).not.toHaveBeenCalled()
    const recovered = await runtime.recoverLocalOutput(source.id, 'recover-document-output')
    await runtime.waitForIdle()
    const replayed = await runtime.recoverLocalOutput(source.id, 'recover-document-output')
    await runtime.waitForIdle()
    expect(replayed.id).toBe(recovered.id)
    expect(commitGeneratedDocumentText).toHaveBeenCalledExactlyOnceWith({ workflowId: workflow.id, nodeId: 'text-node-1', expectedWorkflowRevision: workflow.revision, expectedDocumentTextIdentity: createDocumentTextSnapshotIdentity('Original body'), documentText: 'Recovered complete output' })
    expect(generate).toHaveBeenCalledTimes(1)
    const view = await runtime.getNodeView(workflow.id, 'text-node-1')
    expect(view.artifacts).toHaveLength(1)
    expect(view.activeText).toBe('Recovered complete output')
  })

  it.each(['original', 'recovery'] as const)('restores %s finalization on startup and commits its saved output through the original document guard', async mode => {
    const directory = await createTemporaryDirectory('hoodmagic-text-startup-document-')
    temporaryDirectories.push(directory)
    const workflow = workflowWithDocumentText('Original body')
    const checkpoints = new FileTextOutputCheckpointStore(directory)
    const generate = vi.fn(async () => ({ text: 'Restart saved output', model: 'model-1', warnings: [] }))
    let enter!: () => void, release!: () => void
    const entered = new Promise<void>(resolve => { enter = resolve })
    const pending = new Promise<void>(resolve => { release = resolve })
    const materializer = new TextMaterializer()
    const original = materializer.materialize.bind(materializer)
    let attempts = 0
    vi.spyOn(materializer, 'materialize').mockImplementation(async (...args) => {
      attempts += 1
      if (mode === 'recovery' && attempts === 1) throw new Error('Synthetic first save failure')
      enter(); await pending; return original(...args)
    })
    const firstHost = new GenerationRuntimeHost({ dataDirectory: directory, getWorkflow: async () => workflow })
    firstHost.registerExecutor(new TextGenerationExecutor({ generate }, undefined, undefined, materializer, undefined, checkpoints))
    const commitGeneratedDocumentText = vi.fn(async () => 'applied' as const)
    const first = new TextGenerationRuntime({ host: firstHost, getWorkflow: async () => workflow, commitGeneratedDocumentText })
    const source = await first.start(canonicalStartInput('startup-document-' + mode))
    let target = source
    if (mode === 'recovery') { await first.waitForIdle(); target = await first.recoverLocalOutput(source.id, 'recover-before-crash') }
    await entered
    await firstHost.dispose()
    release()
    await first.waitForIdle()
    const nextHost = new GenerationRuntimeHost({ dataDirectory: directory, getWorkflow: async () => workflow })
    nextHost.registerExecutor(new TextGenerationExecutor({ generate }, undefined, undefined, new TextMaterializer(), undefined, checkpoints))
    const resumed = new TextGenerationRuntime({ host: nextHost, getWorkflow: async () => workflow, commitGeneratedDocumentText })
    // Production starts recovery at the shared Host, rather than at the text facade.
    const recovered = await nextHost.recoverOnStartup()
    await resumed.waitForIdle()
    expect(recovered.some(item => item.run.id === target.id)).toBe(true)
    expect((await nextHost.queries.requireRun(target.id)).status).toBe('succeeded')
    expect(commitGeneratedDocumentText).toHaveBeenCalledExactlyOnceWith({ workflowId: workflow.id, nodeId: 'text-node-1', expectedWorkflowRevision: workflow.revision, expectedDocumentTextIdentity: createDocumentTextSnapshotIdentity('Original body'), documentText: 'Restart saved output' })
    expect((await resumed.getNodeView(workflow.id, 'text-node-1')).artifacts).toHaveLength(1)
    expect(generate).toHaveBeenCalledTimes(1)
    await nextHost.dispose()
  })

  it.each(['edit', 'delete'] as const)('keeps a late complete result in history when the target is changed by %s during provider waiting', async (change) => {
    const directory = await createTemporaryDirectory('hoodmagic-text-late-result-')
    temporaryDirectories.push(directory)
    let workflow = workflowWithDocumentText('Original body')
    let release!: () => void
    const pending = new Promise<void>(resolve => { release = resolve })
    const generate = vi.fn(async () => { await pending; return { text: 'Late generated candidate', model: 'model-1', warnings: [] } })
    const commitGeneratedDocumentText = vi.fn(async () => 'conflict' as const)
    const runtime = createTextRuntime({ dataDirectory: directory, executor: new TextGenerationExecutor({ generate }), getWorkflow: async () => workflow, commitGeneratedDocumentText })
    const run = await runtime.start(canonicalStartInput('late-' + change))
    await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(1))
    workflow = { ...workflow, revision: workflow.revision + 1, nodes: change === 'delete' ? [] : workflow.nodes.map(node => node.type === 'text_generation' ? { ...node, data: { ...node.data, documentText: 'New manual document' } } : node) }
    release()
    await runtime.waitForRun(run.id)
    const view = await runtime.getNodeView(workflow.id, 'text-node-1')
    expect(view.runs[0]?.status).toBe('succeeded')
    expect(view.artifacts).toHaveLength(1)
    expect(view.artifacts[0]?.locator).toMatchObject({ kind: 'inline_text', text: 'Late generated candidate' })
    expect(view.selection?.artifactId).toBeUndefined()
    expect(view.activeText).toBe(change === 'delete' ? undefined : 'New manual document')
    expect(commitGeneratedDocumentText).not.toHaveBeenCalled()
    expect(generate).toHaveBeenCalledTimes(1)
  })

  it('keeps a user-pinned historical version when another complete result arrives late', async () => {
    const directory = await createTemporaryDirectory('hoodmagic-text-late-pin-')
    temporaryDirectories.push(directory)
    const workflow = workflowWithDocumentText('Original body')
    let release!: () => void, calls = 0
    const pending = new Promise<void>(resolve => { release = resolve })
    const generate = vi.fn(async () => { calls += 1; if (calls === 2) await pending; return { text: calls === 1 ? 'First result' : 'Late second result', model: 'model-1', warnings: [] } })
    const commitGeneratedDocumentText = vi.fn(async () => 'applied' as const)
    const runtime = createTextRuntime({ dataDirectory: directory, executor: new TextGenerationExecutor({ generate }), getWorkflow: async () => workflow, commitGeneratedDocumentText })
    const first = await runtime.start(canonicalStartInput('pin-first'))
    await runtime.waitForRun(first.id)
    const view = await runtime.getNodeView(workflow.id, 'text-node-1')
    const second = await runtime.start(canonicalStartInput('pin-second'))
    await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(2))
    await runtime.pinArtifact({ commandId: 'pin-original', workflowId: workflow.id, nodeId: 'text-node-1', runId: first.id, artifactId: view.artifacts[0]!.id, expectedSelectionRevision: view.selection!.revision })
    release()
    await runtime.waitForRun(second.id)
    const completed = await runtime.getNodeView(workflow.id, 'text-node-1')
    expect(completed.artifacts).toHaveLength(2)
    expect(completed.selection).toMatchObject({ policy: 'pinned', runId: first.id, artifactId: view.artifacts[0]!.id })
    expect(completed.activeText).toBe('First result')
    expect(commitGeneratedDocumentText).toHaveBeenCalledTimes(2)
  })

  it('does not submit the same successful run to the document commit more than once', async () => {
    const directory = await createTemporaryDirectory('hoodmagic-text-document-idempotency-')
    temporaryDirectories.push(directory)
    const workflow = workflowWithDocumentText('Original body')
    const commitGeneratedDocumentText = vi.fn(async () => 'applied' as const)
    const runtime = createTextRuntime({
      dataDirectory: directory,
      executor: new TextGenerationExecutor({
        generate: async () => ({ text: 'Only one committed candidate', model: 'model-1', warnings: [] }),
      }),
      getWorkflow: async () => workflow,
      commitGeneratedDocumentText,
    })

    const [first, replayed] = await Promise.all([
      runtime.start(canonicalStartInput('command-document-idempotency')),
      runtime.start(canonicalStartInput('command-document-idempotency')),
    ])
    expect(replayed.id).toBe(first.id)
    await runtime.waitForIdle()

    expect(commitGeneratedDocumentText).toHaveBeenCalledExactlyOnceWith({
      workflowId: workflow.id,
      nodeId: 'text-node-1',
      expectedWorkflowRevision: workflow.revision,
      expectedDocumentTextIdentity: createDocumentTextSnapshotIdentity('Original body'),
      documentText: 'Only one committed candidate',
    })
  })
  it('requires explicit catalog image capability and prepares revalidated multimodal content from immutable descriptors', async () => {
    const directory = await createTemporaryDirectory('hoodmagic-text-multimodal-')
    temporaryDirectories.push(directory)
    const imageInputStore = new ManagedImageInputStore(directory)
    const markdownInputStore = new ManagedMarkdownInputStore(directory)
    const imageBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    )
    const managedImage = await imageInputStore.put(imageBytes)
    const legacyImage = Object.freeze({ kind: 'image' as const, ...managedImage })
    const namedImage = Object.freeze({ ...legacyImage, name: 'reference.png' })
    const markdown = await markdownInputStore.put(
      new TextEncoder().encode('## Brief\nKeep the exact facts.'),
      'brief.md',
    )
    const workflow = workflowFixture()
    const node = workflow.nodes[0]
    if (!node || node.type !== 'text_generation') throw new Error('Expected a text node fixture.')
    let persistedWorkflow: WorkflowDocument = {
      ...workflow,
      nodes: [
        {
          ...node,
          data: {
            ...node.data,
            generationPrompt: 'Produce a concise summary.',
            attachments: [namedImage, markdown],
          },
        },
      ],
    }
    const generate = vi.fn(async (_request: Readonly<{ content?: readonly unknown[] }>) => ({
      text: 'candidate',
      model: 'model-1',
      warnings: [],
    }))
    const host = new GenerationRuntimeHost({ dataDirectory: directory, getWorkflow: async () => persistedWorkflow })
    host.registerExecutor(
      new TextGenerationExecutor({ generate }, undefined, undefined, new TextMaterializer(), {
        resolve: async (attachment) =>
          attachment.kind === 'image'
            ? (() => {
                const { kind: _kind, name: _name, ...descriptor } = attachment
                return imageInputStore
                  .read(descriptor)
                  .then((bytes) => Object.freeze({ kind: 'image' as const, mimeType: attachment.mimeType, bytes }))
              })()
            : attachment.kind === 'markdown'
              ? Object.freeze({
                  kind: 'markdown' as const,
                  name: attachment.name,
                  text: await markdownInputStore.read(attachment),
                })
              : (() => {
                  throw new Error('Fixture only supplies image and Markdown.')
                })(),
      }),
    )
    const startRequest = {
      commandId: 'multimodal-text-start',
      workflowId: persistedWorkflow.id,
      nodeId: node.id,
      expectedNodeRevision: persistedWorkflow.revision,
    }
    const unsupportedRuntime = new TextGenerationRuntime({
      host,
      getWorkflow: async () => persistedWorkflow,
      imageInputStore,
      markdownInputStore,
      resolveModelCapabilities: async () => ({ supportsImageInput: false }),
    })
    await expect(unsupportedRuntime.start(startRequest)).rejects.toThrow('does not support image input')

    const runtime = new TextGenerationRuntime({
      host,
      getWorkflow: async () => persistedWorkflow,
      imageInputStore,
      markdownInputStore,
      resolveModelCapabilities: async () => ({ supportsImageInput: true }),
    })
    const importedImage = await runtime.importInput({
      kind: 'image',
      bytes: imageBytes,
      name: '../imported-reference.png',
      mimeType: 'image/png',
    })
    expect(importedImage).toMatchObject({ kind: 'image', name: 'imported-reference.png' })
    const imageRead = vi.spyOn(imageInputStore, 'read')
    const run = await runtime.start({ ...startRequest, commandId: 'multimodal-text-supported-start' })
    await runtime.waitForIdle()
    expect(run.inputSnapshot).toEqual({ prompt: 'Produce a concise summary.', attachments: [namedImage, markdown] })
    expect(imageRead).toHaveBeenCalledWith(managedImage)
    const request = generate.mock.calls[0]?.[0]
    expect(request?.content).toEqual([
      { type: 'text', text: 'user: Produce a concise summary.' },
      {
        type: 'image_url',
        image_url: { url: `data:image/png;base64,${imageBytes.toString('base64')}` },
      },
      { type: 'text', text: 'Attached Markdown (brief.md):\n## Brief\nKeep the exact facts.' },
    ])

    persistedWorkflow = {
      ...persistedWorkflow,
      revision: persistedWorkflow.revision + 1,
      nodes: [
        {
          ...node,
          data: {
            ...node.data,
            generationPrompt: 'Produce a concise summary.',
            attachments: [legacyImage, markdown],
          },
        },
      ],
    }
    const legacyRun = await runtime.start({
      ...startRequest,
      commandId: 'multimodal-text-legacy-image-start',
      expectedNodeRevision: persistedWorkflow.revision,
    })
    await runtime.waitForIdle()
    expect(legacyRun.inputSnapshot).toEqual({
      prompt: 'Produce a concise summary.',
      attachments: [legacyImage, markdown],
    })
  })

  it('derives the generation snapshot from the persisted node instead of renderer-supplied configuration', async () => {
    const directory = await createTemporaryDirectory('hoodmagic-text-main-authored-start-')
    temporaryDirectories.push(directory)
    const workflow = workflowFixture()
    const node = workflow.nodes[0]
    if (!node || node.type !== 'text_generation') throw new Error('Expected a text node fixture.')
    const persistedWorkflow: WorkflowDocument = {
      ...workflow,
      nodes: [
        {
          ...node,
          data: {
            ...node.data,
            documentText: 'The document body must not become the generation prompt.',
            generationPrompt: 'Rewrite the document in a concise, technical tone.',
            includeDocumentContext: true,
            providerId: 'persisted-provider',
            model: 'persisted-model',
            temperature: 0.2,
            maxTokens: 512,
          },
        },
      ],
    }
    const generate = vi.fn(
      async (request: Readonly<{ model: string; messages: readonly Readonly<{ content: string }>[] }>) => ({
        text: 'candidate text',
        model: request.model,
        warnings: [],
      }),
    )
    const runtime = createTextRuntime({
      dataDirectory: directory,
      executor: new TextGenerationExecutor({ generate }),
      getWorkflow: async () => persistedWorkflow,
    })

    const run = await runtime.start({
      commandId: 'main-authored-text-start',
      workflowId: persistedWorkflow.id,
      nodeId: node.id,
      expectedNodeRevision: persistedWorkflow.revision,
    })
    await runtime.waitForIdle()

    expect(run.inputSnapshot).toEqual({
      prompt: 'Rewrite the document in a concise, technical tone.',
      documentText: 'The document body must not become the generation prompt.',
    })
    expect(run.configurationSnapshot).toEqual({
      providerId: 'persisted-provider',
      model: 'persisted-model',
      temperature: 0.2,
      maxTokens: 512,
    })
    expect(generate).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'persisted-model',
        messages: [expect.objectContaining({ content: 'Rewrite the document in a concise, technical tone.' })],
        content: [
          { type: 'text', text: 'Node document context:\nThe document body must not become the generation prompt.' },
          { type: 'text', text: 'user: Rewrite the document in a concise, technical tone.' },
        ],
      }),
      expect.any(AbortSignal),
    )
  })

  it('projects legacy node output without fabricating durable history', async () => {
    const directory = await createTemporaryDirectory('hoodmagic-text-legacy-projection-')
    temporaryDirectories.push(directory)
    const runtime = await createRuntime(directory, [])

    await expect(runtime.getNodeView(workflowFixture().id, 'text-node-1')).resolves.toMatchObject({
      activeText: 'Legacy output remains read-only and is not selected.',
      legacyProjection: true,
      runs: [],
      artifacts: [],
    })
    const persisted = JSON.parse(
      await readFile(join(directory, 'generation-v2', `${encodeURIComponent(workflowFixture().id)}.json`), 'utf8'),
    ) as { runs: unknown[]; artifacts: unknown[]; selections: unknown[] }
    expect(persisted).toMatchObject({ runs: [], artifacts: [], selections: [] })
  })

  it('replays text start and retry commands without duplicate execution and rejects fingerprint conflicts', async () => {
    const directory = await createTemporaryDirectory('hoodmagic-text-command-replay-')
    temporaryDirectories.push(directory)
    const generate = vi.fn(async () => ({ text: 'replayed text', model: 'model-1', warnings: [] }))
    const runtime = createTextRuntime({
      dataDirectory: directory,
      executor: new TextGenerationExecutor({ generate }),
      getWorkflow: async () => workflowFixture(),
    })
    const command = canonicalStartInput('command-replayed-start')

    const starts = await Promise.all(Array.from({ length: 8 }, () => runtime.start(command)))
    expect(new Set(starts.map((run) => run.id))).toEqual(new Set([starts[0]?.id]))
    await runtime.waitForIdle()
    expect(generate).toHaveBeenCalledTimes(1)
    await expect(runtime.start({ ...command, expectedNodeRevision: 8 })).rejects.toThrow('Workflow revision is stale')

    const sourceRun = starts[0]
    if (!sourceRun) throw new Error('Expected a replayed source run.')
    const alternateSource = await runtime.start({
      ...command,
      commandId: 'command-alternate-source',
    })
    await runtime.waitForIdle()
    const retries = await Promise.all(
      Array.from({ length: 8 }, () => runtime.retrySameSnapshot(sourceRun.id, 'command-replayed-retry')),
    )
    expect(new Set(retries.map((run) => run.id))).toEqual(new Set([retries[0]?.id]))
    await runtime.waitForIdle()
    expect(generate).toHaveBeenCalledTimes(3)
    const retryRun = retries[0]
    if (!retryRun) throw new Error('Expected a replayed retry run.')
    await expect(runtime.retrySameSnapshot(alternateSource.id, 'command-replayed-retry')).rejects.toMatchObject({
      code: 'command_conflict',
    })
    await expect(runtime.cancel(retryRun.id, 'command-replayed-retry')).rejects.toMatchObject({
      code: 'command_conflict',
    })
  })

  it('persists accepted runs, artifacts, ordered events, selection and effective configuration', async () => {
    const directory = await createTemporaryDirectory('hoodmagic-text-runtime-')
    temporaryDirectories.push(directory)
    const statuses: string[] = []
    const runtime = await createRuntime(directory, ['first version', 'second version'], (status) =>
      statuses.push(status),
    )

    const first = await runtime.start(canonicalStartInput('command-first'))
    expect(first.status).toBe('accepted')
    expect(runtime.effectiveConfiguration(first)).toEqual({
      providerId: 'provider-1',
      model: 'model-1',
      temperature: 0.4,
      maxTokens: 300,
    })
    await runtime.waitForIdle()

    const second = await runtime.start(canonicalStartInput('command-second'))
    expect(second.status).toBe('accepted')
    await runtime.waitForIdle()

    const view = await runtime.getNodeView(workflowFixture().id, 'text-node-1')
    expect(view.runs.map((run) => [run.status, run.inputSnapshot, run.configurationSnapshot])).toEqual([
      [
        'succeeded',
        { prompt: 'Legacy prompt is configuration only.' },
        { providerId: 'provider-1', model: 'model-1', temperature: 0.4, maxTokens: 300 },
      ],
      [
        'succeeded',
        { prompt: 'Legacy prompt is configuration only.' },
        { providerId: 'provider-1', model: 'model-1', temperature: 0.4, maxTokens: 300 },
      ],
    ])
    expect(view.activeText).toBe('second version')
    expect(view.artifacts).toHaveLength(2)
    expect(view.selection).toMatchObject({
      policy: 'auto_latest_success',
      availability: 'available',
      runId: view.runs[0]?.id,
      artifactId: view.artifacts.find((artifact) => artifact.runId === view.runs[0]?.id)?.id,
    })
    expect(statuses).toEqual(['succeeded', 'succeeded'])
    const events = await runtime.readEvents(workflowFixture().id, 0, 100)
    expect(events.map((event) => event.workflowSequence)).toEqual(events.map((_event, index) => index + 1))
    expect(events.map((event) => event.type)).toContain('selection.updated')

    const firstRun = view.runs[1]
    const firstArtifact = view.artifacts.find((artifact) => artifact.runId === firstRun?.id)
    const initialSelectionRevision = view.selection?.revision
    if (!firstRun || !firstArtifact || initialSelectionRevision === undefined) {
      throw new Error('Expected the first text artifact and a durable selection.')
    }
    const pinned = await runtime.pinArtifact({
      commandId: 'pin-first-version',
      workflowId: workflowFixture().id,
      nodeId: 'text-node-1',
      runId: firstRun.id,
      artifactId: firstArtifact.id,
      expectedSelectionRevision: initialSelectionRevision,
    })
    await expect(
      runtime.pinArtifact({
        commandId: 'pin-first-version',
        workflowId: workflowFixture().id,
        nodeId: 'text-node-1',
        runId: firstRun.id,
        artifactId: firstArtifact.id,
        expectedSelectionRevision: initialSelectionRevision,
      }),
    ).resolves.toEqual(pinned)
    const secondArtifact = view.artifacts.find((artifact) => artifact.runId === view.runs[0]?.id)
    if (!secondArtifact || !view.runs[0]) throw new Error('Expected the second text artifact.')
    await expect(
      runtime.pinArtifact({
        commandId: 'pin-first-version',
        workflowId: workflowFixture().id,
        nodeId: 'text-node-1',
        runId: view.runs[0].id,
        artifactId: secondArtifact.id,
        expectedSelectionRevision: initialSelectionRevision,
      }),
    ).rejects.toMatchObject({ code: 'command_conflict' })
    await expect(runtime.getNodeView(workflowFixture().id, 'text-node-1')).resolves.toMatchObject({
      activeText: 'first version',
      selection: { policy: 'pinned', runId: firstRun.id, artifactId: firstArtifact.id },
    })
    const resumed = await runtime.resumeAutoSelection({
      commandId: 'resume-auto-selection',
      workflowId: workflowFixture().id,
      nodeId: 'text-node-1',
      expectedSelectionRevision: pinned.revision,
    })
    await expect(
      runtime.resumeAutoSelection({
        commandId: 'resume-auto-selection',
        workflowId: workflowFixture().id,
        nodeId: 'text-node-1',
        expectedSelectionRevision: pinned.revision,
      }),
    ).resolves.toEqual(resumed)
    await expect(
      runtime.pinArtifact({
        commandId: 'resume-auto-selection',
        workflowId: workflowFixture().id,
        nodeId: 'text-node-1',
        runId: firstRun.id,
        artifactId: firstArtifact.id,
        expectedSelectionRevision: pinned.revision,
      }),
    ).rejects.toMatchObject({ code: 'command_conflict' })
    await expect(runtime.getNodeView(workflowFixture().id, 'text-node-1')).resolves.toMatchObject({
      activeText: 'second version',
      selection: { policy: 'auto_latest_success', runId: view.runs[0]?.id },
    })

    const persisted = await readFile(
      join(directory, 'generation-v2', `${encodeURIComponent(workflowFixture().id)}.json`),
      'utf8',
    )
    expect(persisted).not.toContain('Legacy output remains read-only')
    expect(persisted).not.toContain('apiKey')
  })

  it('restores active text after restart and retries the exact durable snapshot', async () => {
    const directory = await createTemporaryDirectory('hoodmagic-text-restart-')
    temporaryDirectories.push(directory)
    const runtime = await createRuntime(directory, ['before restart'])
    const source = await runtime.start(canonicalStartInput('command-source'))
    await runtime.waitForIdle()

    const restarted = await createRuntime(directory, ['retried result'])
    expect((await restarted.getNodeView(workflowFixture().id, 'text-node-1')).activeText).toBe('before restart')
    const retry = await restarted.retrySameSnapshot(source.id, 'command-retry')
    expect(retry.status).toBe('accepted')
    expect(retry.submittedBy).toBe('retry')
    expect(retry.inputSnapshot).toEqual({ prompt: 'Legacy prompt is configuration only.' })
    expect(retry.configurationSnapshot).toEqual({
      providerId: 'provider-1',
      model: 'model-1',
      temperature: 0.4,
      maxTokens: 300,
    })
    await restarted.waitForIdle()
    expect((await restarted.getNodeView(workflowFixture().id, 'text-node-1')).activeText).toBe('retried result')
  })

  it('materializes oversized text into a content-addressed blob and restores it after restart', async () => {
    const directory = await createTemporaryDirectory('hoodmagic-text-blob-')
    temporaryDirectories.push(directory)
    const contentStore = new FileTextContentStore(directory)
    const runtime = createTextRuntime({
      dataDirectory: directory,
      executor: new TextGenerationExecutor(
        { generate: async () => ({ text: 'durable long text', model: 'model-1', warnings: [] }) },
        undefined,
        undefined,
        new TextMaterializer({ inlineCharacterLimit: 4, contentStore }),
      ),
      contentStore,
      getWorkflow: async () => workflowFixture(),
    })
    await runtime.start(canonicalStartInput('command-blob'))
    await runtime.waitForIdle()
    const restarted = createTextRuntime({
      dataDirectory: directory,
      executor: new TextGenerationExecutor({
        generate: async () => ({ text: 'unused', model: 'model-1', warnings: [] }),
      }),
      contentStore,
      getWorkflow: async () => workflowFixture(),
    })
    const view = await restarted.getNodeView(workflowFixture().id, 'text-node-1')
    expect(view.activeText).toBe('durable long text')
    expect(view.artifacts[0]).toMatchObject({
      locator: { kind: 'controlled_local' },
      metadata: { storage: 'blob', blobId: expect.stringMatching(/^[a-f0-9]{64}$/u) },
    })
  })

  it('durably distinguishes provider rejection, timeout uncertainty, and cancellation', async () => {
    const directory = await createTemporaryDirectory('hoodmagic-text-outcomes-')
    temporaryDirectories.push(directory)
    let outcome: 'cancel' | 'reject' | 'timeout' = 'reject'
    const runtime = createTextRuntime({
      dataDirectory: directory,
      executor: new TextGenerationExecutor({
        generate: async (_request, signal) => {
          if (outcome === 'reject') {
            throw Object.assign(new Error('Rejected by provider.'), { code: 'http', status: 400 })
          }
          if (outcome === 'timeout') throw Object.assign(new Error('Timed out.'), { code: 'timeout' })
          return new Promise((_resolve, reject) => {
            signal.addEventListener('abort', () => reject(Object.assign(new Error('Cancelled.'), { code: 'aborted' })))
          })
        },
      }),
      getWorkflow: async () => workflowFixture(),
    })
    const command = canonicalStartInput

    const rejected = await runtime.start(command('command-rejected'))
    await runtime.waitForIdle()
    expect((await runtime.getNodeView(workflowFixture().id, 'text-node-1')).runs).toContainEqual(
      expect.objectContaining({
        id: rejected.id,
        status: 'failed',
        error: expect.objectContaining({ code: 'provider_http_400', retryable: false }),
      }),
    )

    outcome = 'timeout'
    const timedOut = await runtime.start(command('command-timeout'))
    await runtime.waitForIdle()
    expect((await runtime.getNodeView(workflowFixture().id, 'text-node-1')).runs).toContainEqual(
      expect.objectContaining({ id: timedOut.id, status: 'submission_unknown' }),
    )

    outcome = 'cancel'
    const cancelling = await runtime.start(command('command-cancelled'))
    const cancelled = await runtime.cancel(cancelling.id, 'cancel-command')
    expect(cancelled).toMatchObject({
      id: cancelling.id,
      status: 'cancelled',
      cancellationReason: 'user',
    })
    await expect(runtime.cancel(cancelling.id, 'cancel-command')).resolves.toEqual(cancelled)
    await expect(runtime.cancel(rejected.id, 'cancel-command')).rejects.toMatchObject({ code: 'command_conflict' })
    await runtime.waitForIdle()
    expect((await runtime.getNodeView(workflowFixture().id, 'text-node-1')).runs).toContainEqual(
      expect.objectContaining({ id: cancelling.id, status: 'cancelled' }),
    )
  })

  it('persists unrecoverable materialization errors instead of leaving an orphaned finalizing run', async () => {
    const directory = await createTemporaryDirectory('hoodmagic-text-corrupt-')
    temporaryDirectories.push(directory)
    const failures: unknown[] = []
    const runtime = createTextRuntime({
      dataDirectory: directory,
      executor: new TextGenerationExecutor(
        { generate: async () => ({ text: 'too long', model: 'model-1', warnings: [] }) },
        undefined,
        undefined,
        new (await import('./TextMaterializer')).TextMaterializer({ inlineCharacterLimit: 1 }),
      ),
      getWorkflow: async () => workflowFixture(),
      onExecutionError: (error) => failures.push(error),
    })
    const run = await runtime.start(canonicalStartInput('command-materialize-error'))
    await runtime.waitForIdle()
    const view = await runtime.getNodeView(run.workflowId, run.nodeId)
    const failed = view.runs.find((entry) => entry.id === run.id)
    expect(failed).toMatchObject({ status: 'failed', artifactIds: [] })
    expect(failed?.error).toMatchObject({ code: 'text_output_materialization_failed', recoveryAvailable: true })
    expect(failed?.execution).toMatchObject({ localActive: false, canRecoverLocal: true, canQueryProvider: false })
    expect(failures).toHaveLength(0) // The failure is now a durable user-visible run outcome.
  })

  it('keeps rollback mode as a read-only projection over the same durable artifacts', async () => {
    const directory = await createTemporaryDirectory('hoodmagic-text-rollback-')
    temporaryDirectories.push(directory)
    const enabled = await createRuntime(directory, ['durable rollback text'])
    await enabled.start(canonicalStartInput('command-before-rollback'))
    await enabled.waitForIdle()
    const rolledBack = createTextRuntime({
      dataDirectory: directory,
      executor: new TextGenerationExecutor({
        generate: async () => ({ text: 'unused', model: 'model-1', warnings: [] }),
      }),
      getWorkflow: async () => workflowFixture(),
      runtimeV2Enabled: false,
    })
    await expect(rolledBack.getNodeView(workflowFixture().id, 'text-node-1')).resolves.toMatchObject({
      runtimeV2Enabled: false,
      activeText: 'durable rollback text',
      runs: [expect.objectContaining({ status: 'succeeded' })],
    })
    const statePath = join(directory, 'generation-v2', `${encodeURIComponent(workflowFixture().id)}.json`)
    const corrupt = JSON.parse(await readFile(statePath, 'utf8')) as {
      runs: Array<{ inputSnapshot: Record<string, unknown> }>
    }
    const firstRun = corrupt.runs[0]
    if (!firstRun) throw new Error('Expected one persisted run.')
    firstRun.inputSnapshot.apiKey = 'must-be-rejected'
    await writeFile(statePath, JSON.stringify(corrupt), 'utf8')
    await expect(rolledBack.getNodeView(workflowFixture().id, 'text-node-1')).rejects.toThrow(
      'Snapshot field $.apiKey is forbidden',
    )
  })
})

it('freezes an explicit remote conversation receipt without copying local document history',async()=>{
 const directory=await createTemporaryDirectory('hoodmagic-explicit-context-');temporaryDirectories.push(directory)
 const original=workflowFixture(),receipt='37f8e64e-0121-43d1-adef-427e912f02ed'
 const workflow:WorkflowDocument={...original,nodes:original.nodes.map(node=>node.type==='text_generation'?{...node,data:{...node.data,remoteConversationReceipt:receipt,documentText:'Private document not selected',includeDocumentContext:false}}:node)}
 const generate=vi.fn(async(request:import('./TextRequestMapper').PreparedTextGenerationRequest)=>({text:'Result',model:request.model,warnings:[]}))
 const runtime=createTextRuntime({dataDirectory:directory,executor:new TextGenerationExecutor({generate}),getWorkflow:async()=>workflow,
   resolveRuntimeBinding:async()=>({modelConfigId:'text-model-config-1',providerProfileId:'provider-1',providerConnectionId:'connection',adapterId:'openai.chat-completions',contractVersion:1,upstreamModel:'model-1'})})
 const run=await runtime.start({commandId:'remote-context-explicit',workflowId:workflow.id,nodeId:'text-node-1',expectedNodeRevision:7})
 await runtime.waitForIdle()
 expect(run.inputSnapshot.remoteConversationReceipt).toBe(receipt);expect(run.inputSnapshot).not.toHaveProperty('documentText')
 expect(generate.mock.calls[0]?.[0].remoteConversationReceipt).toBe(receipt);expect(JSON.stringify(generate.mock.calls[0]?.[0])).not.toContain('Private document not selected')
})
