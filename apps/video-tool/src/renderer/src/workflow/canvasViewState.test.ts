import { describe, expect, it, vi } from 'vitest'

import {
  CANVAS_PANEL_WIDTH_LIMITS,
  type CanvasViewStateStorage,
  canvasViewStateKey,
  clampCanvasPanelWidth,
  parseCanvasViewState,
  readCanvasViewState,
  writeCanvasViewState,
} from './canvasViewState'

const storageFixture = (): CanvasViewStateStorage & { values: Map<string, string> } => {
  const values = new Map<string, string>()
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value)
    },
    removeItem: (key) => {
      values.delete(key)
    },
  }
}

describe('canvas view state', () => {
  it('shares one validated width contract with the Canvas UI', () => {
    expect(CANVAS_PANEL_WIDTH_LIMITS).toEqual({
      assets: { minimum: 220, maximum: 640, defaultValue: 276 },
      inspector: { minimum: 280, maximum: 800, defaultValue: 326 },
    })
    expect(clampCanvasPanelWidth('assets', 10)).toBe(220)
    expect(clampCanvasPanelWidth('inspector', 900)).toBe(800)
    expect(clampCanvasPanelWidth('inspector', Number.NaN)).toBe(326)
  })

  it('migrates the legacy document viewport once without mutating graph state', () => {
    const storage = storageFixture()
    const legacyViewport = { x: 120, y: -40, zoom: 0.8 }
    expect(readCanvasViewState('workflow-1', legacyViewport, storage)).toMatchObject({
      version: 2,
      workflowId: 'workflow-1',
      viewport: legacyViewport,
      panelWidths: {},
      sharedView: { enabled: false, revision: 0 },
      migration: { source: 'workflow-document-viewport' },
      updatedAt: '1970-01-01T00:00:00.000Z',
    })
    expect(storage.values.size).toBe(1)

    expect(readCanvasViewState('workflow-1', { x: 0, y: 0, zoom: 1 }, storage)).toMatchObject({
      viewport: legacyViewport,
      updatedAt: '1970-01-01T00:00:00.000Z',
    })
  })

  it('isolates viewport and selected node by workflow identity', () => {
    const storage = storageFixture()
    writeCanvasViewState(
      {
        workflowId: 'workflow/a',
        viewport: { x: 1, y: 2, zoom: 1.2 },
        selectedNodeId: 'node-1',
        panelWidths: { assets: 276, inspector: 326 },
        sharedView: { enabled: false, revision: 0 },
      },
      storage,
      () => '2026-07-29T00:00:00.000Z',
    )
    expect(storage.values.has(canvasViewStateKey('workflow/a'))).toBe(true)
    expect(readCanvasViewState('workflow/a', { x: 0, y: 0, zoom: 1 }, storage)).toMatchObject({
      selectedNodeId: 'node-1',
      viewport: { x: 1, y: 2, zoom: 1.2 },
      panelWidths: { assets: 276, inspector: 326 },
      sharedView: { enabled: false, revision: 0 },
    })
    expect(readCanvasViewState('workflow-b', { x: 9, y: 8, zoom: 0.9 }, storage)).toMatchObject({
      viewport: { x: 9, y: 8, zoom: 0.9 },
    })
  })

  it.each([
    null,
    {},
    { version: 3 },
    {
      version: 1,
      workflowId: 'workflow-1',
      viewport: { x: 0, y: 0, zoom: 3 },
      updatedAt: '2026-07-29T00:00:00.000Z',
    },
    {
      version: 1,
      workflowId: 'other-workflow',
      viewport: { x: 0, y: 0, zoom: 1 },
      updatedAt: '2026-07-29T00:00:00.000Z',
    },
  ])('rejects malformed or foreign state %#', (value) => {
    expect(parseCanvasViewState(value, 'workflow-1')).toBeUndefined()
  })

  it('migrates persisted v1 state to v2 and removes the legacy key', () => {
    const storage = storageFixture()
    const legacyKey = 'hoodmagic.canvas-view-state.v1:workflow-1'
    storage.values.set(
      legacyKey,
      JSON.stringify({
        version: 1,
        workflowId: 'workflow-1',
        viewport: { x: 3, y: 4, zoom: 1.1 },
        selectedNodeId: 'node-2',
        updatedAt: '2026-07-29T00:00:00.000Z',
      }),
    )

    expect(readCanvasViewState('workflow-1', { x: 0, y: 0, zoom: 1 }, storage)).toEqual({
      version: 2,
      workflowId: 'workflow-1',
      viewport: { x: 3, y: 4, zoom: 1.1 },
      selectedNodeId: 'node-2',
      panelWidths: {},
      sharedView: { enabled: false, revision: 0 },
      migration: { source: 'canvas-view-state-v1' },
      updatedAt: '2026-07-29T00:00:00.000Z',
    })
    expect(storage.values.has(legacyKey)).toBe(false)
    expect(storage.values.has(canvasViewStateKey('workflow-1'))).toBe(true)
  })

  it.each([
    { panelWidths: { assets: 219 }, sharedView: { enabled: false, revision: 0 } },
    { panelWidths: { inspector: 801 }, sharedView: { enabled: false, revision: 0 } },
    {
      panelWidths: {},
      sharedView: { enabled: false, revision: 0 },
      migration: { source: 'unknown-source' },
    },
  ])('rejects invalid v2 layout or sharing metadata %#', (metadata) => {
    expect(
      parseCanvasViewState(
        {
          version: 2,
          workflowId: 'workflow-1',
          viewport: { x: 0, y: 0, zoom: 1 },
          updatedAt: '2026-07-29T00:00:00.000Z',
          ...metadata,
        },
        'workflow-1',
      ),
    ).toBeUndefined()
  })

  it('refuses to persist out-of-range panel widths', () => {
    const storage = storageFixture()
    expect(() =>
      writeCanvasViewState(
        {
          workflowId: 'workflow-1',
          viewport: { x: 0, y: 0, zoom: 1 },
          panelWidths: { inspector: Number.POSITIVE_INFINITY },
        },
        storage,
      ),
    ).toThrow('Canvas view state is invalid.')
    expect(storage.values.size).toBe(0)
  })

  it('preserves panel widths when existing callers only update viewport or selection', () => {
    const storage = storageFixture()
    writeCanvasViewState(
      {
        workflowId: 'workflow-1',
        viewport: { x: 0, y: 0, zoom: 1 },
        panelWidths: { assets: 300, inspector: 420 },
        sharedView: { enabled: false, revision: 0 },
      },
      storage,
      () => '2026-07-29T00:00:00.000Z',
    )

    expect(
      writeCanvasViewState(
        {
          workflowId: 'workflow-1',
          viewport: { x: 20, y: 30, zoom: 0.9 },
          selectedNodeId: 'node-3',
        },
        storage,
        () => '2026-07-29T00:00:01.000Z',
      ),
    ).toMatchObject({
      viewport: { x: 20, y: 30, zoom: 0.9 },
      selectedNodeId: 'node-3',
      panelWidths: { assets: 300, inspector: 420 },
      sharedView: { enabled: false, revision: 0 },
    })
  })

  it('removes corrupt persisted data and safely falls back when storage fails', () => {
    const storage = storageFixture()
    storage.values.set(canvasViewStateKey('workflow-1'), '{not json')
    expect(readCanvasViewState('workflow-1', { x: 4, y: 5, zoom: 1 }, storage).viewport).toEqual({
      x: 4,
      y: 5,
      zoom: 1,
    })
    expect(storage.values.size).toBe(1)

    const failing = {
      getItem: vi.fn(() => {
        throw new Error('denied')
      }),
      setItem: vi.fn(() => {
        throw new Error('denied')
      }),
      removeItem: vi.fn(() => undefined),
    }
    expect(readCanvasViewState('workflow-1', { x: 7, y: 8, zoom: 0.7 }, failing).viewport).toEqual({
      x: 7,
      y: 8,
      zoom: 0.7,
    })
    expect(() =>
      writeCanvasViewState({ workflowId: 'workflow-1', viewport: { x: 0, y: 0, zoom: 1 } }, failing),
    ).toThrow('denied')
  })
})

