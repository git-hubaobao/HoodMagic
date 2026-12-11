import type { GenerationArtifact } from '@hoodmagic/generation-core'
import type { WorkflowVideoGenerationNode } from '@hoodmagic/video-core'
import { frameFixture } from '@hoodmagic/video-core/src/test-support/frameInputsFixture'
import { describe, expect, it } from 'vitest'
import type { ImageGenerationNodeViewDto } from '../../../../../shared/video'
import type { ImportedResultPreview, ImportedResultSummary } from '../../../../../shared/workbench/importedResults'
import { canvasFrameCandidates, canvasFrameImportedPreviewKey, selectedCanvasFrameInputs } from './canvasFrameSources'

const artifact = (run: number, output: number, available = true): GenerationArtifact =>
  ({
    id: `A-V${run}-${output}`,
    runId: `A-V${run}`,
    nodeId: 'A',
    outputIndex: output,
    mediaKind: 'image',
    availability: available ? 'available' : 'missing',
    locator: { kind: 'controlled_local', url: `hoodmagic-image://artifact/ui-image-${output}` },
  }) as GenerationArtifact

const context = (selected = artifact(2, 1), artifacts = [artifact(2, 1), artifact(1, 2), artifact(1, 0)]) => ({
  imageGenerationViews: new Map([
    [
      'A',
      {
        runs: [
          { id: 'A-V2', submissionSequence: 2, status: 'succeeded' },
          { id: 'A-V1', submissionSequence: 1, status: 'succeeded' },
        ],
        artifacts,
        selection: {
          runId: selected.runId,
          artifactId: selected.id,
          availability: selected.availability,
        },
      } as unknown as ImageGenerationNodeViewDto,
    ],
  ]),
})

const imported: ImportedResultSummary = {
  id: 'snapshot-A',
  workflowId: 'frames',
  workspaceItemId: 'frames-project',
  sourceNodeId: 'A',
  mediaKind: 'image',
  name: 'Imported A',
  outputs: [{ id: 'output-A', index: 0, mediaKind: 'image', name: 'Imported A', role: 'image' }],
  sourceSummary: { label: 'Imported' },
  createdAt: '2026-10-06T00:00:00.000Z',
}
const key = canvasFrameImportedPreviewKey(imported.id, 'output-A')
const projected: ImportedResultPreview = {
  reference: { snapshotId: imported.id, outputId: 'output-A' },
  name: 'Imported A',
  mediaKind: 'image',
  availability: 'available',
  sourceLabel: 'Imported',
  mediaUrl: 'hoodmagic-image://artifact/ui-image-0',
}

