import { readFileSync } from 'node:fs'
import type { PromptTemplate, PromptTemplateCategory, PromptTemplateDraft } from '@hoodmagic/storage'
import type { ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { VideoToolApi } from '../../../shared/video'
import { PromptTemplateEditor } from '../components/templates/PromptTemplateEditor'
import { getCopy } from '../i18n'

import {
  buildPromptTemplateApplyResult,
  loadPromptTemplateLibrary,
  PromptTemplateLibraryView,
  reconcilePromptTemplateCategorySelection,
  templateOperationNotices,
} from './PromptTemplateLibraryView'

const source = [
  './PromptTemplateLibraryView.tsx',
  './PromptTemplateLibraryContent.tsx',
  './PromptTemplateLibraryModals.tsx',
  './PromptTemplateCategorySidebar.tsx',
  './PromptTemplateList.tsx',
  './promptTemplateLibraryActions.ts',
  './promptTemplateLibraryOperations.ts',
  './usePromptTemplateLibraryController.ts',
]
  .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8'))
  .join('\n')

const category: PromptTemplateCategory = {
  id: 'category-1',
  name: 'Campaigns',
  parentId: null,
  sortOrder: 0,
  createdAt: '2026-07-17T00:00:00.000Z',
  updatedAt: '2026-07-17T00:00:00.000Z',
}

const template: PromptTemplate = {
  id: 'template-1',
  title: 'Launch portrait',
  prompt: 'A portrait of {subject}',
  categoryId: category.id,
  variables: [{ key: 'subject', label: 'Subject', required: true, defaultValue: 'Creator' }],
  tags: ['launch'],
  isFavorite: false,
  source: 'user',
  createdAt: '2026-07-17T00:00:00.000Z',
  updatedAt: '2026-07-17T00:00:00.000Z',
  mediaKind: 'image',
  templateType: 'reference_to_image',
  recommendedParams: { size: '1024x1024', quality: 'high', count: 2 },
}

describe('PromptTemplateLibraryView', () => {
  it('loads templates and categories through the reviewed bridge only', async () => {
    const listPromptTemplateCategories = vi.fn(async () => [category])
    const listPromptTemplates = vi.fn(async () => [template])
    const result = await loadPromptTemplateLibrary({
      listPromptTemplateCategories,
      listPromptTemplates,
    } as Pick<VideoToolApi, 'listPromptTemplateCategories' | 'listPromptTemplates'>)

    expect(result).toEqual({ categories: [category], templates: [template] })
    expect(listPromptTemplateCategories).toHaveBeenCalledOnce()
    expect(listPromptTemplates).toHaveBeenCalledOnce()
  })

  it('builds deterministic non-billable apply feedback', () => {
    expect(buildPromptTemplateApplyResult(template, 'image')).toEqual({
      appliedFields: ['prompt', 'size', 'quality', 'count'],
      skippedFields: [],
      notices: ['references_not_included'],
    })
    expect(buildPromptTemplateApplyResult(template, 'video').skippedFields).toEqual([
      { field: 'prompt', reason: 'media_mismatch' },
      { field: 'size', reason: 'media_mismatch' },
      { field: 'quality', reason: 'media_mismatch' },
      { field: 'count', reason: 'media_mismatch' },
    ])
    expect(templateOperationNotices('image_edit')).toEqual(['mask_not_included'])
  })

  it('reconciles a category selection after committed library changes', () => {
    const child: PromptTemplateCategory = {
      ...category,
      id: 'category-child',
      name: 'Child campaign',
      parentId: category.id,
    }

    expect(reconcilePromptTemplateCategorySelection('', [category])).toBe('')
    expect(reconcilePromptTemplateCategorySelection(category.id, [category])).toBe(category.id)
    expect(reconcilePromptTemplateCategorySelection(category.id, [child])).toBe('')
    expect(reconcilePromptTemplateCategorySelection(child.id, [])).toBe('')
  })

  it('server-renders search with category browsing while a target-less page keeps Apply disabled', () => {
    const api = {
      listPromptTemplateCategories: vi.fn(async () => [category]),
      listPromptTemplates: vi.fn(async () => [template]),
    } as unknown as VideoToolApi
    const markup = renderToStaticMarkup(<PromptTemplateLibraryView api={api} language="en" mode="page" />)

    expect(markup).toContain('Prompt templates')
    expect(markup).toContain('Search')
    expect(markup).toContain('Category')
    expect(markup).toContain('Import')
    expect(markup).toContain('Export pack')
    expect(markup.match(/type="search"/gu) ?? []).toHaveLength(1)
    expect(markup).toContain('disabled=""')
    expect(source).toContain('data-category-id="all-templates"')
    expect(source).toMatch(/aria-pressed=\{categoryId === ['"]{2}\}/u)
    expect(source).toContain('aria-pressed={categoryId === category.id}')
    expect(source).toContain('categoryId, includeDescendants: true')
    expect(source).toContain('className="prompt-template-row-preview"')
    expect(source).toContain('resolvePromptTemplatePreview(template, assets)')
    expect(source).toContain('hasPromptTemplateReference(template.templateType)')
    expect(source).toContain('assets={assets}')
    expect(source).not.toMatch(/const \[mediaKind, setMediaKind\]/u)
    expect(source).not.toMatch(/const \[templateType, setTemplateType\]/u)
    expect(source).not.toMatch(/const \[favorite, setFavorite\]/u)
    expect(source).not.toMatch(/const \[tag, setTag\]/u)
    expect(source).not.toMatch(/const tags = useMemo/u)
    expect(source).toContain('filterPromptTemplates')
    expect(source).toContain('renderPromptTemplatePrompt')
    expect(source).not.toMatch(/createImageTask|createVideoTask|runWorkflowNode|retryWorkflowRun/u)
    expect(source).not.toMatch(/FileReader|JSON\.parse|JSON\.stringify|<input[^>]+type=["']file/iu)
  })

  it('uses the dedicated all-templates copy and meaningful library preview alt text', () => {
    expect(getCopy('zh').templates.allTemplates).toBe('全部模板')
    expect(getCopy('en').templates.allTemplates).toBe('All templates')
    expect(source).toContain('aria-label={copy.allTemplates}')
    expect(source).toContain('{copy.allTemplates}')
    expect(source).toContain('<img alt={template.title} src={previewUrl} />')
  })

  it('gives page and dialog modes distinct layout roots', () => {
    expect(source).toMatch(/prompt-template-library--\$\{mode\}/u)
    expect(source).toContain('className="prompt-template-library-dialog-scroll"')
  })

  it('renders templates as one semantic row list instead of a card grid', () => {
    expect(source).toContain('className="prompt-template-list" role="list"')
    expect(source).toContain('className="prompt-template-row"')
    expect(source).toContain('role="listitem"')
    expect(source).not.toContain('className="prompt-template-library-grid"')
    expect(source).not.toContain('className="prompt-template-card"')
  })

  it('keeps category buttons and template prompts fully reachable in compact rows', () => {
    expect(source).toContain('className="prompt-template-library-category-row-actions"')
    expect(source).toContain('title={category.name}')
    expect(source).toContain('<h3 title={template.title}>{template.title}</h3>')
    expect(source).toContain('className="prompt-template-row-prompt" title={template.prompt}')
  })

  it('opens category editing, template editing, and template application on dedicated surfaces', () => {
    expect(source).toContain('categoryEditorOpen')
    expect(source).toContain('backdropClassName="prompt-template-editor-backdrop"')
    expect(source).toContain('surfaceClassName="prompt-template-editor-dialog"')
    expect(source).toContain('open={editorDraft !== undefined}')
    expect(source).toContain('<PromptTemplateEditor')
    expect(source).toContain('backdropClassName="prompt-template-apply-backdrop"')
    expect(source).toContain('surfaceClassName="prompt-template-apply-dialog"')
    expect(source).toContain('headingId="prompt-template-editor-title"')
  })

  it('keeps a rejected save visible with retry inside the open editor modal', async () => {
    const rejectedSave = vi.fn(async (_draft: PromptTemplateDraft) => Promise.reject(new Error('save rejected')))
    const failedEditorProps: ComponentProps<typeof PromptTemplateEditor> & {
      saveError: string
    } = {
      categories: [],
      draft: {
        title: 'Unsaved template',
        prompt: 'Keep this draft',
        mediaKind: 'image',
        templateType: 'text_to_image',
        variables: [],
        tags: [],
        isFavorite: false,
        recommendedParams: {},
      },
      language: 'en',
      onCancel: vi.fn(),
      onChange: vi.fn(),
      onSubmit: rejectedSave,
      saveError: 'Could not save template',
    }
    await expect(rejectedSave(failedEditorProps.draft)).rejects.toThrow('save rejected')
    const markup = renderToStaticMarkup(<PromptTemplateEditor {...failedEditorProps} />)

    expect(markup).toContain('role="alert">Could not save template')
    expect(markup).toContain('>Retry<')
    expect(rejectedSave).toHaveBeenCalledOnce()
    expect(source).toContain('saveError={editorSaveError}')
    expect(source).toContain('setEditorSaveError(copy.operationFailed)')
  })
})
