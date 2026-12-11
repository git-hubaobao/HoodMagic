import { describe, expect, it } from 'vitest'

import type { AssetItem } from '@hoodmagic/video-core'
import type { PromptTemplateDraft } from '@hoodmagic/storage'

import {
  getPromptTemplatePreviewAssetId,
  hasPromptTemplateReference,
  promptTemplateTypeForReference,
  resolvePromptTemplatePreview,
  safePromptTemplatePreviewUrl,
} from './promptTemplatePresentation'

const imageAsset = (url: string, id = 'preview-1'): AssetItem => ({
  id,
  name: 'Preview',
  url,
  assetUrl: url,
  assetType: 'Image',
  status: 'Active',
})

const imageDraft: PromptTemplateDraft = {
  title: 'Portrait',
  prompt: 'A portrait',
  mediaKind: 'image',
  templateType: 'text_to_image',
  variables: [],
  tags: [],
  isFavorite: false,
  previewImageAssetId: 'preview-1',
  recommendedParams: {},
}

describe('prompt template presentation', () => {
  it.each([
    ['text_to_image', false],
    ['reference_to_image', true],
    ['image_edit', true],
    ['text_to_video', false],
    ['first_frame_to_video', true],
    ['first_last_frame_to_video', true],
    ['reference_to_video', true],
  ] as const)('identifies whether %s has a reference', (type, expected) => {
    expect(hasPromptTemplateReference(type)).toBe(expected)
  })

  it('maps reference selections without discarding compatible legacy types', () => {
    expect(promptTemplateTypeForReference('image', true, 'image_edit')).toBe('image_edit')
    expect(promptTemplateTypeForReference('image', false, 'image_edit')).toBe('text_to_image')
    expect(promptTemplateTypeForReference('video', true, 'first_frame_to_video')).toBe('first_frame_to_video')
    expect(promptTemplateTypeForReference('video', false, 'first_frame_to_video')).toBe('text_to_video')
    expect(promptTemplateTypeForReference('video', true, 'first_last_frame_to_video')).toBe('first_last_frame_to_video')
  })

  it('uses the preview ID that matches the template media kind', () => {
    expect(getPromptTemplatePreviewAssetId(imageDraft)).toBe('preview-1')
    expect(
      getPromptTemplatePreviewAssetId({
        mediaKind: 'video',
        previewImageAssetId: 'wrong',
        videoCoverImageAssetId: 'cover-1',
      }),
    ).toBe('cover-1')
    expect(
      getPromptTemplatePreviewAssetId({ mediaKind: 'image', previewImageAssetId: 'file:///C:/secret.png' }),
    ).toBeUndefined()
  })

  it.each([
    ['https://cdn.example/a.png', 'https://cdn.example/a.png'],
    ['hoodmagic-image://artifact/1', 'hoodmagic-image://artifact/1'],
    ['file:///C:/secret.png', undefined],
    ['data:image/png;base64,abc', undefined],
    ['\\\\server\\share\\image.png', undefined],
    ['C:\\images\\image.png', undefined],
    ['   ', undefined],
  ])('returns %s only when it is a safe preview URL', (url, expected) => {
    expect(safePromptTemplatePreviewUrl(imageAsset(url))).toBe(expected)
  })

  it('resolves only matching image assets with safe preview URLs', () => {
    expect(resolvePromptTemplatePreview(imageDraft, [imageAsset('https://cdn.example/a.png')])).toBe(
      'https://cdn.example/a.png',
    )
    expect(resolvePromptTemplatePreview(imageDraft, [imageAsset('https://cdn.example/a.png', 'other')])).toBeUndefined()
    expect(
      resolvePromptTemplatePreview(imageDraft, [{ ...imageAsset('https://cdn.example/a.png'), assetType: 'Video' }]),
    ).toBeUndefined()
    expect(resolvePromptTemplatePreview(imageDraft, [imageAsset('file:///C:/secret.png')])).toBeUndefined()
  })
})
