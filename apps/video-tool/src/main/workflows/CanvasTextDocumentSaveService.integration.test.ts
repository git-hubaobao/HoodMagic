import { createHash } from 'node:crypto'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import { type CanvasCommandEnvelope, createPrimaryWorkflow } from '@hoodmagic/video-core'
import { afterEach, expect, it, vi } from 'vitest'
import { CanvasGenerationApplicationService } from '../features/generation/canvas/CanvasGenerationApplicationService'
import { CanvasGenerationBindingResolver } from '../features/generation/canvas/CanvasGenerationBindingResolver'
import { CanvasGenerationPreflightService } from '../features/generation/canvas/CanvasGenerationPreflightService'
import { GenerationRuntimeHost } from '../features/generation/GenerationRuntimeHost'
import { ImageGenerationInputCompiler } from '../features/generation/image/ImageGenerationInputCompiler'
import { TextGenerationExecutor } from '../features/generation/text/TextGenerationExecutor'
import { TextGenerationRuntime } from '../features/generation/text/TextGenerationRuntime'
import * as atomicPersistence from '../persistence/atomicJson'
import { CanvasTextDocumentSaveService } from './CanvasTextDocumentSaveService'
import { WorkflowRepository } from './workflowRepository'

const hosts: GenerationRuntimeHost[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(hosts.splice(0).map((host) => host.dispose()))
})

const fixture = async () => {
  const root = join(process.cwd(), '..', '..', 'tmp', 'main-tests')
  await mkdir(root, { recursive: true })
  const directory = await mkdtemp(join(root, 'document-save-chain-'))
  const workflows = new WorkflowRepository({ dataDirectory: directory })
  const initial = await workflows.getPrimaryWorkflow('text-edit-project', (projectId, at) => ({
    ...createPrimaryWorkflow(projectId, at),
    nodes: [
      {
        id: 'text-node',
        type: 'text_generation',
        position: { x: 0, y: 0 },
        data: {
          label: 'Document',
          prompt: 'Generate a document',
          providerId: 'fixture-provider',
          model: 'fixture-model',
          temperature: 0.5,
          maxTokens: 1000,
        },
      },
    ],
    edges: [],
  }))
  let output = 'Immutable generated document'
  const createHost = () => {
    const host = new GenerationRuntimeHost({ dataDirectory: directory, getWorkflow: (id) => workflows.getWorkflow(id) })
    host.registerExecutor(
      new TextGenerationExecutor({ generate: async () => ({ text: output, model: 'fixture-model', warnings: [] }) }),
    )
    hosts.push(host)
    return host
  }
  const host = createHost()
  const application = new CanvasGenerationApplicationService({
    generationHost: host,
    preflight: new CanvasGenerationPreflightService({
      getWorkflow: (id) => workflows.getWorkflow(id),
      bindings: new CanvasGenerationBindingResolver({ queries: host.queries }),
      resolveCatalogCapability: async () => ({
        providerId: 'fixture-provider',
        modelId: 'fixture-model',
        outputMediaKind: 'text',
        acceptedInputMediaKinds: [],
      }),
    }),
  })
  let nextRun = 0
  const generate = async (text = output) => {
    output = text
    const workflow = await workflows.getWorkflow(initial.id)
    const run = await application.start({
      commandId: `generate-${++nextRun}`,
      workflowId: workflow.id,
      nodeId: 'text-node',
      expectedWorkflowRevision: workflow.revision,
    })
    await host.waitForRun(run.id)
    expect(await host.queries.getRun(run.id)).toMatchObject({ status: 'succeeded' })
    return run
  }
  const run = await generate()
  const selected = await host.queries.getSelection(initial.id, 'text-node')
  if (!selected?.runId || !selected.artifactId) throw new Error('Generated selection missing')
  const selectionIdentity = { revision: selected.revision, runId: selected.runId, artifactId: selected.artifactId }
  const command = async (
    commandId = 'edit-document',
    documentText = 'Edited manual document',
  ): Promise<CanvasCommandEnvelope> => ({
    commandId,
    workflowId: initial.id,
    expectedGraphRevision: (await workflows.getWorkflow(initial.id)).revision,
    operations: [{ type: 'edit_text_document', nodeId: 'text-node', documentText, selection: selectionIdentity }],
  })
  const documentText = async () => {
    const node = (await workflows.getWorkflow(initial.id)).nodes.find((node) => node.id === 'text-node')
    if (node?.type !== 'text_generation') throw new Error('Text node missing')
    return node.data.documentText
  }
  const service = new CanvasTextDocumentSaveService({ workflows, generationHost: host })
  return { directory, workflows, host, service, initial, selected, command, documentText, createHost, generate, run }
}

