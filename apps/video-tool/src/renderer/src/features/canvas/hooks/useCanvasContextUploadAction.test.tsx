import { type AssetItem, createPrimaryWorkflow, type WorkflowVideoGenerationNode } from '@hoodmagic/video-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import type { VideoToolApi } from '../../../../../shared/video'
import { createHistory } from '../../../workflow/history'
import { useCanvasContextUploadAction } from './useCanvasContextUploadAction'

const lifecycle = vi.hoisted(() => ({ effects: [] as Array<() => undefined | (() => void)> }))
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useEffect: (effect: () => undefined | (() => void)) => lifecycle.effects.push(effect),
}))
const asset = (id: string) =>
  ({
    id,
    name: id,
    assetType: 'Image',
    status: 'Active',
    namespace: 'hoodmagic',
    assetUrl: `asset://${id}`,
  }) as AssetItem
const file = (name: string) => new File(['test'], name, { type: 'image/png' })
function harness(upload: VideoToolApi['uploadLocalAssetFile'], activeNodeIdRef?: { current: string | undefined }) {
  const workflow = createPrimaryWorkflow('upload')
  const node = workflow.nodes.find((n) => n.type === 'video_generation') as WorkflowVideoGenerationNode
  node.data.generationMode = 'reference'
  const historyRef = { current: createHistory({ ...workflow, nodes: [node], edges: [] }) }
  const commit = vi.fn((next) => {
    historyRef.current = createHistory(next)
    return true
  })
  const onError = vi.fn()
  let action: ReturnType<typeof useCanvasContextUploadAction> | undefined
  function Host() {
    action = useCanvasContextUploadAction({
      api: { uploadLocalAssetFile: upload } as VideoToolApi,
      commitDocument: commit,
      groupsRef: { current: [] },
      historyRef,
      ...(activeNodeIdRef ? { activeNodeIdRef } : {}),
      languageRef: { current: 'zh' },
      onError,
      onRefreshAssets: async () => {},
      onToast: () => {},
      persistenceRef: { current: { status: 'idle', acknowledgedRevision: 0 } },
      setUploadingAssetNodeIds: () => {},
      labels: { assetBound: 'done', assetTypeMismatch: 'mismatch' },
    })
    return null
  }
  lifecycle.effects = []
  renderToStaticMarkup(createElement(Host))
  const effects = [...lifecycle.effects]
  const cleanup = effects.map((effect) => effect())
  return {
    action: action!,
    historyRef,
    commit,
    onError,
    node,
    sync: () => effects[1]?.(),
    unmount: () =>
      cleanup.forEach((fn) => {
        fn?.()
      }),
  }
}
it('imports every selected file in order then commits one batch', async () => {
  const upload = vi.fn(async (input) => ({ cancelled: false, asset: asset(input.fileName) }))
  const h = harness(upload)
  await h.action(h.node.id, [file('a.png'), file('b.png'), file('c.png')], 'local', 'reference')
  expect(upload.mock.calls.map(([input]) => input.fileName)).toEqual(['a.png', 'b.png', 'c.png'])
  expect(h.commit).toHaveBeenCalledTimes(1)
  expect(h.historyRef.current.present.edges).toHaveLength(3)
})
it('ignores repeated upload activation while the same target is pending', async () => {
  let finish!: (value: unknown) => void
  const upload = vi.fn(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  ) as unknown as VideoToolApi['uploadLocalAssetFile']
  const h = harness(upload)
  const first = h.action(h.node.id, [file('a.png')], 'local', 'reference')
  await new Promise((resolve) => setTimeout(resolve, 0))
  const second = h.action(h.node.id, [file('b.png')], 'local', 'reference')
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(upload).toHaveBeenCalledTimes(1)
  finish({ cancelled: false, asset: asset('a.png') })
  await Promise.all([first, second])
})
it('invalidates an upload when selection leaves the target and returns before completion', async () => {
  let finish!: (value: Awaited<ReturnType<VideoToolApi['uploadLocalAssetFile']>>) => void
  const selected = { current: 'video-1' as string | undefined }
  const h = harness(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
    selected,
  )
  const upload = h.action(h.node.id, [file('a.png')], 'local', 'reference')
  await new Promise((resolve) => setTimeout(resolve, 0))
  selected.current = 'other-node'
  h.sync()
  selected.current = h.node.id
  h.sync()
  finish({ cancelled: false, asset: asset('a.png') })
  await upload
  expect(h.commit).not.toHaveBeenCalled()
})
it.each(['workflow', 'node', 'mode'] as const)('drops delayed imports after %s changes', async (change) => {
  let finish: (value: Awaited<ReturnType<VideoToolApi['uploadLocalAssetFile']>>) => void = () => {}
  const h = harness(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  const promise = h.action(h.node.id, [file('a.png')], 'local', 'reference')
  await new Promise((r) => setTimeout(r, 0))
  const current = h.historyRef.current.present
  h.historyRef.current = createHistory(
    change === 'workflow'
      ? { ...current, id: 'another' }
      : change === 'node'
        ? { ...current, nodes: [] }
        : { ...current, nodes: [{ ...h.node, data: { ...h.node.data, generationMode: 'edit' } }] },
  )
  finish({ cancelled: false, asset: asset('a') })
  await promise
  expect(h.commit).not.toHaveBeenCalled()
})
it('does not partially bind a batch when a later import is cancelled or fails', async () => {
  for (const result of [{ cancelled: true }, { errorMessage: 'failed' }]) {
    const upload = vi
      .fn()
      .mockResolvedValueOnce({ cancelled: false, asset: asset('a') })
      .mockResolvedValueOnce(result)
    const h = harness(upload)
    await h.action(h.node.id, [file('a.png'), file('b.png')], 'local', 'reference')
    expect(h.commit).not.toHaveBeenCalled()
    expect(h.historyRef.current.present.edges).toHaveLength(0)
  }
})
it('a fresh upload after a context cancellation supersedes the invalidated old operation', async () => {
  let finish: (value: Awaited<ReturnType<VideoToolApi['uploadLocalAssetFile']>>) => void = () => {}
  const upload = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    .mockResolvedValueOnce({ cancelled: false, asset: asset('new') })
  const h = harness(upload)
  const old = h.action(h.node.id, [file('old.png')], 'local', 'reference')
  await new Promise((r) => setTimeout(r, 0))
  const original = h.historyRef.current
  h.historyRef.current = createHistory({ ...original.present, id: 'another-workflow' })
  h.sync()
  h.historyRef.current = original
  h.sync()
  await h.action(h.node.id, [file('new.png')], 'local', 'reference')
  finish({ cancelled: false, asset: asset('old') })
  await old
  expect(h.commit).toHaveBeenCalledTimes(1)
  expect(h.historyRef.current.present.nodes.some((n) => 'assetId' in n.data && n.data.assetId === 'old')).toBe(false)
})

it.each(['unmount', 'leave_return'] as const)('invalidates asynchronous import across %s', async (change) => {
  let finish: (value: Awaited<ReturnType<VideoToolApi['uploadLocalAssetFile']>>) => void = () => {}
  const h = harness(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  const action = h.action(h.node.id, [file('old.png')], 'local', 'reference')
  await new Promise((resolve) => setTimeout(resolve, 0))
  if (change === 'unmount') h.unmount()
  else {
    const original = h.historyRef.current
    h.historyRef.current = createHistory({
      ...original.present,
      nodes: [{ ...h.node, data: { ...h.node.data, generationMode: 'edit' } }],
    })
    h.sync()
    h.historyRef.current = original
    h.sync()
  }
  finish({ cancelled: false, asset: asset('old') })
  await action
  expect(h.commit).not.toHaveBeenCalled()
})
