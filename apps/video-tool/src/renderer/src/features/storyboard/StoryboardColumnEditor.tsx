import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { X } from 'lucide-react'
import type { StoryboardColumn, StoryboardColumnDefinition } from '../../../../shared/workbench/storyboardContracts'
import { storyboardColumnDefinition, isStoryboardLegacyPostproduction } from '../../../../shared/workbench/storyboardColumnCategories'
import { ModalSurface } from '../../components/ModalSurface'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'
import { flushStoryboardBookHosts, registerStoryboardHost } from './storyboardHostSessions'
import type { StoryboardEditorController } from './StoryboardEditorController'
import { storyboardError, storyboardText, type StoryboardLanguage } from './storyboardUi'

export function StoryboardColumnEditor({ column, hostId, controller, language, onClose, onSave }: Readonly<{
  column: StoryboardColumn; hostId: string; controller: StoryboardEditorController; language: StoryboardLanguage;
  onClose(): void; onSave(value: StoryboardColumnDefinition): Promise<void>
}>) {
  const t = storyboardText(language), titleId = useId(), titleInput = useRef<HTMLInputElement>(null)
  const [title, setTitle] = useState(column.title)
  const [error, setError] = useState<string>(), [busy, setBusy] = useState(false)
  const pending = useRef(false), dirty = useRef(false)
  dirty.current = title !== column.title
  const prepare = useMemo(() => Object.assign(async () => { if (pending.current || dirty.current) throw new Error('storyboard_column_settings_pending') }, { getRevision: () => JSON.stringify([pending.current, dirty.current]) }), [])
  useEffect(() => {
    const release = registerStoryboardHost(controller.bookId, hostId, prepare)
    const leave = workspaceLeaveBarrier.register({ id: 'storyboard-column:' + controller.bookId + ':' + hostId, prepare })
    return () => { release(); leave() }
  }, [controller, hostId, prepare])
  const run = async (action: () => Promise<void>) => {
    if (pending.current || controller.state.composing) return
    pending.current = true; setBusy(true); setError(undefined)
    try { await flushStoryboardBookHosts(controller.bookId, new Set([prepare])); await action() }
    catch (failure) { setError(storyboardError(failure, language)) }
    finally { pending.current = false; setBusy(false) }
  }
  const close = () => { if (!pending.current && !controller.state.composing) onClose() }
  return <ModalSurface open portal labelledBy={titleId} initialFocusRef={titleInput} backdropClassName="modal-backdrop" surfaceClassName="storyboard-dialog storyboard-column-dialog" onClose={close}>
    <header><h2 id={titleId}>{t('列设置', 'Column settings')}</h2><button type="button" aria-label={t('关闭', 'Close')} onClick={close}><X size={18} /></button></header>
    <label>{t('名称', 'Name')}<input ref={titleInput} value={title} maxLength={256} onCompositionStart={() => controller.setComposing('column:title', true)} onCompositionEnd={event => { setTitle(event.currentTarget.value); controller.setComposing('column:title', false) }} onChange={event => setTitle(event.target.value)} /></label>
    {isStoryboardLegacyPostproduction(column) ? <p role="note">{t('原有后期音频不参与视频输入。', 'Existing postproduction audio is excluded from video input.')}<button type="button" disabled={busy || !title.trim()} onClick={() => { void run(() => onSave(storyboardColumnDefinition('audio_reference', title.trim()))) }}>{t('设为音频参考', 'Use as audio reference')}</button></p> : null}
    {error ? <p role="alert">{error}</p> : null}
    <footer><button type="button" disabled={busy} onClick={close}>{t('取消', 'Cancel')}</button>
      <button type="button" className="primary-button" disabled={busy || !title.trim() || !dirty.current} onClick={() => {
        void run(() => onSave({ title: title.trim(), kind: column.kind, binding: column.binding, options: column.options }))
      }}>{t('保存', 'Save')}</button>
    </footer>
  </ModalSurface>
}
