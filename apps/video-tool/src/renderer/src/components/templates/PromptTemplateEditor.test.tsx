import { readFileSync } from 'node:fs'

import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import type { AssetItem } from '@hoodmagic/video-core'
import type { PromptTemplateDraft } from '@hoodmagic/storage'

import {
  changePromptTemplateField,
  changePromptTemplateMedia,
  changePromptTemplatePreview,
  changePromptTemplateReference,
  PromptTemplateEditor,
} from './PromptTemplateEditor'

const source = readFileSync(new URL('./PromptTemplateEditor.tsx', import.meta.url), 'utf8')

const previewAsset: AssetItem = {
  id: 'artifact-1',
  name: 'Portrait preview',
  assetUrl: 'https://example.com/portrait.png',
  assetType: 'Image',
  status: 'Active',
}

const imageDraft: PromptTemplateDraft = {
  title: 'Portrait',
  prompt: 'A portrait of {subject}',
  mediaKind: 'image',
  templateType: 'text_to_image',
  variables: [
    {
      key: 'subject',
      label: 'Subject',
      placeholder: 'Person',
      required: true,
      defaultValue: '',
    },
  ],
  tags: ['portrait'],
  isFavorite: true,
  previewImageAssetId: previewAsset.id,
  recommendedParams: {
    providerProfileId: 'profile-1',
    modelConfigId: 'model-1',
    size: '1024x1024',
    quality: 'high',
    outputFormat: 'png',
    count: 2,
  },
}

const renderEditor = (draft: PromptTemplateDraft, assets: readonly AssetItem[] = [previewAsset]): string =>
  renderToStaticMarkup(
    <PromptTemplateEditor
      assets={assets}
      categories={[]}
      draft={draft}
      headingId="prompt-template-editor-title"
      language="en"
      onCancel={vi.fn()}
      onChange={vi.fn()}
      onSubmit={vi.fn(async () => undefined)}
    />,
  )

