import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AnimationApi, AnimationDocument, AnimationSave } from '../../../../shared/animation/contracts'
import { createAnimationContent } from '../../../../shared/animation/model'
import { AnimationEditorController } from './AnimationEditorController'

afterEach(() => vi.useRealTimers())
const first = (): AnimationDocument => ({ id: 'animation-test', revision: 1, content: createAnimationContent('First', 'title', (id) => id), createdAt: '2026-11-07', updatedAt: '2026-11-07' })
describe('animation editor save barrier', () => {
  it('renews its Main lease, pins owner saves and releases only after the save barrier completes', async () => {
    vi.useFakeTimers()
    let doc = first(), releaseSave!: () => void
    const waiting = new Promise<void>(resolve => { releaseSave = resolve }), editorLease = vi.fn(async (_input: Parameters<AnimationApi['editorLease']>[0]) => {}), save = vi.fn(async (input: AnimationSave) => { await waiting; doc = { ...doc, revision: doc.revision + 1, content: input.content }; return doc })
    const controller = new AnimationEditorController({ get: async () => doc, editorLease, save } as unknown as AnimationApi)
    await controller.open(doc.id)
    expect(editorLease).toHaveBeenLastCalledWith({ animationId: doc.id, editorId: controller.editorId, action: 'acquire' })
    await vi.advanceTimersByTimeAsync(10000); expect(editorLease).toHaveBeenCalledTimes(2)
    controller.edit(value => ({ ...value, title: 'Saved before closing' })); const closing = controller.close(); await Promise.resolve(); await Promise.resolve()
    expect(save.mock.calls[0]?.[0].editorId).toBe(controller.editorId)
    expect(editorLease.mock.calls.some(call => call[0].action === 'release')).toBe(false)
    releaseSave(); await closing
    expect(editorLease).toHaveBeenLastCalledWith({ animationId: doc.id, editorId: controller.editorId, action: 'release' })
    await vi.advanceTimersByTimeAsync(20000); expect(editorLease).toHaveBeenCalledTimes(3); expect(doc.content.title).toBe('Saved before closing'); controller.dispose()
  })
  it('keeps manual history across a conversation unless the work changed', async () => {
    let doc = first()
    const controller = new AnimationEditorController({
      get: async () => doc,
      save: async (input: AnimationSave) => (doc = { ...doc, revision: doc.revision + 1, content: input.content }),
    } as unknown as AnimationApi)
    await controller.open(doc.id)
    controller.edit(content => ({ ...content, title: 'Manual edit' }))
    await controller.close()
    await controller.open(doc.id)
    controller.undo()
    expect(controller.getSnapshot().draft?.title).toBe('First')
    controller.redo()
    expect(controller.getSnapshot().draft?.title).toBe('Manual edit')
    await controller.close()
    doc = { ...doc, revision: doc.revision + 1, content: { ...doc.content, title: 'Agent edit' } }
    await controller.open(doc.id)
    controller.undo()
    expect(controller.getSnapshot().draft?.title).toBe('Agent edit')
    controller.dispose()
  })
  it('allows continued editing in a saved copy after losing the original editor lease', async () => {
    vi.useFakeTimers()
    const original = first(), copy = { ...first(), id: 'animation-copy' }, docs = new Map([[original.id, original], [copy.id, copy]])
    let lost = false
    const api = { get: async (id: string) => docs.get(id)!, editorLease: async (input: Parameters<AnimationApi['editorLease']>[0]) => { if (lost && input.animationId === original.id && input.action === 'acquire') throw new Error('animation_manual_lease_active') }, create: async () => copy, save: async (input: AnimationSave) => { if (input.animationId === original.id) throw new Error('animation_manual_lease_active'); const saved = { ...docs.get(input.animationId)!, revision: input.expectedRevision + 1, content: input.content }; docs.set(saved.id, saved); return saved } } as unknown as AnimationApi
    const controller = new AnimationEditorController(api)
    await controller.open(original.id); controller.edit(value => ({ ...value, title: 'Preserved draft' })); lost = true
    await vi.advanceTimersByTimeAsync(10000); expect(controller.getSnapshot().error).toBe('animation_manual_lease_active')
    await controller.saveCopyAndOpen(); expect(controller.getSnapshot().document?.id).toBe(copy.id)
    controller.edit(value => ({ ...value, title: 'Continue in copy' })); await controller.prepare()
    expect(controller.getSnapshot().document?.content.title).toBe('Continue in copy'); expect(original.content.title).toBe('First'); controller.dispose()
  })
  it('holds IME text and retains a failed draft with the same operation identity for retry', async () => {
    vi.useFakeTimers()
    let fail = true, doc = first()
    const save = vi.fn(async (input: AnimationSave) => { if (fail) throw new Error('disk-full'); doc = { ...doc, content: input.content, revision: doc.revision + 1 }; return doc })
    const controller = new AnimationEditorController({ get: async () => doc, save } as unknown as AnimationApi)
    await controller.open(doc.id); controller.composing(true); controller.edit((value) => ({ ...value, title: '中文输入' }))
    await vi.advanceTimersByTimeAsync(2000); expect(save).not.toHaveBeenCalled(); await expect(controller.prepare()).rejects.toThrow('animation_composition_pending')
    controller.composing(false); await expect(controller.prepare()).rejects.toThrow('disk-full')
    expect(controller.getSnapshot().draft?.title).toBe('中文输入'); expect(controller.getSnapshot().dirty).toBe(true)
    const op = save.mock.calls[0]![0].operationId
    fail = false; await controller.prepare()
    expect(save.mock.calls[1]![0].operationId).toBe(op); expect(controller.getSnapshot().dirty).toBe(false)
    controller.dispose()
  })
  it('saves edits made during an in-flight acknowledgement as the next revision', async () => {
    vi.useFakeTimers()
    let doc = first(), release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve }), save = vi.fn(async (input: AnimationSave) => { if (input.expectedRevision === 1) await gate; doc = { ...doc, revision: doc.revision + 1, content: input.content }; return doc })
    const controller = new AnimationEditorController({ get: async () => doc, save } as unknown as AnimationApi)
    await controller.open(doc.id); controller.edit((value) => ({ ...value, title: 'First edit' })); const pending = controller.save(); await Promise.resolve(); controller.edit((value) => ({ ...value, title: 'Second edit' })); release(); await pending; await controller.prepare()
    expect(save).toHaveBeenCalledTimes(2); expect(save.mock.calls[1]![0].expectedRevision).toBe(2); expect(doc.content.title).toBe('Second edit')
    controller.undo(); expect(controller.getSnapshot().draft?.title).toBe('First edit'); controller.redo(); expect(controller.getSnapshot().draft?.title).toBe('Second edit'); controller.dispose()
  })
  it('automatically saves title and code after composition ends, including a later final input event', async () => {
    vi.useFakeTimers()
    let doc = first()
    const save = vi.fn(async (input: AnimationSave) => { doc = { ...doc, revision: doc.revision + 1, content: input.content }; return doc })
    const controller = new AnimationEditorController({ get: async () => doc, save } as unknown as AnimationApi)
    await controller.open(doc.id); controller.composing(true)
    controller.edit(value => ({ ...value, title: '输入中', source: 'function render(context: AnimationContext) {} // 输入中' }))
    await vi.advanceTimersByTimeAsync(1500); expect(save).not.toHaveBeenCalled()
    controller.composing(false)
    await vi.advanceTimersByTimeAsync(20)
    controller.edit(value => ({ ...value, title: '最终汉字', source: 'function render(context: AnimationContext) {} // 最终汉字' }))
    await vi.advanceTimersByTimeAsync(900)
    expect(save).toHaveBeenCalledTimes(1); expect(doc.content.title).toBe('最终汉字'); expect(doc.content.source).toContain('最终汉字')
    expect(controller.getSnapshot().dirty).toBe(false); controller.dispose()
  })
})
