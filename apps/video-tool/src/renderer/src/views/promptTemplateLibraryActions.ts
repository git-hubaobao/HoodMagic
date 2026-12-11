import { type PromptTemplate, renderPromptTemplatePrompt } from '@hoodmagic/storage'
import type { Dispatch, SetStateAction } from 'react'

import { formatMessage } from '../i18n'
import type { PromptTemplateLibraryController } from './promptTemplateLibraryControllerContracts'
import type { PromptTemplateLibrarySnapshot } from './promptTemplateLibraryOperations'

export type PromptTemplateLibraryActionsOptions = Readonly<{
  api: PromptTemplateLibraryController['api']
  copy: PromptTemplateLibraryController['copy']
  mutationGuardRef: { current: boolean }
  commitLibrary: (library: PromptTemplateLibrarySnapshot) => void
  filteredTemplates: readonly PromptTemplate[]
  exportName: string
  onApply: PromptTemplateLibraryController['onApply']
  applyTemplate: PromptTemplate | undefined
  variableValues: Record<string, string>
  setError: Dispatch<SetStateAction<string>>
  setStatus: Dispatch<SetStateAction<string>>
  setApplyTemplate: Dispatch<SetStateAction<PromptTemplate | undefined>>
  setVariableValues: Dispatch<SetStateAction<Record<string, string>>>
  setApplyError: Dispatch<SetStateAction<string>>
}>

export const createPromptTemplateLibraryActions = ({
  api,
  copy,
  mutationGuardRef,
  commitLibrary,
  filteredTemplates,
  exportName,
  onApply,
  applyTemplate,
  variableValues,
  setError,
  setStatus,
  setApplyTemplate,
  setVariableValues,
  setApplyError,
}: PromptTemplateLibraryActionsOptions): Pick<
  PromptTemplateLibraryController,
  'importPack' | 'exportPack' | 'openApply' | 'applySelectedTemplate'
> => {
  const importPack = async (): Promise<void> => {
    if (mutationGuardRef.current) return
    mutationGuardRef.current = true
    setError('')
    try {
      const result = await api.importPromptTemplateFile()
      if (!result.cancelled) {
        commitLibrary(result.value.library)
        setStatus(
          formatMessage(copy.importSummary, {
            imported: result.value.summary.importedCount,
            updated: result.value.summary.updatedCount,
            skipped: result.value.summary.skippedCount,
            errors: result.value.summary.errorCount,
          }),
        )
      }
    } catch {
      setError(copy.operationFailed)
    } finally {
      mutationGuardRef.current = false
    }
  }
  const exportPack = async (): Promise<void> => {
    if (mutationGuardRef.current || !exportName.trim() || !filteredTemplates.length) return
    mutationGuardRef.current = true
    setError('')
    try {
      const result = await api.exportPromptTemplatePack({
        templateIds: filteredTemplates.map((template) => template.id),
        name: exportName.trim(),
      })
      if (!result.cancelled) {
        setStatus(formatMessage(copy.exportSummary, { count: result.value.templateCount }))
      }
    } catch {
      setError(copy.operationFailed)
    } finally {
      mutationGuardRef.current = false
    }
  }
  const openApply = (template: PromptTemplate): void => {
    setApplyTemplate(template)
    setApplyError('')
    setVariableValues(
      Object.fromEntries(
        template.variables
          .filter((variable) => variable.defaultValue !== undefined)
          .map((variable) => [variable.key, variable.defaultValue ?? '']),
      ),
    )
  }
  const applySelectedTemplate = async (): Promise<void> => {
    if (!applyTemplate || !onApply) return
    const missing = applyTemplate.variables.find(
      (variable) => variable.required && !(variableValues[variable.key] ?? variable.defaultValue ?? '').trim(),
    )
    if (missing) {
      setApplyError(copy.variableRequired)
      document.getElementById(`prompt-template-variable-${missing.key}`)?.focus()
      return
    }
    setApplyError('')
    const result = await onApply({
      template: applyTemplate,
      renderedPrompt: renderPromptTemplatePrompt(applyTemplate, variableValues),
    })
    setStatus(result.appliedFields.length > 0 ? copy.applyReady : copy.applyFailed)
  }
  return { importPack, exportPack, openApply, applySelectedTemplate }
}
