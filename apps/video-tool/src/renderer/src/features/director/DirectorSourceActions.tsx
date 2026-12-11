import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { Clapperboard, Copy } from 'lucide-react'
import type { DirectorApi, DirectorScene } from '../../../../shared/workbench/director'
import { directorCode, directorError, directorRequest, directorText, type DirectorLanguage } from './directorUi'
import { useDirectorMutation } from './useDirectorMutation'

export type DirectorSourceApi = Pick<DirectorApi, 'openDirectorExportScene' | 'copyDirectorExportScene'>
const Context = createContext<((sceneId: string) => Promise<void>) | undefined>(undefined)
export function AvailableDirectorSourceActions({ api, exportId, language }: Readonly<{ api: Partial<DirectorSourceApi>; exportId: string; language: DirectorLanguage }>) {
  if (typeof api.openDirectorExportScene !== 'function' || typeof api.copyDirectorExportScene !== 'function') return null
  return <DirectorSourceActions key={exportId} api={{ openDirectorExportScene: api.openDirectorExportScene, copyDirectorExportScene: api.copyDirectorExportScene }} exportId={exportId} language={language} />
}
export function DirectorNavigationProvider({ openScene, children }: Readonly<{ openScene(sceneId: string): Promise<void>; children: ReactNode }>) {
  return <Context.Provider value={openScene}>{children}</Context.Provider>
}
export function DirectorSourceActions({ api, exportId, language, onOpenScene }: Readonly<{
  api: Pick<DirectorApi, 'openDirectorExportScene' | 'copyDirectorExportScene'>; exportId: string; language: DirectorLanguage
  onOpenScene?: (sceneId: string) => Promise<void>
}>) {
  const context = useContext(Context), navigate = onOpenScene ?? context, t = directorText(language)
  const [reading, setReading] = useState(false), [error, setError] = useState<string>(), [created, setCreated] = useState<DirectorScene>()
  const life = useRef({ live: true, exportId, reading: false }); life.current.exportId = exportId
  useEffect(() => { life.current.live = true; return () => { life.current.live = false } }, [])
  const copying = useDirectorMutation((request: { operationId: string; exportId: string }) => api.copyDirectorExportScene(request), ['director_source_unavailable', 'director_identity_invalid'])
  if (!navigate) return null
  const open = async (copy: boolean) => {
    if (life.current.reading || copying.busy) return
    life.current.reading = true
    const source = exportId
    setReading(true); setError(undefined)
    try {
      const scene = copy ? created ?? await copying.run(() => ({ operationId: crypto.randomUUID(), exportId: source })) : await directorRequest(api.openDirectorExportScene(source))
      if (!life.current.live || life.current.exportId !== source) return
      if (copy) setCreated(scene)
      // Once a copy exists, failed navigation only retries opening that copy. It
      // must not silently create another scene when the user retries the button.
      await navigate(scene.id)
    } catch (failure) { if (life.current.live && life.current.exportId === source) setError(directorCode(failure)) }
    finally { life.current.reading = false; if (life.current.live) setReading(false) }
  }
  return <div className="director-source-actions">
    <div className="director-inline-actions">
      <button type="button" disabled={reading || copying.busy || copying.pending} onClick={() => { void open(false) }}><Clapperboard size={13} />{t('打开当前场景', 'Open current scene')}</button>
      <button type="button" disabled={reading || copying.busy} onClick={() => { void open(true) }} title={t('创建独立的可编辑副本，不修改当前场景或旧视频。', 'Create an independent editable copy without changing the current scene or old video.')}><Copy size={13} />{created ? t('打开已创建副本', 'Open created copy') : copying.pending ? t('重试同一副本', 'Retry same copy') : t('导出时版本 · 副本', 'Export-time version · copy')}</button>
    </div>
    {error ?? copying.error ? <p role="alert" className="director-error">{directorError(error ?? copying.error, language)}</p> : null}
  </div>
}