describe('PromptTemplateEditor', () => {
  it('renders only the minimal editor surface', () => {
    const markup = renderEditor(imageDraft)

    for (const label of ['Template title', 'Prompt', 'Media', 'Reference material', 'Preview', 'Category', 'Save']) {
      expect(markup).toContain(label)
    }
    for (const label of [
      'Variables',
      'Generation recommendations',
      'Template type',
      'Tags',
      'Favorite',
      'Provider',
      'Resolution',
    ]) {
      expect(markup).not.toContain(label)
    }
    expect(markup).toContain('class="prompt-template-editor-header"')
    expect(markup).toContain('class="prompt-template-editor-body"')
    expect(markup).toContain('class="prompt-template-editor-footer"')
    expect(markup).toContain('class="prompt-template-editor-primary-grid"')
    expect(markup).not.toContain('Basic information')
    expect(markup).not.toContain('Prompt content')
    expect(markup).not.toContain('Media &amp; preview')
    const primaryGridStart = markup.indexOf('class="prompt-template-editor-primary-grid"')
    const primaryGridEnd = markup.indexOf('<label class="prompt-template-editor-wide">', primaryGridStart)
    const primaryGridMarkup = markup.slice(primaryGridStart, primaryGridEnd)
    expect(primaryGridMarkup).toContain('Template title')
    expect(primaryGridMarkup).toContain('Media')
    expect(primaryGridMarkup).toContain('Category')
    expect(primaryGridMarkup).not.toContain('Prompt content')
    expect(markup).toContain('<h2 id="prompt-template-editor-title">')
    expect(source).toMatch(/import \{ X \} from ['"]lucide-react['"]/u)
    expect(source).toContain('<X aria-hidden="true" size={18} />')
  })

  it('represents a video cover asset in the preview selector', () => {
    const videoDraft: PromptTemplateDraft = {
      ...imageDraft,
      mediaKind: 'video',
      templateType: 'text_to_video',
      videoCoverImageAssetId: previewAsset.id,
      recommendedParams: { provider: 'hoodmagic' },
    }
    delete (videoDraft as { previewImageAssetId?: string }).previewImageAssetId

    const markup = renderEditor(videoDraft)

    expect(markup).toContain(`data-value="${previewAsset.id}"`)
    expect(markup).toContain('Portrait preview')
    expect(markup).toContain(`<img alt="Portrait preview" src="${previewAsset.assetUrl}"`)
  })

  it('cleans media-specific preview fields while retaining hidden legacy fields', () => {
    const next = changePromptTemplateMedia(imageDraft, 'video')
    const { previewImageAssetId: _previewImageAssetId, ...withoutPreview } = imageDraft

    expect(next).toEqual({
      ...withoutPreview,
      mediaKind: 'video',
      templateType: 'text_to_video',
      recommendedParams: {},
    })
    expect(next).not.toHaveProperty('previewImageAssetId')
    expect(next).not.toHaveProperty('videoCoverImageAssetId')
    expect(next.variables).toBe(imageDraft.variables)
    expect(next.tags).toBe(imageDraft.tags)
    expect(next.isFavorite).toBe(imageDraft.isFavorite)
  })

  it('keeps preview fields exclusive, clears them, and refuses unsafe IDs', () => {
    const withExclusivePreview = changePromptTemplatePreview(
      { ...imageDraft, videoCoverImageAssetId: 'legacy-cover' },
      'provider:asset/42',
    )
    expect(withExclusivePreview).toMatchObject({ previewImageAssetId: 'provider:asset/42' })
    expect(withExclusivePreview).not.toHaveProperty('videoCoverImageAssetId')

    const cleared = changePromptTemplatePreview(withExclusivePreview, '')
    expect(cleared).not.toHaveProperty('previewImageAssetId')
    expect(cleared).not.toHaveProperty('videoCoverImageAssetId')

    const rejected = changePromptTemplatePreview(imageDraft, 'file:///C:/secret.png')
    expect(rejected).not.toHaveProperty('previewImageAssetId')
    expect(rejected).not.toHaveProperty('videoCoverImageAssetId')
  })

  it('preserves hidden legacy fields through ordinary edits and reference toggles', () => {
    const legacyDraft: PromptTemplateDraft = {
      ...imageDraft,
      id: 'template-legacy',
      source: 'imported',
      templateType: 'image_edit',
    }
    const edited = changePromptTemplateField(legacyDraft, 'title', 'Updated portrait')
    const referenceEnabled = changePromptTemplateReference(legacyDraft, true)
    const referenceDisabled = changePromptTemplateReference(legacyDraft, false)

    expect(edited).toEqual({ ...legacyDraft, title: 'Updated portrait' })
    expect(referenceEnabled).toEqual(legacyDraft)
    expect(referenceDisabled).toEqual({ ...legacyDraft, templateType: 'text_to_image' })
  })

  it('removes an optional category ID when returning to the top-level category', () => {
    const categorized = { ...imageDraft, categoryId: 'category-1' }
    const next = changePromptTemplateField(categorized, 'categoryId', '')

    expect(next).not.toHaveProperty('categoryId')
  })

  it('filters unsafe and non-image picker assets while keeping safe opaque IDs', () => {
    const markup = renderEditor({ ...imageDraft, previewImageAssetId: 'provider:asset/42' }, [
      previewAsset,
      { ...previewAsset, id: 'provider:asset/42', name: 'Opaque preview' },
      { ...previewAsset, id: 'file:///C:/secret.png', name: 'Unsafe preview' },
      { ...previewAsset, id: 'video-preview', name: 'Video preview', assetType: 'Video' },
    ])

    expect(markup).toContain('data-value="provider:asset/42"')
    expect(markup).toContain('Opaque preview')
    expect(markup).not.toContain('file:///C:/secret.png')
    expect(markup).not.toContain('value="video-preview"')
  })

  it('renders preview media and the no-preview state in the preview container with meaningful alt text', () => {
    const previewMarkup = renderEditor(imageDraft)
    const fallbackMarkup = renderEditor(imageDraft, [{ ...previewAsset, name: '' }])
    const noPreviewDraft = { ...imageDraft }
    delete (noPreviewDraft as { previewImageAssetId?: string }).previewImageAssetId

    expect(previewMarkup).toContain(
      `<div class="prompt-template-preview"><img alt="Portrait preview" src="${previewAsset.assetUrl}"`,
    )
    expect(fallbackMarkup).toContain(`<img alt="Portrait" src="${previewAsset.assetUrl}"`)
    expect(renderEditor(noPreviewDraft)).toContain('<div class="prompt-template-preview"><span>No preview</span></div>')
  })

  it('keeps a missing preview selection clearable without exposing it as media', () => {
    const markup = renderEditor({ ...imageDraft, previewImageAssetId: 'missing-preview' }, [])

    expect(markup).toContain('data-value="missing-preview"')
    expect(markup).toContain('No preview')
    expect(markup).toContain('<div class="prompt-template-preview"><span>No preview</span></div>')
  })
})