describe('retired shared view compatibility', () => {
  it.each([{ enabled: true, revision: 9 }, { enabled: 'legacy', revision: -1 }, undefined])(
    'keeps local viewport, selection and panels through legacy load, local update and restart (%j)',
    (sharedView) => {
      const storage = storageFixture()
      const key = canvasViewStateKey('legacy-shared')
      const localFacts = {
        viewport: { x: 210, y: -45, zoom: 0.75 },
        selectedNodeId: 'video-result-4',
        panelWidths: { assets: 340, inspector: 460 },
      }
      storage.setItem(
        key,
        JSON.stringify({
          version: 2,
          workflowId: 'legacy-shared',
          ...localFacts,
          sharedView,
          updatedAt: '2026-09-20T00:00:00.000Z',
        }),
      )
      const restored = readCanvasViewState('legacy-shared', { x: 0, y: 0, zoom: 1 }, storage)
      expect(restored).toMatchObject({ ...localFacts, sharedView: { enabled: false, revision: 0 } })
      expect(JSON.parse(storage.getItem(key) ?? '{}')).toMatchObject({
        ...localFacts,
        sharedView: { enabled: false, revision: 0 },
      })
      writeCanvasViewState(
        {
          workflowId: 'legacy-shared',
          viewport: { x: 12, y: 34, zoom: 1.25 },
          selectedNodeId: 'text-2',
        },
        storage,
      )
      const restarted = readCanvasViewState('legacy-shared', { x: 0, y: 0, zoom: 1 }, storage)
      expect(restarted).toMatchObject({
        viewport: { x: 12, y: 34, zoom: 1.25 },
        selectedNodeId: 'text-2',
        panelWidths: localFacts.panelWidths,
        sharedView: { enabled: false, revision: 0 },
      })
    },
  )
})
