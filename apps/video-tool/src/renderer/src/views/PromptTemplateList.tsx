// biome-ignore-all lint/a11y/useSemanticElements: Explicit list roles are part of the tested accessibility contract.
// biome-ignore-all lint/a11y/noRedundantRoles: Explicit roles protect the virtualized-list contract.
import type { AssetItem } from '@hoodmagic/video-core'
import type { JSX } from 'react'
import {
  hasPromptTemplateReference,
  resolvePromptTemplatePreview,
} from '../components/templates/promptTemplatePresentation'
import type { PromptTemplateLibraryController } from './promptTemplateLibraryControllerContracts'
import { promptTemplateToDraft } from './promptTemplateLibraryOperations'

export function PromptTemplateList({
  assets = [],
  controller,
}: Readonly<{
  assets?: readonly AssetItem[]
  controller: PromptTemplateLibraryController
}>): JSX.Element {
  const {
    api,
    copy,
    loading,
    filteredTemplates,
    exportName,
    target,
    onApply,
    deleteTemplateId,
    setExportName,
    exportPack,
    openApply,
    setEditorSaveError,
    setEditorDraft,
    mutate,
    setDeleteTemplateId,
  } = controller
  return (
    <div className="prompt-template-library-main">
      <div className="prompt-template-library-export">
        <label>
          <span>{copy.exportName}</span>
          <input onChange={(event) => setExportName(event.target.value)} value={exportName} />
        </label>
        <button
          disabled={!filteredTemplates.length || !exportName.trim()}
          onClick={() => void exportPack()}
          type="button"
        >
          {copy.exportPack}
        </button>
      </div>
      {!loading && !filteredTemplates.length ? <p role="status">{copy.empty}</p> : null}
      <ul className="prompt-template-list" role="list">
        {filteredTemplates.map((template) => {
          const previewUrl = resolvePromptTemplatePreview(template, assets)
          return (
            <li className="prompt-template-row" key={template.id} role="listitem">
              <div className="prompt-template-row-preview">
                {previewUrl ? <img alt={template.title} src={previewUrl} /> : <span>{copy.noPreview}</span>}
              </div>
              <div className="prompt-template-row-content">
                <div className="prompt-template-row-badges">
                  <span className="prompt-template-row-media-badge">
                    {template.mediaKind === 'image' ? copy.image : copy.video}
                  </span>
                  {hasPromptTemplateReference(template.templateType) ? (
                    <span className="prompt-template-row-reference-badge">{copy.referenceMaterial}</span>
                  ) : null}
                </div>
                <h3 title={template.title}>{template.title}</h3>
                <p className="prompt-template-row-prompt" title={template.prompt}>
                  {template.prompt}
                </p>
              </div>
              <div className="prompt-template-row-actions">
                <button
                  disabled={!target || !onApply}
                  onClick={() => openApply(template)}
                  title={!target || !onApply ? copy.applyUnavailable : copy.apply}
                  type="button"
                >
                  {copy.apply}
                </button>
                <button
                  onClick={() => {
                    setEditorSaveError('')
                    setEditorDraft(promptTemplateToDraft(template))
                  }}
                  type="button"
                >
                  {copy.edit}
                </button>
                <button
                  onClick={() =>
                    void mutate(() =>
                      api.upsertPromptTemplate({
                        template: {
                          ...promptTemplateToDraft(template),
                          isFavorite: !template.isFavorite,
                        },
                      }),
                    )
                  }
                  type="button"
                >
                  {template.isFavorite ? copy.unfavorite : copy.favorite}
                </button>
                {deleteTemplateId === template.id ? (
                  <>
                    <button
                      onClick={() =>
                        void mutate(
                          () => api.removePromptTemplate({ templateId: template.id }),
                          () => setDeleteTemplateId(undefined),
                        )
                      }
                      type="button"
                    >
                      {copy.confirmDelete}
                    </button>
                    <button onClick={() => setDeleteTemplateId(undefined)} type="button">
                      {copy.cancel}
                    </button>
                  </>
                ) : (
                  <button onClick={() => setDeleteTemplateId(template.id)} type="button">
                    {copy.delete}
                  </button>
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
