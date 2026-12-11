import { describe, expect, it } from 'vitest'
import {
  filterPromptTemplates,
  isPromptTemplatePreviewAssetId,
  renderPromptTemplatePrompt,
  sanitizePromptTemplate,
  sanitizePromptTemplateCategories,
  sanitizePromptTemplates,
  upsertPromptTemplate,
  upsertPromptTemplateCategory,
  removePromptTemplateCategory,
  createPromptTemplateV2Export,
  parsePromptTemplateImportDocument,
  type PromptTemplateLibrary,
} from './promptTemplates'

const now = '2026-07-17T00:00:00.000Z'
const image = {
  id: 'template-image',
  mediaKind: 'image',
  templateType: 'text_to_image',
  title: ' Image ',
  prompt: 'Make {subject} in {style}',
  variables: [{ key: '{subject}', label: '', placeholder: 'subject', required: true, defaultValue: '' }],
  tags: [' a ', 'a', 'b'],
  isFavorite: true,
  source: 'user',
  createdAt: now,
  updatedAt: now,
  recommendedParams: { size: '1024x1024', quality: 'high', outputFormat: 'png', count: 1, provider: 'volcengine' },
} as const

describe('prompt template domain', () => {
  it('accepts the seven legal discriminant pairs and rejects cross-media pairs', () => {
    const pairs = [
      ['image', 'text_to_image'],
      ['image', 'reference_to_image'],
      ['image', 'image_edit'],
      ['video', 'text_to_video'],
      ['video', 'first_frame_to_video'],
      ['video', 'first_last_frame_to_video'],
      ['video', 'reference_to_video'],
    ] as const
    for (const [mediaKind, templateType] of pairs) {
      expect(
        sanitizePromptTemplate({
          ...image,
          id: `${mediaKind}-${templateType}`,
          mediaKind,
          templateType,
          recommendedParams: {},
        }),
      ).toBeDefined()
    }
    expect(sanitizePromptTemplate({ ...image, mediaKind: 'video', templateType: 'text_to_image' })).toBeUndefined()
    expect(sanitizePromptTemplate({ ...image, mediaKind: 'image', templateType: 'text_to_video' })).toBeUndefined()
  })

  it('normalizes variables, tags, and strict recommendation fields without mutating input', () => {
    const input = structuredClone(image)
    const sanitized = sanitizePromptTemplate(input)
    expect(sanitized).toMatchObject({ title: 'Image', prompt: image.prompt, tags: ['a', 'b'] })
    expect(sanitized?.variables[0]).toEqual({
      key: 'subject',
      label: 'subject',
      placeholder: 'subject',
      required: true,
      defaultValue: '',
    })
    expect(sanitized?.recommendedParams).toEqual({ size: '1024x1024', quality: 'high', outputFormat: 'png', count: 1 })
    expect(input).toEqual(image)
  })

  it('retains safe opaque preview asset IDs and strips unsafe path-like values', () => {
    const safeId = 'provider:asset/42'
    expect(isPromptTemplatePreviewAssetId(safeId)).toBe(true)
    expect(sanitizePromptTemplate({ ...image, previewImageAssetId: safeId })).toMatchObject({
      previewImageAssetId: safeId,
    })

    for (const unsafeId of [
      '',
      ' preview-1',
      'preview-1 ',
      'preview\u0000-1',
      'file:///C:/secret.png',
      'data:image/png;base64,abc',
      'http://example.test/preview.png',
      'https://example.test/preview.png',
      'hoodmagic-image://artifact/preview-1',
      'C:\\images\\preview.png',
      '\\\\server\\share\\preview.png',
      '/var/tmp/preview.png',
      'a'.repeat(161),
    ]) {
      expect(isPromptTemplatePreviewAssetId(unsafeId), unsafeId).toBe(false)
      expect(sanitizePromptTemplate({ ...image, previewImageAssetId: unsafeId })).not.toHaveProperty(
        'previewImageAssetId',
      )
    }
  })

  it('repairs parent links, deduplicates first IDs, and sorts deterministically', () => {
    const categories = sanitizePromptTemplateCategories([
      { id: 'b', name: ' B ', parentId: 'a', sortOrder: 1, createdAt: now, updatedAt: now },
      { id: 'a', name: 'A', parentId: 'b', sortOrder: 0, createdAt: now, updatedAt: now },
      { id: 'a', name: 'duplicate', parentId: null, sortOrder: 3, createdAt: now, updatedAt: now },
    ])
    expect(categories.map((category) => category.id)).toEqual(['a', 'b'])
    expect(categories.find((category) => category.id === 'a')?.parentId).toBe(null)
  })

  it('supports pure category/template CRUD, filtering, rendering, and recursive removal', () => {
    let library: PromptTemplateLibrary = { categories: [], templates: [] }
    library = upsertPromptTemplateCategory(library, { id: 'root', name: 'Root' }, { now, createId: () => 'unused' })
    library = upsertPromptTemplateCategory(
      library,
      { id: 'child', name: 'Child', parentId: 'root' },
      { now, createId: () => 'unused' },
    )
    library = upsertPromptTemplate(
      library,
      { ...image, id: 'template-1', categoryId: 'child' },
      { now, createId: () => 'unused' },
    )
    expect(renderPromptTemplatePrompt(library.templates[0]!, { subject: 'phone', style: 'clean' })).toBe(
      'Make phone in clean',
    )
    expect(
      filterPromptTemplates(library.templates, library.categories, { categoryId: 'root', includeDescendants: true }),
    ).toHaveLength(1)
    const removed = removePromptTemplateCategory(library, 'root', now)
    expect(removed.categories).toEqual([])
    expect(removed.templates[0]).not.toHaveProperty('categoryId')
  })

  it('migrates legacy V1 category paths and round-trips the V2 portable shape', () => {
    let id = 0
    const context = { now, createId: (prefix: 'prompt-category' | 'prompt-template') => `${prefix}-${++id}` }
    const imported = parsePromptTemplateImportDocument(
      {
        schemaVersion: 1,
        kind: 'image-prompt-template',
        template: {
          title: 'V1',
          templateType: 'image_to_image',
          prompt: 'Keep {subject}',
          categoryPath: ['Products', 'Hero'],
          variables: [{ key: 'subject', label: 'Subject' }],
        },
      },
      context,
    )
    expect(imported.categories.map((category) => [category.name, category.parentId])).toEqual([
      ['Products', null],
      ['Hero', 'prompt-category-1'],
    ])
    expect(imported.templates[0]).toMatchObject({
      mediaKind: 'image',
      templateType: 'reference_to_image',
      categoryId: 'prompt-category-2',
      source: 'imported',
    })

    const exported = createPromptTemplateV2Export(imported.templates[0]!, imported.categories)
    const roundTrip = parsePromptTemplateImportDocument(exported, { now, createId: () => 'unused' })
    expect(roundTrip.templates[0]).toMatchObject({
      prompt: 'Keep {subject}',
      templateType: 'reference_to_image',
      categoryId: 'prompt-category-2',
      source: 'imported',
    })
    expect(roundTrip.categories).toEqual(imported.categories)
  })
})