const pinImportedText = async (f: Awaited<ReturnType<typeof fixture>>, outputId = 'historical-output-A') => {
  const workflow = await f.workflows.getWorkflow(f.initial.id)
  const node = workflow.nodes.find((item) => item.id === 'text-node')
  if (node?.type !== 'text_generation') throw new Error('Text fixture missing.')
  const importedSelection = { snapshotId: 'historical-snapshot', outputId, mode: 'pinned' as const }
  await f.workflows.applyCanvasCommand({ commandId: `pin-${outputId}`, workflowId: workflow.id, expectedGraphRevision: workflow.revision, operations: [{ type: 'replace_nodes', nodes: [{ ...node, importedSelection }] }] })
  return importedSelection
}

it('commits a local edit of imported text without retaining its historical override and preserves all native artifacts', async () => {
  const f = await fixture(), importedSelection = await pinImportedText(f)
  const original = await f.host.queries.getArtifacts(f.run.id)
  const request = await f.command('edit-imported-text', 'Local editable copy of historical text')
  const guarded = { ...request, operations: request.operations.map((operation) => operation.type === 'edit_text_document' ? { ...operation, importedSelection } : operation) }
  const result = await f.service.apply(guarded)
  expect(result.workflow.nodes[0]).not.toHaveProperty('importedSelection')
  expect(result.workflow.nodes[0]?.data).toMatchObject({ prompt: 'Generate a document', documentText: 'Local editable copy of historical text' })
  expect(await f.host.queries.getArtifacts(f.run.id)).toEqual(original)
  expect((await f.host.queries.getSelection(f.initial.id, 'text-node'))?.artifactId).toBeUndefined()
  await new CanvasTextDocumentSaveService({ workflows: f.workflows, generationHost: f.host }).recover()
  expect((await f.workflows.getWorkflow(f.initial.id)).nodes[0]).not.toHaveProperty('importedSelection')
  expect((await f.service.apply(guarded)).workflow.nodes[0]?.data).toMatchObject({ documentText: 'Local editable copy of historical text' })
})

it('restores the imported text choice when the native-selection transaction rejects the new document', async () => {
  const f = await fixture(), importedSelection = await pinImportedText(f), before = await f.documentText()
  vi.spyOn(f.host, 'clearSelection').mockRejectedValueOnce(new Error('Injected selection-storage failure'))
  const request = await f.command('failed-imported-edit')
  await expect(f.service.apply({ ...request, operations: request.operations.map((operation) => operation.type === 'edit_text_document' ? { ...operation, importedSelection } : operation) })).rejects.toThrow('Injected')
  const restored = await f.workflows.getWorkflow(f.initial.id)
  expect(restored.nodes[0]).toMatchObject({ importedSelection })
  expect(await f.documentText()).toBe(before)
  await new CanvasTextDocumentSaveService({ workflows: f.workflows, generationHost: f.host }).recover()
  expect((await f.workflows.getWorkflow(f.initial.id)).nodes[0]).toMatchObject({ importedSelection })
})

it('does not roll back over a different historical result chosen during a rejected document save', async () => {
  const f = await fixture(), importedSelection = await pinImportedText(f)
  vi.spyOn(f.host, 'clearSelection').mockImplementationOnce(async () => {
    await pinImportedText(f, 'historical-output-B')
    throw new Error('Injected failure after a newer user selection')
  })
  const request = await f.command('concurrent-imported-selection')
  await expect(f.service.apply({ ...request, operations: request.operations.map((operation) => operation.type === 'edit_text_document' ? { ...operation, importedSelection } : operation) })).rejects.toThrow('Injected')
  expect((await f.workflows.getWorkflow(f.initial.id)).nodes[0]).toMatchObject({ importedSelection: { outputId: 'historical-output-B' } })
})