describe('Canvas frame candidate cover and fixed identity', () => {
  it('uses the current available artifact for the first-layer cover without changing the node selection', () => {
    const view = context()
    const selection = structuredClone(view.imageGenerationViews.get('A')?.selection)
    const candidate = canvasFrameCandidates(frameFixture(), 'video', 'first_frame', false, view)[0]
    expect(candidate?.cover?.selection.source).toEqual({
      kind: 'generation_artifact',
      runId: 'A-V2',
      artifactId: 'A-V2-1',
    })
    expect(candidate?.cover?.previewUrl).toBe('hoodmagic-image://artifact/ui-image-1')
    expect(view.imageGenerationViews.get('A')?.selection).toEqual(selection)
    expect(candidate?.choices.map((choice) => choice.selection.source)).toEqual([
      { kind: 'generation_artifact', runId: 'A-V1', artifactId: 'A-V1-0' },
      { kind: 'generation_artifact', runId: 'A-V1', artifactId: 'A-V1-2' },
      { kind: 'generation_artifact', runId: 'A-V2', artifactId: 'A-V2-1' },
    ])
  })

  it('falls back to the stable first available artifact, not the array order or an unavailable current version', () => {
    const view = context(artifact(2, 1, false), [artifact(2, 1, false), artifact(1, 2), artifact(1, 0)])
    const candidate = canvasFrameCandidates(frameFixture(), 'video', 'first_frame', false, view)[0]
    expect(candidate?.cover?.selection.source).toEqual({
      kind: 'generation_artifact',
      runId: 'A-V1',
      artifactId: 'A-V1-0',
    })
    const reversed = context(artifact(9, 0), [...(view.imageGenerationViews.get('A')?.artifacts ?? [])].reverse())
    expect(canvasFrameCandidates(frameFixture(), 'video', 'first_frame', false, reversed)[0]?.cover).toEqual(
      candidate?.cover,
    )
  })

  it('respects pinned versus fallback imported selection when a native current output is available', () => {
    const workflow = frameFixture()
    const source = workflow.nodes.find((item) => item.id === 'A')
    if (!source || source.type !== 'image_generation') throw new Error('Missing fixture source')
    source.importedSelection = { mode: 'fallback', snapshotId: imported.id, outputId: 'output-A' }
    const candidate = () =>
      canvasFrameCandidates(
        workflow,
        'video',
        'first_frame',
        false,
        context(),
        [imported],
        new Map([[key, projected]]),
      )[0]
    expect(candidate()?.cover?.selection.source).toEqual({
      kind: 'generation_artifact',
      runId: 'A-V2',
      artifactId: 'A-V2-1',
    })
    source.importedSelection = { ...source.importedSelection, mode: 'pinned' }
    expect(candidate()?.cover?.selection.source).toEqual({
      kind: 'imported',
      snapshotId: imported.id,
      outputId: 'output-A',
    })
  })

  it('keeps an imported original unknown while loading or after a preview request failure, never missing', () => {
    for (const state of ['loading', 'failed'] as const) {
      const candidate = canvasFrameCandidates(
        frameFixture(),
        'video',
        'first_frame',
        false,
        {},
        [imported],
        new Map(),
        new Map([[key, state]]),
      )[0]
      expect(candidate?.choices[0]?.originalAvailability).toBe('unknown')
      expect(candidate?.choices[0]?.previewStatus).toBe(state)
      expect(candidate?.choices[0]?.unavailable).toBeUndefined()
    }
  })

  it('separates Main-confirmed missing originals from available originals whose preview URL is absent', () => {
    const { mediaUrl, ...withoutUrl } = projected
    expect(mediaUrl).toBe('hoodmagic-image://artifact/ui-image-0')
    const candidates = (value: ImportedResultPreview) =>
      canvasFrameCandidates(frameFixture(), 'video', 'first_frame', false, {}, [imported], new Map([[key, value]]))[0]
        ?.choices[0]
    expect(candidates(withoutUrl)?.originalAvailability).toBe('available')
    expect(candidates(withoutUrl)?.unavailable).toBeUndefined()
    expect(candidates({ ...withoutUrl, availability: 'missing' })?.originalAvailability).toBe('missing')
    expect(candidates({ ...withoutUrl, availability: 'missing' })?.unavailable).toBe('Original unavailable')
  })

  it('uses the selected imported output identity and never revives it after the edge is disconnected', () => {
    const workflow = frameFixture()
    const node = workflow.nodes.find((item) => item.id === 'video') as WorkflowVideoGenerationNode
    node.data.frameInputs = {
      version: 1,
      slots: [
        {
          role: 'first_frame',
          sourceNodeId: 'A',
          edgeId: 'edge-A',
          source: { kind: 'imported', snapshotId: imported.id, outputId: 'output-A' },
        },
      ],
    }
    const inputs = selectedCanvasFrameInputs(workflow, node, false, {}, [imported], new Map([[key, projected]]))
    expect(inputs[0]?.identity).toBe('imported:snapshot-A:output-A')
    expect(inputs[0]?.previewUrl).toBe(projected.mediaUrl)
    workflow.edges = workflow.edges.filter((edge) => edge.id !== 'edge-A')
    const disconnected = selectedCanvasFrameInputs(workflow, node, false, {}, [imported], new Map([[key, projected]]))
    expect(disconnected[0]?.unavailable).toBe('Source disconnected; reconnect or select again')
    expect(disconnected[0]?.previewUrl).toBeUndefined()
    expect(node.data.frameInputs.slots[0]?.source).toEqual({
      kind: 'imported',
      snapshotId: imported.id,
      outputId: 'output-A',
    })
  })
})
