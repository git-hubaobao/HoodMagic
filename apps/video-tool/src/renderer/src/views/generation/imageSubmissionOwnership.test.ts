import { describe, expect, it, vi } from 'vitest'
import type { ImageTask } from '@hoodmagic/image-core'
import type { RuntimeImageSubmissionState } from './imageComposerContracts'
import type { StagedReferenceTrayItem } from '../../image/imageReferenceModel'
import { createImageComposerActionController } from './imageComposerActions'

const reference = (referenceId: string): StagedReferenceTrayItem => ({ source: 'staged_file', referenceId, name: 'reference.png', mimeType: 'image/png', size: 128, width: 32, height: 32, expiresAt: '2099-01-01T00:00:00.000Z', retention: 'chat_draft' })
const state = (references: StagedReferenceTrayItem[]): RuntimeImageSubmissionState => ({
  prompt: 'Image A', providerProfileId: 'profile', modelConfigId: 'model', size: '1024x1024', quality: 'high', outputFormat: 'png', count: 1, referenceImages: references,
  providerProfiles: [{ id: 'profile', name: 'Fixture', enabled: true, models: [{ id: 'model', label: 'Fixture', capabilities: { textToImage: true, referenceImage: true, maskedEdit: false }, supportedSizes: ['1024x1024'], supportedQualities: ['high'], supportedFormats: ['png'], maxReferenceImages: 2, maxOutputCount: 1 }] }],
})

function harness() {
  let revision = 0
  let resolve!: (task: ImageTask) => void
  const createImageTask = vi.fn(() => new Promise<ImageTask>((done) => { resolve = done }))
  const onPromptChange = vi.fn()
  const onReferencesChange = vi.fn()
  const onTaskCreated = vi.fn()
  const controller = createImageComposerActionController({
    preserveDraftReferencesOnDispose: true, getDraftRevision: () => revision,
    createImageTask, getMaxReferenceImages: () => 2,
    stageArtifactReference: async () => reference('staged'), releaseReferences: async () => {},
    onPromptChange, onReferencesChange, onTaskCreated, onSubmittingChange: vi.fn(),
  })
  return { controller, createImageTask, onPromptChange, onReferencesChange, onTaskCreated, resolve: () => resolve({ id: 'accepted-image-A' } as ImageTask), edit: () => { revision += 1 } }
}

describe('image acceptance draft revision (F10)', () => {
  it('keeps a newer prompt and replacement references when an older task is accepted', async () => {
    const h = harness()
    h.controller.syncReferences([reference('A')])
    const pending = h.controller.submit({ state: state([reference('A')]), workspaceItemId: 'chat-A' })
    h.edit()
    h.controller.syncReferences([reference('B')])
    h.resolve()
    await expect(pending).resolves.toMatchObject({ ok: true, task: { id: 'accepted-image-A' } })
    expect(h.onPromptChange).not.toHaveBeenCalled()
    expect(h.onReferencesChange).not.toHaveBeenCalled()
    expect(h.onTaskCreated).toHaveBeenCalledOnce()
  })

  it('does not settle a reference still owned by a changed draft', async () => {
    const h = harness()
    h.controller.syncReferences([reference('A')])
    const pending = h.controller.submit({ state: state([reference('A')]), workspaceItemId: 'chat-A' })
    h.edit()
    h.resolve()
    await pending
    const next = h.controller.submit({ state: state([reference('A')]), workspaceItemId: 'chat-A' })
    expect(h.createImageTask).toHaveBeenCalledTimes(2)
    h.resolve()
    await next
  })

  it('clears the unchanged draft after acceptance', async () => {
    const h = harness()
    h.controller.syncReferences([reference('A')])
    const pending = h.controller.submit({ state: state([reference('A')]), workspaceItemId: 'chat-A' })
    h.resolve()
    await pending
    expect(h.onPromptChange).toHaveBeenCalledWith('')
    expect(h.onReferencesChange).toHaveBeenCalledWith([])
  })
})