it('rejects an imported selection changed after opening the text editor without mutating either content store', async () => {
  const f = await fixture(), captured = await pinImportedText(f)
  await pinImportedText(f, 'historical-output-B')
  const before = await f.workflows.getWorkflow(f.initial.id), nativeSelection = await f.host.queries.getSelection(f.initial.id, 'text-node')
  const request = await f.command('stale-imported-edit')
  await expect(f.service.apply({ ...request, operations: request.operations.map((operation) => operation.type === 'edit_text_document' ? { ...operation, importedSelection: captured } : operation) })).rejects.toMatchObject({ rejection: { code: 'canvas_graph_invalid', stage: 'graph_validation' }, cause: expect.objectContaining({ message: expect.stringContaining('selection changed') }) })
  expect((await f.workflows.getWorkflow(f.initial.id)).nodes).toEqual(before.nodes)
  expect(await f.host.queries.getSelection(f.initial.id, 'text-node')).toEqual(nativeSelection)
})

it('saves an edit of a generated version, retains immutable artifacts, and reopens durable manual text', async () => {
  const f = await fixture()
  const before = await f.host.queries.getArtifacts(f.run.id)
  const request = await f.command()
  const result = await f.service.apply(request)
  expect(await f.documentText()).toBe('Edited manual document')
  expect((await f.host.queries.getSelection(f.initial.id, 'text-node'))?.artifactId).toBeUndefined()
  expect(await f.host.queries.getArtifacts(f.run.id)).toEqual(before)
  expect(result.workflow.id).toBe(f.initial.id)
  const viewFor = (host: GenerationRuntimeHost) =>
    new TextGenerationRuntime({ host, getWorkflow: (id) => f.workflows.getWorkflow(id) }).getNodeView(
      f.initial.id,
      'text-node',
    )
  expect((await viewFor(f.host)).activeText).toBe('Edited manual document')
  const compileDownstream = async (host: GenerationRuntimeHost) => {
    const workflow = await f.workflows.getWorkflow(f.initial.id)
    const compiler = new ImageGenerationInputCompiler({
      generation: host.queries,
      legacyRuns: {
        getRun: async () => {
          throw new Error('Legacy run is not expected')
        },
      },
      resolveAsset: async () => undefined,
      resolveActiveText: async () => (await viewFor(host)).activeText,
    })
    return compiler.compile(
      {
        ...workflow,
        nodes: [
          ...workflow.nodes,
          {
            id: 'image-target',
            type: 'image_generation',
            position: { x: 500, y: 0 },
            data: {
              label: 'Downstream image',
              providerProfileId: 'image-profile',
              modelConfigId: 'image-model',
              size: '1024x1024',
              quality: 'auto',
              outputFormat: 'png',
              count: 1,
            },
          },
        ],
        edges: [
          {
            id: 'text-to-image',
            sourceNodeId: 'text-node',
            sourceHandle: 'text',
            targetNodeId: 'image-target',
            targetHandle: 'prompt',
            order: 0,
          },
        ],
      },
      'image-target',
    )
  }
  expect((await compileDownstream(f.host)).prompt).toBe('Edited manual document')

  await f.host.dispose()
  const reopened = f.createHost()
  const recovery = new CanvasTextDocumentSaveService({ workflows: f.workflows, generationHost: reopened })
  await recovery.recover()
  expect(await f.documentText()).toBe('Edited manual document')
  expect((await reopened.queries.getSelection(f.initial.id, 'text-node'))?.artifactId).toBeUndefined()
  expect(await reopened.queries.getArtifacts(f.run.id)).toEqual(before)
  expect((await viewFor(reopened)).activeText).toBe('Edited manual document')
  const current = await reopened.queries.getSelection(f.initial.id, 'text-node')
  await reopened.pinArtifact({
    type: 'pin_generation_artifact',
    commandId: 'pin-original',
    workflowId: f.initial.id,
    nodeId: 'text-node',
    runId: f.run.id,
    artifactId: before[0]?.id ?? 'missing-artifact',
    expectedSelectionRevision: current?.revision ?? 0,
  })
  expect((await viewFor(reopened)).activeText).toBe('Immutable generated document')
  expect((await compileDownstream(reopened)).prompt).toBe('Immutable generated document')
  expect(await f.documentText()).toBe('Edited manual document')
  await reopened.dispose()
  const pinnedRestart = f.createHost()
  expect((await viewFor(pinnedRestart)).activeText).toBe('Immutable generated document')
})

