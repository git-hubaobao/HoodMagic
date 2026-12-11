import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ProviderRuntimeCatalogPublicDto, RendererGenerationRuntimeModelDto } from '../../../../shared/providerConfigurationV5Contracts'
import { resolveStoryboardCellModelId } from '../../../../shared/workbench/storyboardCellModelSelection'
import type { StoryboardCellDraft, StoryboardDocument } from '../../../../shared/workbench/storyboardContracts'
import type { VideoToolApi } from '../../../../shared/video'
import { StoryboardCellComposer } from './StoryboardCellComposer'
import type { StoryboardEditorController } from './StoryboardEditorController'

const emptyDraft: StoryboardCellDraft = { prompt: 'Visible prompt', parameters: {}, contextSelections: [], mediaSelections: [] }
let hostSequence = 0
function model(id: string, mediaKind: 'text' | 'image' | 'audio'): RendererGenerationRuntimeModelDto {
  const base = { modelConfigId: id, readiness: 'ready' as const, display: { modelLabel: id, groupLabel: 'Fixture' }, surfaces: { chat: 'ready' as const, canvas: 'ready' as const } }
  if (mediaKind === 'text') return { ...base, mediaKind, capabilities: { supportsImageInput: true, maxInputChars: 4096 } }
  if (mediaKind === 'image') return { ...base, mediaKind, capabilities: { textToImage: true, referenceImage: true, maskedEdit: false, maxReferenceImages: 4, supportedSizes: ['2048x2048'], defaultSize2k: '2048x2048', supportedQualities: ['auto'], supportedFormats: ['png'], maxOutputCount: 4 } }
  return { ...base, mediaKind, capabilities: { audioIntent: 'speech', maxInputChars: 4096, parameterSchema: { modelConfigId: id, schemaId: 'fixture-speech', controls: [], legacyDisplayBindings: [] } } }
}
function renderHost(kind: 'text' | 'image' | 'audio', draft: StoryboardCellDraft, defaults: ProviderRuntimeCatalogPublicDto['defaults']) {
  const bookId = 'selection-' + kind + '-' + ++hostSequence
  const column = { bookId, columnId: 'column', kind, title: 'Cell', revision: 1, options: [], binding: { kind: 'record_only' as const }, generationDefaults: { ...emptyDraft, modelConfigId: 'Legacy A' } }
  const cell = { bookId, rowId: 'row', columnId: 'column', cellId: 'cell', revision: 1, draftRevision: 1, valueRevision: 1, draft, value: { kind: 'empty' as const } }
  const document: StoryboardDocument = { book: { bookId, title: 'Legacy book', schemaVersion: 1, revision: 1, structureRevision: 1, defaultsRevision: 1, defaults: { configuration: {}, textModelConfigId: 'Legacy A', imageModelConfigId: 'Legacy A', audioModelConfigId: 'Legacy A' }, globalContext: '', createdAt: '', updatedAt: '' }, columns: [column], rows: [{ bookId, rowId: 'row', orderKey: 0, shotNumber: '1', title: '', revision: 1 }], cells: [cell] }
  const catalog: ProviderRuntimeCatalogPublicDto = { schemaVersion: 1, models: [model('Legacy A', kind), model('Application B', kind)], defaults, retiredModels: [] }
  return renderToStaticMarkup(<StoryboardCellComposer api={{} as VideoToolApi} controller={{ state: { composing: false }, clientId: bookId } as StoryboardEditorController}
    document={document} cell={cell} column={column} catalog={catalog} language="en" onClose={async () => {}} />)
}

describe('Storyboard visible model identity matches Main admission', () => {
  it.each(['text', 'image', 'audio'] as const)('ignores retained legacy book/column A and displays application B in the real %s model control', kind => {
    const html = renderHost(kind, emptyDraft, { [kind]: 'Application B' })
    expect(html).toContain('Application B')
    expect(html).not.toContain('Legacy A')
  })
  it.each(['text', 'image', 'audio'] as const)('does not show retained legacy A when no application %s default exists', kind => {
    const html = renderHost(kind, emptyDraft, {})
    expect(html).not.toContain('Legacy A')
    expect(html).not.toContain('Application B')
    expect(html).toContain('Choose a model')
  })
  it.each(['text', 'image', 'audio'] as const)('keeps the migrated explicit draft A in the real %s model control', kind => {
    const html = renderHost(kind, { ...emptyDraft, modelConfigId: 'Legacy A' }, { [kind]: 'Application B' })
    expect(html).toContain('Legacy A')
    expect(html).not.toContain('Application B')
  })
  it('requires the explicit audio mode default and never crosses to the generic audio default', () => {
    expect(resolveStoryboardCellModelId({ mode: 'music' }, 'audio', { audio: 'speech', speech: 'speech' })).toBeUndefined()
    expect(resolveStoryboardCellModelId({ mode: 'music' }, 'audio', { audio: 'speech', music: 'music' })).toBe('music')
    expect(resolveStoryboardCellModelId({ mode: 'speech' }, 'audio', { audio: 'music', speech: 'speech' })).toBe('speech')
    expect(resolveStoryboardCellModelId({ modelConfigId: 'explicit', mode: 'music' }, 'audio', { music: 'music' })).toBe('explicit')
    expect(renderHost('audio', { ...emptyDraft, mode: 'music' }, { audio: 'Application B' })).not.toContain('Application B')
  })
})
