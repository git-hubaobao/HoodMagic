import type { PortableProjectBundle } from '../../../shared/workbench/portableProject'
import type { CanvasTemplateEditContext, CanvasTemplateVersionSummary, TemplateMetadataInput, TemplateRequiredSlot, WorkbenchTemplateFolderImpact, WorkbenchTemplateMutation, WorkbenchTemplatePage, WorkbenchTemplateQuery, WorkbenchTemplateReceipt, WorkbenchTemplateSummary } from '../../../shared/workbench/templates'

export type StoredTemplate = Readonly<{ template: WorkbenchTemplateSummary; prompt?: string; privateLegacyCompatibility?: unknown }>
export type StoredCanvasTemplateVersion = Readonly<{ summary: CanvasTemplateVersionSummary; bundle: PortableProjectBundle }>
export type SaveCanvasTemplateVersion = Readonly<{
  operationId: string; id?: string; expectedRevision?: number; metadata: TemplateMetadataInput
  workspaceItemId?: string; savedGraphRevision?: number
  bundle: PortableProjectBundle; requiredSlots: readonly TemplateRequiredSlot[]; includesExamples: boolean
}>
export type LegacyTemplateMigration = Readonly<{
  folders: readonly { legacyId: string; parentLegacyId: string | null; name: string; position: number; compatibility: unknown }[]
  templates: readonly { legacyId: string; title: string; prompt: string; tags: readonly string[]; favorite: boolean; categoryLegacyId?: string; createdAt: string; compatibility: unknown; retainedContentIds: readonly string[] }[]
}>
export type PromptTemplateTransferDocument = Readonly<{
  format: 'hoodmagic-text-templates'; formatVersion: 1; title: string
  folders: readonly { id: string; name: string; parentId: string | null; position: number }[]
  templates: readonly { id: string; title: string; description: string; prompt: string; tags: readonly string[]; favorite: boolean; folderId: string | null }[]
}>
/** Imported legacy extras are private compatibility records, not runnable model settings. */
export type PromptTemplateImportBatch = Readonly<{ operationId: string; document: PromptTemplateTransferDocument; compatibility?: Readonly<Record<string, unknown>> }>
export type TemplateStoreCalls = {
  templateReleaseTerminalRoots: { input: Record<string, never>; result: undefined }
  templateEditContext: { input: { workspaceItemId: string }; result: CanvasTemplateEditContext | undefined }
  templateEditorContexts: { input: { templateId: string }; result: readonly CanvasTemplateEditContext[] }
  templatePutEditContext: { input: CanvasTemplateEditContext; result: CanvasTemplateEditContext }

  templateReceipt: { input: { operationId: string }; result: { fingerprint: string; result: unknown } | undefined }
  templateCapturePrompts: { input: { ids: readonly string[]; title: string }; result: PromptTemplateTransferDocument }
  templateList: { input: WorkbenchTemplateQuery; result: WorkbenchTemplatePage }
  templateGet: { input: { id: string }; result: StoredTemplate | undefined }
  templateVersion: { input: { id: string; version?: number }; result: StoredCanvasTemplateVersion | undefined }
  templateVersions: { input: { id: string; cursor?: number; limit?: number }; result: { items: readonly CanvasTemplateVersionSummary[]; nextCursor?: number } }
  templateFolderImpact: { input: { id: string }; result: WorkbenchTemplateFolderImpact }
  templateMutate: { input: WorkbenchTemplateMutation; result: WorkbenchTemplateReceipt }
  templateSaveCanvas: { input: SaveCanvasTemplateVersion; result: WorkbenchTemplateSummary }
  templateMigrateLegacy: { input: LegacyTemplateMigration; result: { migratedTemplates: number; migratedFolders: number } }
  templateLegacyIds: { input: { ids: readonly string[]; kind: 'prompt' | 'folder' }; result: readonly string[] }
  templateImportPrompts: { input: PromptTemplateImportBatch; result: WorkbenchTemplateReceipt }
}