it('compensates a clear-selection storage failure without committing the rejected draft', async () => {
  const f = await fixture()
  const before = await f.documentText()
  const clear = vi.spyOn(f.host, 'clearSelection').mockRejectedValueOnce(new Error('injected second-store failure'))
  await expect(f.service.apply(await f.command())).rejects.toThrow()
  expect(await f.documentText()).toBe(before)
  expect(await f.host.queries.getSelection(f.initial.id, 'text-node')).toMatchObject({
    artifactId: f.selected.artifactId,
    revision: f.selected.revision,
  })
  expect(clear).toHaveBeenCalledTimes(1)
  clear.mockRestore()
  await new CanvasTextDocumentSaveService({ workflows: f.workflows, generationHost: f.host }).recover()
  expect(await f.documentText()).toBe(before)
})

it('rejects a generation/version change after opening the editor before mutating stored text', async () => {
  const f = await fixture()
  const request = await f.command()
  const newer = await f.generate('A newer generated version')
  const before = await f.documentText()
  await expect(f.service.apply(request)).rejects.toThrow()
  expect(await f.documentText()).toBe(before)
  expect(await f.host.queries.getSelection(f.initial.id, 'text-node')).toMatchObject({ runId: newer.id })
})

it('compensates if the selected generation changes between validation and selection clear', async () => {
  const f = await fixture()
  const before = await f.documentText()
  const original = f.workflows.applyCanvasCommand.bind(f.workflows)
  let injected = false
  const apply = vi.spyOn(f.workflows, 'applyCanvasCommand').mockImplementation(async (command) => {
    const result = await original(command)
    if (!injected && command.operations.some((op) => op.type === 'edit_text_document')) {
      injected = true
      await f.generate('Generated during manual save')
    }
    return result
  })
  await expect(f.service.apply(await f.command())).rejects.toThrow()
  expect(await f.documentText()).toBe(before)
  expect((await f.host.queries.getSelection(f.initial.id, 'text-node'))?.runId).not.toBe(f.run.id)
  apply.mockRestore()
})

it('retains a committed manual document if the final journal acknowledgement fails', async () => {
  const f = await fixture()
  const write = atomicPersistence.atomicWriteJson
  let failed = false
  vi.spyOn(atomicPersistence, 'atomicWriteJson').mockImplementation(async (path, value) => {
    if (!failed && String(path).includes('canvas-text-edits') && (value as { state?: unknown }).state === 'completed') {
      failed = true
      throw new Error('injected final journal acknowledgement failure')
    }
    return write(path, value)
  })
  await f.service.apply(await f.command()).catch(() => undefined)
  expect(failed).toBe(true)
  expect(await f.documentText()).toBe('Edited manual document')
  expect((await f.host.queries.getSelection(f.initial.id, 'text-node'))?.artifactId).toBeUndefined()
  vi.restoreAllMocks()
  await f.host.dispose()
  const reopened = f.createHost()
  await new CanvasTextDocumentSaveService({ workflows: f.workflows, generationHost: reopened }).recover()
  expect(await f.documentText()).toBe('Edited manual document')
  expect((await reopened.queries.getSelection(f.initial.id, 'text-node'))?.artifactId).toBeUndefined()
})

