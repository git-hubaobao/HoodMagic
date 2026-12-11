import type { CanvasOperation, WorkflowDocument } from '@hoodmagic/video-core'
import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import type { ProviderRuntimeCatalogPublicDto } from '../../../../../shared/video'
import type { CanvasPoint } from '../../../workflow/canvasCommandModel'
import { createHistory } from '../../../workflow/history'
import { canvasVideoDefaults } from '../CanvasVideoDefaults'
import { useCanvasGeneratorCreationActions } from './useCanvasGeneratorCreationActions'

const emptyCatalog: ProviderRuntimeCatalogPublicDto = {
  schemaVersion: 1,
  models: [],
  retiredModels: [],
  defaults: {},
}

const canvasReadyVideoCatalog: ProviderRuntimeCatalogPublicDto = {
  schemaVersion: 1,
  models: [
    {
      modelConfigId: 'video-model-config',
      mediaKind: 'video',
      display: { groupLabel: 'Video', modelLabel: 'Reviewed video model' },
      capabilities: {
        supportedResolutions: ['480p', '720p'],
        supportedRatios: ['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
        durationMin: 4,
        durationMax: 15,
        allowSmartDuration: true,
        supportsAudio: true,
        supportsWebSearch: true,
        supportsLastFrame: true,
        supportsOmniReference: true,
        supportsFirstFrame: true,
        supportsFirstLastFrame: true,
      },
      readiness: 'ready',
      surfaces: { chat: 'ready', canvas: 'ready' },
    },
  ],
  retiredModels: [],
  defaults: { video: 'video-model-config' },
}

const canvasReadyImageCatalog: ProviderRuntimeCatalogPublicDto = {
  schemaVersion: 1,
  models: [
    {
      modelConfigId: 'image-model-config',
      mediaKind: 'image',
      display: { groupLabel: 'Image', modelLabel: 'Reviewed image model' },
      capabilities: {
        textToImage: true,
        referenceImage: true,
        maskedEdit: false,
        maxReferenceImages: 1,
        supportedSizes: ['1536x2048'],
        defaultSize2k: '1536x2048',
        supportedQualities: ['auto'],
        supportedFormats: ['png'],
        maxOutputCount: 1,
      },
      readiness: 'ready',
      surfaces: { chat: 'ready', canvas: 'ready' },
    },
  ],
  retiredModels: [],
  defaults: { image: 'image-model-config' },
}

describe('useCanvasGeneratorCreationActions', () => {
  it('creates editable Image, Video, and Audio nodes before a Canvas-ready model is configured', () => {
    const initial = createCanvasPrimaryWorkflow('unconfigured-generators', '2026-08-07T00:00:00.000Z')
    const historyRef = { current: createHistory(initial) }
    const commits: Array<Readonly<{ next: WorkflowDocument; operationTypes: readonly string[] }>> = []
    const commitDocument = vi.fn((next: WorkflowDocument, operations: readonly CanvasOperation[]): boolean => {
      commits.push({ next, operationTypes: operations.map((operation) => operation.type) })
      historyRef.current = createHistory(next)
      return true
    })
    const onError = vi.fn()
    const selectCanvasNodes = vi.fn()
    let actions:
      | Readonly<{
          addAudio: (position: CanvasPoint) => void
          addImage: (position: CanvasPoint) => void
          addVideo: (position: CanvasPoint) => void
        }>
      | undefined
    const Harness = () => {
      actions = useCanvasGeneratorCreationActions({
        commitDocument,
        historicalRunNodeIds: new Set(),
        historyRef,
        languageRef: { current: 'en' },
        providerRuntimeCatalog: emptyCatalog,
        onError,
        selectCanvasNodes,
        selectedEdgeIdsRef: { current: new Set() },
        setSelectedEdgeIds: vi.fn(),
        videoDefaults: canvasVideoDefaults,
      })
      return null
    }
    renderToStaticMarkup(createElement(Harness))
    if (!actions) throw new Error('Generator creation actions were not initialized.')

    actions.addImage({ x: 240, y: 180 })
    actions.addVideo({ x: 520, y: 180 })
    actions.addAudio({ x: 800, y: 180 })

    expect(onError).not.toHaveBeenCalled()
    expect(commits).toHaveLength(3)
    expect(historyRef.current.present.nodes.map((node) => node.type)).toEqual([
      'image_generation',
      'video_generation',
      'audio_generation',
    ])
    expect(historyRef.current.present.nodes[0]?.data).toMatchObject({
      providerProfileId: '',
      modelConfigId: '',
    })
    expect(historyRef.current.present.nodes[1]?.data).toHaveProperty('modelConfigId', '')
    expect(historyRef.current.present.nodes[2]?.data).toHaveProperty('modelConfigId', '')
    expect(selectCanvasNodes).toHaveBeenCalledTimes(3)
  })

  it('keeps the stable Canvas defaults when a Fast model exposes its full supported range', () => {
    const initial = createCanvasPrimaryWorkflow('configured-video-generator', '2026-09-04T00:00:00.000Z')
    const historyRef = { current: createHistory(initial) }
    const commits: WorkflowDocument[] = []
    const commitDocument = vi.fn((next: WorkflowDocument): boolean => {
      commits.push(next)
      historyRef.current = createHistory(next)
      return true
    })
    const onError = vi.fn()
    let actions: Readonly<{ addVideo: (position: CanvasPoint) => void }> | undefined
    const Harness = () => {
      actions = useCanvasGeneratorCreationActions({
        commitDocument,
        historicalRunNodeIds: new Set(),
        historyRef,
        languageRef: { current: 'en' },
        providerRuntimeCatalog: canvasReadyVideoCatalog,
        onError,
        selectCanvasNodes: vi.fn(),
        selectedEdgeIdsRef: { current: new Set() },
        setSelectedEdgeIds: vi.fn(),
        videoDefaults: canvasVideoDefaults,
      })
      return null
    }
    renderToStaticMarkup(createElement(Harness))
    if (!actions) throw new Error('Generator creation actions were not initialized.')

    actions.addVideo({ x: 520, y: 180 })

    expect(onError).not.toHaveBeenCalled()
    expect(commits).toHaveLength(1)
    const node = commits[0]?.nodes.at(-1)
    expect(node).toMatchObject({
      type: 'video_generation',
      data: {
        modelConfigId: 'video-model-config',
        resolution: '720p',
        ratio: 'adaptive',
        duration: 5,
        generateAudio: false,
        enableWebSearch: false,
      },
    })
    if (node?.type !== 'video_generation') throw new Error('Expected a Video generation node.')
    expect(node.data).not.toHaveProperty('provider')
    expect(node.data).not.toHaveProperty('model')
  })

  it('uses the reviewed Main-projected image default instead of a generic draft size', () => {
    const initial = createCanvasPrimaryWorkflow('configured-image-generator', '2026-09-08T00:00:00.000Z')
    const historyRef = { current: createHistory(initial) }
    const commits: WorkflowDocument[] = []
    const commitDocument = vi.fn((next: WorkflowDocument): boolean => {
      commits.push(next)
      historyRef.current = createHistory(next)
      return true
    })
    let actions: Readonly<{ addImage: (position: CanvasPoint) => void }> | undefined
    const Harness = () => {
      actions = useCanvasGeneratorCreationActions({
        commitDocument,
        historicalRunNodeIds: new Set(),
        historyRef,
        languageRef: { current: 'en' },
        providerRuntimeCatalog: canvasReadyImageCatalog,
        onError: vi.fn(),
        selectCanvasNodes: vi.fn(),
        selectedEdgeIdsRef: { current: new Set() },
        setSelectedEdgeIds: vi.fn(),
        videoDefaults: canvasVideoDefaults,
      })
      return null
    }
    renderToStaticMarkup(createElement(Harness))
    if (!actions) throw new Error('Generator creation actions were not initialized.')

    actions.addImage({ x: 240, y: 180 })

    expect(commits).toHaveLength(1)
    expect(commits[0]?.nodes.at(-1)).toMatchObject({
      type: 'image_generation',
      data: {
        modelConfigId: 'image-model-config',
        size: '1536x2048',
        aspectRatio: 'smart',
        resolutionTier: '2k',
      },
    })
  })
})
