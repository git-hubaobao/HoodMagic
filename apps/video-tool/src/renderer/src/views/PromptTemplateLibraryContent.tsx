// biome-ignore-all lint/a11y/useSemanticElements: Keep the established live-region markup contract.
// biome-ignore-all lint/correctness/useUniqueElementIds: Dialog IDs are paired within the owning modal surface.
import type { AssetItem } from '@hoodmagic/video-core'
import type { JSX } from 'react'

import { PromptTemplateCategorySidebar } from './PromptTemplateCategorySidebar'
import { PromptTemplateList } from './PromptTemplateList'
import type { PromptTemplateLibraryController } from './promptTemplateLibraryControllerContracts'

export function PromptTemplateLibraryContent({
  assets,
  controller,
  mode,
  onClose,
}: Readonly<{
  assets: readonly AssetItem[]
  controller: PromptTemplateLibraryController
  mode: 'page' | 'dialog'
  onClose?: () => void
}>): JSX.Element {
  const {
    copy,
    loading,
    status,
    error,
    search,
    setSearch,
    searchRef,
    setEditorSaveError,
    setEditorDraft,
    importPack,
    load,
  } = controller
  return (
    <section className={`prompt-template-library prompt-template-library--${mode}`}>
      <header className="prompt-template-library-header">
        <div>
          {mode === 'page' ? <h1>{copy.title}</h1> : <h2 id="prompt-template-dialog-title">{copy.title}</h2>}
          <p>{copy.description}</p>
        </div>
        <div className="prompt-template-library-header-actions">
          <button
            onClick={() => {
              setEditorSaveError('')
              setEditorDraft({
                title: '',
                prompt: '',
                mediaKind: 'image',
                templateType: 'text_to_image',
                variables: [],
                tags: [],
                isFavorite: false,
                recommendedParams: {},
              })
            }}
            type="button"
          >
            {copy.newTemplate}
          </button>
          <button onClick={() => void importPack()} type="button">
            {copy.import}
          </button>
          {mode === 'dialog' ? (
            <button onClick={onClose} type="button">
              {copy.close}
            </button>
          ) : null}
        </div>
      </header>
      {loading ? (
        <p aria-live="polite" role="status">
          {copy.loading}
        </p>
      ) : null}
      {status ? (
        <p aria-live="polite" role="status">
          {status}
        </p>
      ) : null}
      {error ? (
        <p role="alert">
          {error}{' '}
          <button onClick={() => void load()} type="button">
            {copy.retry}
          </button>
        </p>
      ) : null}
      <div className="prompt-template-library-filters">
        <label>
          <span>{copy.search}</span>
          <input onChange={(event) => setSearch(event.target.value)} ref={searchRef} type="search" value={search} />
        </label>
      </div>
      <div className="prompt-template-library-layout">
        <PromptTemplateCategorySidebar controller={controller} />
        <PromptTemplateList assets={assets} controller={controller} />
      </div>
    </section>
  )
}
