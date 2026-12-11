import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { X } from 'lucide-react'
import type { StoryboardColumn, StoryboardColumnDefinition, StoryboardDocument } from '../../../../shared/workbench/storyboardContracts'
import { STORYBOARD_COLUMN_CATEGORIES, STORYBOARD_COLUMN_CATEGORY_LABELS, storyboardColumnCategory, storyboardColumnDefinition, isStoryboardLegacyPostproduction } from '../../../../shared/workbench/storyboardColumnCategories'
import { ModalSurface } from '../../components/ModalSurface'
import { SelectMenu } from '../../components/SelectMenu'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'
import { flushStoryboardBookHosts, registerStoryboardHost } from './storyboardHostSessions'
import type { StoryboardEditorController } from './StoryboardEditorController'
import { storyboardError, storyboardText, type StoryboardLanguage } from './storyboardUi'

const ENGLISH = { aspect_ratio: 'Ratio', resolution: 'Resolution', duration: 'Duration', camera: 'Camera movement', visual: 'Visual description', storyboard_image: 'Storyboard image', subject_image: 'Visual subject', dialogue: 'Dialogue', sound_description: 'Sound description', audio_reference: 'Audio reference', video_reference: 'Video reference' }
export function StoryboardColumnEditor({ column, document, hostId, controller, language, onClose, onSave, onDelete, onLocate }: Readonly<{
  column?: StoryboardColumn | undefined; document: StoryboardDocument; hostId: string; controller: StoryboardEditorController; language: StoryboardLanguage;
  onClose(): void; onSave(value: StoryboardColumnDefinition): Promise<void>; onDelete?: (() => Promise<void>) | undefined; onLocate(columnId: string): void
}>) {
  const t = storyboardText(language), titleId = useId(), titleInput = useRef<HTMLInputElement>(null)
  const originalCategory = column && storyboardColumnCategory(column)
  const [title, setTitle] = useState(column?.title ?? '')
  const [category, setCategory] = useState(originalCategory ?? 'visual')
  const [error, setError] = useState<string>(), [busy, setBusy] = useState(false), [confirmConversion, setConfirmConversion] = useState(false)
  const pending = useRef(false), dirty = useRef(false)
  dirty.current = title !== (column?.title ?? '') || category !== (originalCategory ?? 'visual')
  const prepare = useMemo(() => Object.assign(async () => { if (pending.current || dirty.current) throw new Error('storyboard_column_settings_pending') }, { getRevision: () => JSON.stringify([pending.current, dirty.current]) }), [])
  useEffect(() => {
    const release = registerStoryboardHost(controller.bookId, hostId, prepare)
    const leave = workspaceLeaveBarrier.register({ id: 'storyboard-column:' + controller.bookId + ':' + hostId, prepare })
    return () => { release(); leave() }
  }, [controller, hostId, prepare])
  const duplicate = ['aspect_ratio', 'resolution', 'duration'].includes(category) ? document.columns.find(item => !item.deletedAt && item.columnId !== column?.columnId && storyboardColumnCategory(item) === category) : undefined
  const next = storyboardColumnDefinition(category, title.trim(), column && (column.binding.kind === 'prompt' || column.binding.kind === 'reference') ? column.binding.semanticOrder : Math.max(0, ...document.columns.map(item => item.binding.kind === 'prompt' || item.binding.kind === 'reference' ? item.binding.semanticOrder : 0)) + 1)
  const contentKind = (kind: StoryboardColumnDefinition['kind']) => kind === 'motion' ? 'text' : kind
  const incompatible = column && contentKind(column.kind) !== contentKind(next.kind)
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
    <label>{t('类别', 'Category')}<SelectMenu ariaLabel={t('类别', 'Category')} value={category} options={STORYBOARD_COLUMN_CATEGORIES.map(value => {
      const existing = ['aspect_ratio', 'resolution', 'duration'].includes(value) ? document.columns.find(item => !item.deletedAt && item.columnId !== column?.columnId && storyboardColumnCategory(item) === value) : undefined
      return { value, label: language === 'zh' ? STORYBOARD_COLUMN_CATEGORY_LABELS[value] : ENGLISH[value], ...(existing ? { disabled: true, disabledReason: t('已有参数列：', 'Existing parameter column: ') + existing.title } : {}) }
    })} onChange={value => { setCategory(value as typeof category); setConfirmConversion(false) }} /></label>
    {duplicate ? <p role="alert">{t('此参数已有控制列：', 'This parameter is controlled by: ')}{duplicate.title}<button type="button" onClick={() => { close(); onLocate(duplicate.columnId) }}>{t('定位已有列', 'Locate existing column')}</button></p> : null}
    {column && !originalCategory ? <p role="note">{t('旧类别内容保持只读；保存新类别后，不兼容内容会保留在兼容历史。', 'Legacy content is read only. Conversion preserves incompatible content in history.')}</p> : null}
    {column && isStoryboardLegacyPostproduction(column) && category === originalCategory ? <p role="note">{t('已有后期音频不参与视频输入。', 'Existing postproduction audio is excluded from video input.')}<button type="button" disabled={busy} onClick={() => { void run(() => onSave(next)) }}>{t('设为音频参考', 'Use as audio reference')}</button></p> : null}
    {confirmConversion ? <p role="alert">{t('将转换内容类别，不兼容内容会保留在历史中。确认后继续。', 'This changes the content type. Incompatible content will remain in history. Confirm to continue.')}</p> : null}
    {error ? <p role="alert">{error}</p> : null}
    <footer><button type="button" disabled={busy} onClick={close}>{t('取消', 'Cancel')}</button>{onDelete ? <button type="button" disabled={busy} onClick={() => { void run(onDelete) }}>{t('移除列', 'Remove column')}</button> : null}<button type="button" className="primary-button" disabled={busy || !title.trim() || Boolean(duplicate)} onClick={() => {
      if (incompatible && !confirmConversion) { setConfirmConversion(true); return }
      // Renaming compatible legacy motion/postproduction columns must preserve their semantics.
      const definition = column && category === originalCategory ? { title: title.trim(), kind: column.kind, binding: column.binding, options: column.options } : next
      void run(() => onSave(definition))
    }}>{confirmConversion ? t('确认转换并保存', 'Confirm conversion and save') : t('保存', 'Save')}</button></footer>
  </ModalSurface>
}
