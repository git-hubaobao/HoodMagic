import {
  type CanvasOperation,
  createPrimaryWorkflow,
  reduceCanvasOperations,
  type WorkflowDocument,
} from '@hoodmagic/video-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { createHistory } from '../../../workflow/history'
import { useCanvasBasicNodeCreationActions } from './useCanvasBasicNodeCreationActions'

const runtimeCatalog = {
  schemaVersion: 1 as const,
  models: [
    {
      modelConfigId: 'model-text',
      mediaKind: 'text' as const,
      display: { groupLabel: 'Text', modelLabel: 'Text model' },
      capabilities: { supportsImageInput: false, maxInputChars: 0 },
      readiness: 'ready' as const,
      surfaces: { chat: 'not_applicable' as const, canvas: 'ready' as const },
    },
  ],
  retiredModels: [],
  defaults: { text: 'model-text' },
}

describe('useCanvasBasicNodeCreationActions', () => {
  it('commits an editable text node when no Canvas-ready text model is configured', () => {
    const seeded = createPrimaryWorkflow('text-empty-catalog', '2026-08-06T00:00:00.000Z')
    const empty: WorkflowDocument = { ...seeded, nodes: [], edges: [] }
    const historyRef = { current: createHistory(empty) }
    const commitDocument = vi.fn((next: WorkflowDocument) => {
      historyRef.current = createHistory(next)
      return true
    })
    const onError = vi.fn()
    let addText: ((anchor: Readonly<{ x: number; y: number }>) => void) | undefined
    const Harness = () => {
      ;({ addText } = useCanvasBasicNodeCreationActions({
        commitDocument,
        historyRef,
        languageRef: { current: 'en' },
        onError,
        providerRuntimeCatalog: {
          ...runtimeCatalog,
          models: [],
          defaults: {},
        },
        selectCanvasNodes: vi.fn(),
        selectedEdgeIdsRef: { current: new Set() },
        setSelectedEdgeIds: vi.fn(),
      }))
      return null
    }
    renderToStaticMarkup(createElement(Harness))
    if (!addText) throw new Error('Text creation action was not initialized.')

    addText({ x: 240, y: 180 })

    expect(commitDocument).toHaveBeenCalledOnce()
    expect(onError).not.toHaveBeenCalled()
    expect(historyRef.current.present.nodes.at(-1)).toMatchObject({
      type: 'text_generation',
      data: { providerId: '', model: '', modelConfigId: '' },
    })
  })

  it('commits a prefilled TXT node through the semantic add-node operation', () => {
    const seeded = createPrimaryWorkflow('text-library-insertion', '2026-08-06T00:00:00.000Z')
    const empty: WorkflowDocument = { ...seeded, nodes: [], edges: [] }
    const historyRef = { current: createHistory(empty) }
    const commits: Array<Readonly<{ next: WorkflowDocument; operations: readonly CanvasOperation[] }>> = []
    const commitDocument = vi.fn((next: WorkflowDocument, operations: readonly CanvasOperation[]): boolean => {
      commits.push({ next, operations })
      return true
    })
    let addTextDocument:
      | ((title: string, documentText: string, anchor: Readonly<{ x: number; y: number }>) => void)
      | undefined
    const Harness = () => {
      ;({ addTextDocument } = useCanvasBasicNodeCreationActions({
        commitDocument,
        historyRef,
        languageRef: { current: 'en' },
        onError: vi.fn(),
        providerRuntimeCatalog: runtimeCatalog,
        selectCanvasNodes: vi.fn(),
        selectedEdgeIdsRef: { current: new Set() },
        setSelectedEdgeIds: vi.fn(),
      }))
      return null
    }
    renderToStaticMarkup(createElement(Harness))
    if (!addTextDocument) throw new Error('Text insertion action was not initialized.')

    addTextDocument('Launch brief', '# Launch\nCopy', { x: 240, y: 180 })

    expect(commits).toHaveLength(1)
    const committed = commits[0]
    if (!committed) throw new Error('Text insertion did not commit.')
    expect(committed.operations.map((operation) => operation.type)).toEqual(['add_nodes'])
    const textNode = committed.next.nodes[0]
    expect(textNode).toMatchObject({
      type: 'text_generation',
      data: {
        label: 'Launch brief',
        labelMode: 'custom',
        documentText: '# Launch\nCopy',
        modelConfigId: 'model-text',
      },
    })
    expect(reduceCanvasOperations(empty, committed.operations).workflow).toEqual(committed.next)
  })
})
