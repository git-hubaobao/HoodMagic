import { type AssetItem, createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { createHistory } from '../../../workflow/history'
import { useCanvasAssetBindingActions } from './useCanvasAssetBindingActions'

it.each(['project', 'mode', 'cancel', 'new-picker', 'result'] as const)(
  'does not close, focus or notify another picker after a delayed Main bind: %s',
  async (change) => {
    const origin = createPrimaryWorkflow('binding-owner')
    const historyRef = { current: createHistory(origin) }
    const target = { nodeId: 'video-1', mediaType: 'Video' as const }
    const targetRef = { current: target as typeof target | undefined }
    let finish!: (result: unknown) => void
    let materialAllowed = true
    const onToast = vi.fn()
    const onError = vi.fn()
    const focus = vi.fn()
    const setVisibility = vi.fn()
    let actions!: ReturnType<typeof useCanvasAssetBindingActions>
    const Host = () => {
      actions = useCanvasAssetBindingActions({
        api: {
          bindAndAdoptCanvasAsset: () =>
            new Promise((resolve) => {
              finish = resolve
            }),
        } as never,
        historyRef,
        canReplaceMaterial: () => materialAllowed,
        assetBindingTargetRef: targetRef,
        assetsRef: { current: [] },
        languageRef: { current: 'en' },
        labels: { assetBound: 'Done', assetDetached: 'Detached', assetTypeMismatch: 'Mismatch' },
        onError,
        onToast,
        selectCanvasNodes: focus,
        scheduleCanvasNodeFocus: focus,
        setAssetBindingTarget: () => {},
        setAssetDrawerVisibility: setVisibility,
        setAssetFilter: () => {},
        setAssetSearch: () => {},
      })
      return null
    }
    renderToStaticMarkup(createElement(Host))
    const pending = actions.bindAssetItem('video-1', {
      id: 'clip',
      name: 'Clip',
      assetType: 'Video',
      assetUrl: 'asset://clip',
      status: 'Active',
    } as AssetItem)
    if (change === 'project') historyRef.current = createHistory({ ...origin, id: 'another', projectId: 'another' })
    if (change === 'mode')
      historyRef.current = createHistory({
        ...origin,
        nodes: origin.nodes.map((node) =>
          node.type === 'video_generation' ? { ...node, data: { ...node.data, generationMode: 'extend' } } : node,
        ),
      })
    if (change === 'cancel') {
      actions.cancelAssetPicker()
      setVisibility.mockClear()
      focus.mockClear()
    }
    if (change === 'new-picker') targetRef.current = { ...target }
    if (change === 'result') materialAllowed = false
    finish({ ok: true, workflowId: origin.id, nodeId: 'video-1', assetId: 'clip', workflowRevision: 2 })
    expect(await pending).toBe(false)
    expect(setVisibility).not.toHaveBeenCalled()
    expect(focus).not.toHaveBeenCalled()
    expect(onToast).not.toHaveBeenCalled()
    expect(onError).not.toHaveBeenCalled()
  },
)

it.each([true, false])('accepts an own conversion event before reply only while the library choice still owns its picker: %s', async ownerRemains => {
  const origin = createPrimaryWorkflow('library-binding-owner'), historyRef = { current: createHistory(origin) }
  const targetRef = { current: { nodeId: 'video-1', mediaType: 'Video' as const } }
  let finish!: (result: unknown) => void, commandId = '', contextUnchanged = true, stillOwned = true
  const setVisibility = vi.fn(), focus = vi.fn(), onToast = vi.fn(), onError = vi.fn()
  let actions!: ReturnType<typeof useCanvasAssetBindingActions>
  const Host = () => {
    actions = useCanvasAssetBindingActions({
      api: { bindAndAdoptCanvasAsset: (command: { commandId: string }) => { commandId = command.commandId; return new Promise(resolve => { finish = resolve }) } } as never,
      historyRef, assetBindingTargetRef: targetRef, assetsRef: { current: [] }, languageRef: { current: 'en' },
      labels: { assetBound: 'Done', assetDetached: 'Detached', assetTypeMismatch: 'Mismatch' }, onError, onToast,
      selectCanvasNodes: focus, scheduleCanvasNodeFocus: focus, setAssetBindingTarget: () => {}, setAssetDrawerVisibility: setVisibility, setAssetFilter: () => {}, setAssetSearch: () => {},
    })
    return null
  }
  renderToStaticMarkup(createElement(Host))
  const pending = actions.bindAssetItem('video-1', { id: 'clip', name: 'Clip', assetType: 'Video', assetUrl: 'hoodmagic-media://artifact/clip', status: 'Active' }, () => contextUnchanged, undefined, () => stillOwned)
  historyRef.current = createHistory({ ...origin, revision: origin.revision + 1, appliedCanvasCommands: [{ commandId }], nodes: origin.nodes.map(node => node.id === 'video-1' ? { ...node, type: 'video_asset', data: { label: 'Committed clip', assetId: 'clip' } } : node) } as unknown as WorkflowDocument)
  contextUnchanged = false
  stillOwned = ownerRemains
  finish({ ok: true, workflowId: origin.id, workflowRevision: origin.revision + 1, nodeId: 'video-1', assetId: 'clip' })
  expect(await pending).toBe(ownerRemains)
  expect(setVisibility).toHaveBeenCalledTimes(ownerRemains ? 1 : 0)
  expect(onToast).toHaveBeenCalledTimes(ownerRemains ? 1 : 0)
  expect(onError).not.toHaveBeenCalled()
})
