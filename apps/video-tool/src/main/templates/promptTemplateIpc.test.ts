import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createDefaultVideoToolData, type PromptTemplate, type VideoToolData } from '@hoodmagic/storage'

import { PROMPT_TEMPLATE_IPC_CHANNELS } from '../../shared/video'
import {
  PromptTemplateIpcValidationError,
  registerPromptTemplateIpc,
  type PromptTemplateIpcDependencies,
  type PromptTemplateIpcHandler,
} from './registerPromptTemplateIpc'

const now = '2026-07-17T08:00:00.000Z'

const createHarness = () => {
  const handlers = new Map<string, PromptTemplateIpcHandler>()
  let data = createDefaultVideoToolData()
  const readStrict = vi.fn(async () => structuredClone(data))
  const transact = vi.fn(async (mutator: (current: VideoToolData) => VideoToolData | Promise<VideoToolData>) => {
    data = await mutator(structuredClone(data))
    return structuredClone(data)
  })
  const dependencies: PromptTemplateIpcDependencies = {
    dataStore: { readStrict, transact },
    showOpenDialog: vi.fn(async () => ({ canceled: true, filePaths: [] })),
    showSaveDialog: vi.fn(async () => ({ canceled: true })),
    readTextFile: vi.fn(),
    writeTextFile: vi.fn(),
    now: () => now,
    createId: (prefix) => `${prefix}-created`,
  }

  registerPromptTemplateIpc(
    {
      handle: (channel, handler) => {
        handlers.set(channel, handler)
      },
    },
    dependencies,
  )

  const invoke = (channel: string, ...args: unknown[]) => {
    const handler = handlers.get(channel)
    if (!handler) throw new Error(`Missing handler: ${channel}`)
    return handler({}, ...args)
  }

  return {
    dependencies,
    handlers,
    invoke,
    getData: () => structuredClone(data),
    setData: (next: VideoToolData) => {
      data = structuredClone(next)
    },
  }
}

const imageTemplateInput = {
  title: 'Portrait',
  prompt: 'A portrait of {subject}',
  mediaKind: 'image' as const,
  templateType: 'text_to_image' as const,
  variables: [{ key: 'subject', label: 'Subject', required: true }],
  tags: ['portrait'],
  isFavorite: true,
  recommendedParams: { size: '1024x1024', quality: 'high' as const },
}