it('continues compensation after restarting a transaction already marked rolling_back', async () => {
  const f = await fixture()
  const write = atomicPersistence.atomicWriteJson
  let failed = false
  vi.spyOn(atomicPersistence, 'atomicWriteJson').mockImplementation(async (path, value) => {
    if (!failed && String(path).includes('canvas-text-edits') && (value as { state?: unknown }).state === 'applied') {
      failed = true
      throw new Error('injected process interruption after document commit')
    }
    return write(path, value)
  })
  const apply = f.workflows.applyCanvasCommand.bind(f.workflows)
  vi.spyOn(f.workflows, 'applyCanvasCommand').mockImplementation(async (command) => {
    if (command.commandId.startsWith('text-rollback-')) throw new Error('process stopped before compensation')
    return apply(command)
  })
  await expect(f.service.apply(await f.command())).rejects.toThrow()
  expect(await f.documentText()).toBe('Edited manual document')
  expect((await f.host.queries.getSelection(f.initial.id, 'text-node'))?.artifactId).toBe(f.selected.artifactId)
  vi.restoreAllMocks()
  await f.host.dispose()
  const reopened = f.createHost()
  await new CanvasTextDocumentSaveService({ workflows: f.workflows, generationHost: reopened }).recover()
  expect(await f.documentText()).toBeUndefined()
  expect((await reopened.queries.getSelection(f.initial.id, 'text-node'))?.artifactId).toBe(f.selected.artifactId)
  expect(await reopened.queries.getArtifacts(f.run.id)).toHaveLength(1)
})

it('rejects edits to multiple text nodes before persisting any document or selection change', async () => {
  const f = await fixture()
  const request = await f.command()
  const workflow = await f.workflows.getWorkflow(f.initial.id)
  const apply = vi.spyOn(f.workflows, 'applyCanvasCommand')
  const clear = vi.spyOn(f.host, 'clearSelection')
  await expect(
    f.service.apply({
      ...request,
      operations: [
        ...request.operations,
        { type: 'edit_text_document', nodeId: 'another-text-node', documentText: 'another draft' },
      ],
    }),
  ).rejects.toThrow('one text document')
  expect(apply).not.toHaveBeenCalled()
  expect(clear).not.toHaveBeenCalled()
  expect(await f.workflows.getWorkflow(f.initial.id)).toEqual(workflow)
  expect((await f.host.queries.getSelection(f.initial.id, 'text-node'))?.artifactId).toBe(f.selected.artifactId)
})

it('persists an ordered same-node edit batch with one selection clear', async () => {
  const f = await fixture()
  const request = await f.command('same-node-batch', 'First history edit')
  const clear = vi.spyOn(f.host, 'clearSelection')
  await f.service.apply({
    ...request,
    operations: [
      ...request.operations,
      { type: 'edit_text_document', nodeId: 'text-node', documentText: 'Final history edit' },
    ],
  })
  expect(await f.documentText()).toBe('Final history edit')
  expect(clear).toHaveBeenCalledTimes(1)
  expect((await f.host.queries.getSelection(f.initial.id, 'text-node'))?.artifactId).toBeUndefined()
  expect(await f.host.queries.getArtifacts(f.run.id)).toHaveLength(1)
})

it('completes a prepared journal whose workflow stage was committed before process termination', async () => {
  const f = await fixture()
  const request = await f.command('crash-before-checkpoint')
  const previousNode = (await f.workflows.getWorkflow(f.initial.id)).nodes.find((node) => node.id === 'text-node')
  if (previousNode?.type !== 'text_generation') throw new Error('Text node missing')
  const key = createHash('sha256').update(`${request.workflowId}:${request.commandId}`).digest('hex')
  const directory = join(f.directory, 'canvas-text-edits')
  await mkdir(directory, { recursive: true })
  await atomicPersistence.atomicWriteJson(join(directory, `${key}.json`), {
    command: request,
    previousNode,
    selection: { revision: f.selected.revision, runId: f.selected.runId, artifactId: f.selected.artifactId },
    state: 'prepared',
  })
  await f.workflows.applyCanvasCommand({ ...request, commandId: `text-stage-${key}` })
  await f.host.dispose()
  const reopened = f.createHost()
  await new CanvasTextDocumentSaveService({ workflows: f.workflows, generationHost: reopened }).recover()
  expect(await f.documentText()).toBe('Edited manual document')
  expect((await reopened.queries.getSelection(f.initial.id, 'text-node'))?.artifactId).toBeUndefined()
  expect(await reopened.queries.getArtifacts(f.run.id)).toHaveLength(1)
})
