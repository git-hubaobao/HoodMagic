import { useEffect, useRef, useState, type RefObject } from 'react'
import type { LibraryPreview } from '../../../../shared/workbench/libraryContracts'
import type { WorkbenchTemplateFolder, WorkbenchTemplatesApi } from '../../../../shared/workbench/templates'
import { TemplateEditorDialog, type TemplateEditorValue } from './TemplateEditorDialog'
import { templateCopy, templateMetadata } from './templateUi'
import './templates.css'

export type LibraryTemplateCopyApi = Pick<WorkbenchTemplatesApi, 'createPromptTemplateFromLibrary' | 'queryWorkbenchTemplates'>
export type LibraryTemplateCopySeed = Readonly<{ key: string; entryId: string; placementId: string; preview: LibraryPreview }>
/** Copying creates an independent template; it never changes the library source or any generation record. */
export function LibraryTemplateCopyDialog({ api, seed, language, openerRef, onSaved, onClose }: Readonly<{
  api: LibraryTemplateCopyApi; seed: LibraryTemplateCopySeed; language: 'zh' | 'en'; openerRef: RefObject<HTMLElement | null>; onSaved(): void; onClose(): void
}>) {
  const c = templateCopy(language), live = useRef(true), [folders, setFolders] = useState<readonly WorkbenchTemplateFolder[]>([]), [readError, setReadError] = useState(false)
  const load = async () => {
    try { const page = await api.queryWorkbenchTemplates({ kind: 'prompt', limit: 1 }); if (live.current) { setFolders(page.folders); setReadError(false) } }
    catch { if (live.current) setReadError(true) }
  }
  useEffect(() => { live.current = true; void load(); return () => { live.current = false } }, [api, seed.key])
  const save = async (value: TemplateEditorValue) => {
    await api.createPromptTemplateFromLibrary({ operationId: value.operationId, entryId: seed.entryId, placementId: seed.placementId, metadata: value.metadata })
    if (live.current) onSaved()
  }
  return <TemplateEditorDialog seed={{ key: seed.key, title: c.create, metadata: { ...templateMetadata(), title: seed.preview.entry.title }, copied: true }} folders={folders} language={language} openerRef={openerRef} onSave={save} onClose={onClose} options={() => <>
    <pre className="template-prompt-preview">{seed.preview.text}</pre><p className="template-help">{c.templatesKept}</p>
    {readError ? <p role="alert" className="template-error">{c.readFailed}<button type="button" className="secondary-button" onClick={() => void load()}>{c.retry}</button></p> : null}
  </>} />
}
