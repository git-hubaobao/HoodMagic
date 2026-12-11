import type { JSX } from 'react'

import { SelectMenu } from '../components/SelectMenu'
import type { PromptTemplateLibraryController } from './promptTemplateLibraryControllerContracts'

export function PromptTemplateCategorySidebar({
  controller,
}: Readonly<{ controller: PromptTemplateLibraryController }>): JSX.Element {
  const {
    api,
    copy,
    categories,
    categoryId,
    categoryEditorOpen,
    categoryDraftId,
    categoryName,
    categoryParentId,
    deleteCategoryId,
    setCategoryId,
    setCategoryEditorOpen,
    setCategoryDraftId,
    setCategoryName,
    setCategoryParentId,
    setDeleteCategoryId,
    submitCategory,
    closeCategoryEditor,
    mutate,
  } = controller
  return (
    <aside className="prompt-template-library-categories">
      <div className="prompt-template-library-category-heading">
        <h3>{copy.category}</h3>
        <button
          onClick={() => {
            closeCategoryEditor()
            setCategoryEditorOpen(true)
          }}
          type="button"
        >
          {copy.createCategory}
        </button>
      </div>
      {categoryEditorOpen ? (
        <div className="prompt-template-library-category-form">
          <label>
            <span>{copy.categoryName}</span>
            <input onChange={(event) => setCategoryName(event.target.value)} value={categoryName} />
          </label>
          <div>
            <span>{copy.parentCategory}</span>
            <SelectMenu
              ariaLabel={copy.parentCategory}
              onChange={setCategoryParentId}
              options={[
                { value: '', label: copy.rootCategory },
                ...categories
                  .filter((category) => category.id !== categoryDraftId)
                  .map((category) => ({ value: category.id, label: category.name })),
              ]}
              value={categoryParentId}
            />
          </div>
          <div className="prompt-template-library-category-actions">
            <button onClick={() => void submitCategory()} type="button">
              {categoryDraftId ? copy.renameCategory : copy.createCategory}
            </button>
            <button onClick={closeCategoryEditor} type="button">
              {copy.cancel}
            </button>
          </div>
        </div>
      ) : null}
      <ul>
        <li>
          <button
            aria-label={copy.allTemplates}
            aria-pressed={categoryId === ''}
            className="prompt-template-library-category-button"
            data-category-id="all-templates"
            onClick={() => setCategoryId('')}
            type="button"
          >
            <span className="selection-label">{copy.allTemplates}</span>
          </button>
        </li>
        {categories.map((category) => (
          <li key={category.id}>
            <button
              aria-label={category.name}
              aria-pressed={categoryId === category.id}
              className="prompt-template-library-category-button"
              data-category-id={category.id}
              onClick={() => setCategoryId(category.id)}
              title={category.name}
              type="button"
            >
              <span className="selection-label">{category.name}</span>
            </button>
            <div className="prompt-template-library-category-row-actions">
              <button
                onClick={() => {
                  setCategoryEditorOpen(true)
                  setCategoryDraftId(category.id)
                  setCategoryName(category.name)
                  setCategoryParentId(category.parentId ?? '')
                }}
                type="button"
              >
                {copy.edit}
              </button>
              {deleteCategoryId === category.id ? (
                <>
                  <button
                    onClick={() =>
                      void mutate(
                        () => api.removePromptTemplateCategory({ categoryId: category.id }),
                        () => setDeleteCategoryId(undefined),
                      )
                    }
                    type="button"
                  >
                    {copy.confirmDelete}
                  </button>
                  <button onClick={() => setDeleteCategoryId(undefined)} type="button">
                    {copy.cancel}
                  </button>
                </>
              ) : (
                <button onClick={() => setDeleteCategoryId(category.id)} type="button">
                  {copy.delete}
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </aside>
  )
}