describe('registerPromptTemplateIpc MVP', () => {
  beforeEach(() => vi.restoreAllMocks())

  it('registers exactly the eight CRUD and library file channels', () => {
    const harness = createHarness()

    expect([...harness.handlers.keys()]).toEqual(Object.values(PROMPT_TEMPLATE_IPC_CHANNELS))
    expect(harness.handlers.size).toBe(8)
  })

  it('uses one transaction for category and template mutations and returns detached libraries', async () => {
    const harness = createHarness()

    const afterCategory = (await harness.invoke(PROMPT_TEMPLATE_IPC_CHANNELS.upsertCategory, {
      category: { name: 'Images' },
    })) as { categories: Array<{ id: string }>; templates: PromptTemplate[] }
    const categoryId = afterCategory.categories[0]!.id
    const afterTemplate = (await harness.invoke(PROMPT_TEMPLATE_IPC_CHANNELS.upsertTemplate, {
      template: { ...imageTemplateInput, categoryId },
    })) as { categories: unknown[]; templates: PromptTemplate[] }

    expect(afterTemplate.templates[0]).toMatchObject({
      id: 'prompt-template-created',
      categoryId,
      mediaKind: 'image',
      source: 'user',
    })
    afterTemplate.templates[0]!.tags.push('renderer-mutation')
    expect(harness.getData().promptTemplates[0]!.tags).toEqual(['portrait'])
    expect(harness.dependencies.dataStore.transact).toHaveBeenCalledTimes(2)

    await harness.invoke(PROMPT_TEMPLATE_IPC_CHANNELS.removeTemplate, {
      templateId: 'prompt-template-created',
    })
    await harness.invoke(PROMPT_TEMPLATE_IPC_CHANNELS.removeCategory, { categoryId })
    expect(harness.getData().promptTemplates).toEqual([])
    expect(harness.getData().promptTemplateCategories).toEqual([])
  })

  it('lists detached categories and filtered templates through the strict read path', async () => {
    const harness = createHarness()
    await harness.invoke(PROMPT_TEMPLATE_IPC_CHANNELS.upsertTemplate, { template: imageTemplateInput })
    vi.mocked(harness.dependencies.dataStore.transact).mockClear()

    const categories = (await harness.invoke(PROMPT_TEMPLATE_IPC_CHANNELS.listCategories)) as unknown[]
    const templates = (await harness.invoke(PROMPT_TEMPLATE_IPC_CHANNELS.listTemplates, {
      mediaKind: 'video',
    })) as PromptTemplate[]

    expect(categories).toEqual([])
    expect(templates).toEqual([])
    expect(harness.dependencies.dataStore.readStrict).toHaveBeenCalledTimes(2)
    expect(harness.dependencies.dataStore.transact).not.toHaveBeenCalled()
  })

  it('rejects unknown request fields before touching persistence or dialogs', async () => {
    const harness = createHarness()

    await expect(
      harness.invoke(PROMPT_TEMPLATE_IPC_CHANNELS.upsertCategory, {
        category: { name: 'Images' },
        filePath: 'C:\\secret.json',
      }),
    ).rejects.toBeInstanceOf(PromptTemplateIpcValidationError)
    await expect(harness.invoke(PROMPT_TEMPLATE_IPC_CHANNELS.importFile, undefined)).rejects.toBeInstanceOf(
      PromptTemplateIpcValidationError,
    )

    expect(harness.dependencies.dataStore.readStrict).not.toHaveBeenCalled()
    expect(harness.dependencies.dataStore.transact).not.toHaveBeenCalled()
    expect(harness.dependencies.showOpenDialog).not.toHaveBeenCalled()
  })

  it('retains safe opaque preview IDs and rejects unsafe preview IDs before persistence', async () => {
    const harness = createHarness()
    const saved = (await harness.invoke(PROMPT_TEMPLATE_IPC_CHANNELS.upsertTemplate, {
      template: { ...imageTemplateInput, previewImageAssetId: 'provider:asset/42' },
    })) as { templates: PromptTemplate[] }

    expect(saved.templates[0]).toMatchObject({ previewImageAssetId: 'provider:asset/42' })
    vi.mocked(harness.dependencies.dataStore.transact).mockClear()

    for (const previewImageAssetId of [
      'file:///C:/secret.png',
      'hoodmagic-image://artifact/preview-1',
      'C:\\images\\preview.png',
      'a'.repeat(161),
    ]) {
      await expect(
        harness.invoke(PROMPT_TEMPLATE_IPC_CHANNELS.upsertTemplate, {
          template: { ...imageTemplateInput, previewImageAssetId },
        }),
      ).rejects.toBeInstanceOf(PromptTemplateIpcValidationError)
    }

    expect(harness.dependencies.dataStore.transact).not.toHaveBeenCalled()
  })

  it('treats import and export dialog cancellation as pathless no-op results', async () => {
    const harness = createHarness()

    await expect(harness.invoke(PROMPT_TEMPLATE_IPC_CHANNELS.importFile)).resolves.toEqual({ cancelled: true })
    await expect(
      harness.invoke(PROMPT_TEMPLATE_IPC_CHANNELS.exportPack, {
        templateIds: ['template-a'],
        name: 'My templates',
      }),
    ).resolves.toEqual({ cancelled: true })

    expect(harness.dependencies.dataStore.readStrict).not.toHaveBeenCalled()
    expect(harness.dependencies.dataStore.transact).not.toHaveBeenCalled()
    expect(harness.dependencies.readTextFile).not.toHaveBeenCalled()
    expect(harness.dependencies.writeTextFile).not.toHaveBeenCalled()
  })

  it('exports a V2 pack and imports it atomically without exposing file paths', async () => {
    const exporter = createHarness()
    await exporter.invoke(PROMPT_TEMPLATE_IPC_CHANNELS.upsertCategory, { category: { name: 'Images' } })
    await exporter.invoke(PROMPT_TEMPLATE_IPC_CHANNELS.upsertTemplate, {
      template: { ...imageTemplateInput, categoryId: 'prompt-category-created' },
    })
    vi.mocked(exporter.dependencies.showSaveDialog).mockResolvedValue({
      canceled: false,
      filePath: 'C:\\private\\templates.json',
    })

    const exportResult = await exporter.invoke(PROMPT_TEMPLATE_IPC_CHANNELS.exportPack, {
      templateIds: ['prompt-template-created'],
      name: 'My templates',
    })
    const exportedJson = vi.mocked(exporter.dependencies.writeTextFile).mock.calls[0]![1]

    expect(exportResult).toEqual({
      cancelled: false,
      value: { schemaVersion: 2, kind: 'media-prompt-pack', templateCount: 1, categoryCount: 1 },
    })
    expect(JSON.stringify(exportResult)).not.toContain('private')
    expect(JSON.parse(exportedJson)).toMatchObject({ schemaVersion: 2, kind: 'media-prompt-pack' })

    const importer = createHarness()
    vi.mocked(importer.dependencies.showOpenDialog).mockResolvedValue({
      canceled: false,
      filePaths: ['C:\\private\\templates.json'],
    })
    vi.mocked(importer.dependencies.readTextFile).mockResolvedValue(exportedJson)

    const importResult = (await importer.invoke(PROMPT_TEMPLATE_IPC_CHANNELS.importFile)) as {
      cancelled: false
      value: { library: { categories: unknown[]; templates: PromptTemplate[] } }
    }

    expect(importResult.cancelled).toBe(false)
    expect(importResult.value.library.categories).toHaveLength(1)
    expect(importResult.value.library.templates[0]).toMatchObject({
      mediaKind: 'image',
      templateType: 'text_to_image',
      source: 'imported',
    })
    expect(JSON.stringify(importResult)).not.toContain('private')
    expect(importer.dependencies.dataStore.transact).toHaveBeenCalledTimes(1)
  })
})
