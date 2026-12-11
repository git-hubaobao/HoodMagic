import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import type { DragEvent as ReactDragEvent } from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { CANVAS_ASSET_DRAG_MIME, CANVAS_TEXT_LIBRARY_DRAG_MIME } from '../../../workflow/canvasCommandModel'
import { createHistory } from '../../../workflow/history'
import { useCanvasAssetDropActions } from './useCanvasAssetDropActions'

const mountHook = <T,>(useHook: () => T): T => {
  let result: T | undefined
  const Harness = () => {
    result = useHook()
    return null
  }
  renderToStaticMarkup(createElement(Harness))
  if (result === undefined) throw new Error('Hook harness did not render.')
  return result
}

type HookOptions = Parameters<typeof useCanvasAssetDropActions>[0]

const createHarness = (overrides: Partial<HookOptions> = {}) => {
  const workflow = createPrimaryWorkflow('project-1', '2026-07-29T00:00:00.000Z')
  const addAsset = vi.fn()
  const addTextLibraryItem = vi.fn()
  const closeCanvasMenu = vi.fn()
  const screenToFlowPosition = vi.fn(({ x, y }) => ({ x: x - 100, y: y - 50 }))
  const actions = mountHook(() =>
    useCanvasAssetDropActions({
      addAsset,
      addTextLibraryItem,
      closeCanvasMenu,
      historyRef: { current: createHistory(workflow) },
      mutationsDisabled: false,
      nodeCapacityAvailable: true,
      persistenceRef: { current: { status: 'idle', acknowledgedRevision: workflow.revision } },
      screenToFlowPosition,
      ...overrides,
    }),
  )
  return { actions, addAsset, addTextLibraryItem, closeCanvasMenu, screenToFlowPosition }
}

const dropEvent = (assetId: string, textLibraryItemId = ''): ReactDragEvent<HTMLDivElement> =>
  ({
    clientX: 460,
    clientY: 310,
    dataTransfer: {
      getData: vi.fn((type: string) =>
        type === CANVAS_ASSET_DRAG_MIME ? assetId : type === CANVAS_TEXT_LIBRARY_DRAG_MIME ? textLibraryItemId : '',
      ),
    },
    preventDefault: vi.fn(),
  }) as unknown as ReactDragEvent<HTMLDivElement>

describe('useCanvasAssetDropActions', () => {
  it('projects a valid asset drop into flow coordinates', () => {
    const { actions, addAsset, closeCanvasMenu, screenToFlowPosition } = createHarness()
    const event = dropEvent('asset-1')

    actions.handleDrop(event)

    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(closeCanvasMenu).toHaveBeenCalledOnce()
    expect(screenToFlowPosition).toHaveBeenCalledExactlyOnceWith({ x: 460, y: 310 })
    expect(addAsset).toHaveBeenCalledExactlyOnceWith('asset-1', { x: 360, y: 260 })
  })

  it('routes a text-library drop through the dedicated controlled insertion callback', () => {
    const { actions, addAsset, addTextLibraryItem } = createHarness()
    actions.handleDrop(dropEvent('', 'text-library-1'))

    expect(addAsset).not.toHaveBeenCalled()
    expect(addTextLibraryItem).toHaveBeenCalledWith('text-library-1', { x: 360, y: 260 })
  })

  it('does not insert empty payloads or drops while persistence is conflicted', () => {
    const empty = createHarness()
    empty.actions.handleDrop(dropEvent(''))
    expect(empty.addAsset).not.toHaveBeenCalled()

    const conflicted = createHarness({
      persistenceRef: { current: { status: 'conflict', acknowledgedRevision: 0 } },
    })
    conflicted.actions.handleDrop(dropEvent('asset-1'))
    expect(conflicted.closeCanvasMenu).toHaveBeenCalledOnce()
    expect(conflicted.screenToFlowPosition).not.toHaveBeenCalled()
    expect(conflicted.addAsset).not.toHaveBeenCalled()
  })

  it('advertises copy only when mutations and node capacity allow a drop', () => {
    const allowed = createHarness()
    const allowedEvent = {
      dataTransfer: { dropEffect: 'none' },
      preventDefault: vi.fn(),
    } as unknown as ReactDragEvent<HTMLDivElement>
    allowed.actions.handleDragOver(allowedEvent)
    expect(allowedEvent.dataTransfer.dropEffect).toBe('copy')

    const disabled = createHarness({ mutationsDisabled: true })
    const disabledEvent = {
      dataTransfer: { dropEffect: 'copy' },
      preventDefault: vi.fn(),
    } as unknown as ReactDragEvent<HTMLDivElement>
    disabled.actions.handleDragOver(disabledEvent)
    expect(disabledEvent.dataTransfer.dropEffect).toBe('none')
  })
})
