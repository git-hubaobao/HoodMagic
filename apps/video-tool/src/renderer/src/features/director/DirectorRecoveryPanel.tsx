import { useId, useState } from 'react'
import { History, RotateCcw, ShieldCheck, Trash2, X } from 'lucide-react'
import type { DirectorSceneContent } from '../../../../shared/workbench/director'
import { ModalSurface } from '../../components/ModalSurface'
import { DirectorDocumentController, type DirectorDocumentState } from './DirectorDocumentController'
import { directorError, directorText, type DirectorLanguage } from './directorUi'

function SceneFacts({ content, language }: Readonly<{ content: DirectorSceneContent; language: DirectorLanguage }>) {
  const t = directorText(language)
  if (content.desk) {
    const { objects, cameras, timeline } = content.desk.project
    const tracks = timeline?.tracks ?? []
    const keys = tracks.reduce((total, track) => total + track.keyframes.length, 0)
    return <div className="director-recovery-facts">
      <strong>{content.title}</strong>
      <div className="director-scene-metrics">
        <span>{objects.filter(item => item.kind !== 'camera').length} {t('对象', 'objects')} · {cameras.length} {t('机位', 'cameras')} · {tracks.length} {t('轨道', 'tracks')}</span>
        {timeline && <span>{timeline.durationSec} s · {timeline.fps} fps · {keys} {t('关键帧', 'keys')}</span>}
      </div>
      <small>{tracks.map(track => objects.find(item => item.id === track.objectId)?.name ?? cameras.find(item => item.id === track.objectId)?.name).join(' / ')}</small>
    </div>
  }
  return <div className="director-recovery-facts"><strong>{content.title}</strong><div className="director-scene-metrics"><span>{content.objects.length} {t('对象', 'objects')} · {content.cameras.length} {t('机位', 'cameras')} · {content.shots.length} {t('镜头', 'shots')}</span><span>{content.timeline.frameCount} {t('帧', 'frames')} · {content.timeline.fps} fps · {(content.timeline.frameCount / content.timeline.fps).toFixed(3)} s</span></div><small>{content.cameras.map((camera) => `${camera.name}: ${camera.keyframes.length} ${t('关键帧', 'keys')}`).join(' / ')}</small></div>
}
export function DirectorRecoveryPanel({ state, controller, language, run }: Readonly<{ state: DirectorDocumentState; controller: DirectorDocumentController; language: DirectorLanguage; run(action: () => Promise<unknown> | void): void }>) {
  const t = directorText(language), [discarding, setDiscarding] = useState<string>()
  return <section className="director-recovery-panel" aria-label={t('场景恢复选择', 'Scene recovery choices')}>
    <header><History size={26} /><div><h2>{t('有尚未确认的场景副本', 'Unconfirmed scene copies are available')}</h2><p>{t('选择继续使用已保存场景，或检查并恢复其中一份。不会自动覆盖。', 'Continue with the saved scene, or review and restore a recovery copy. Nothing is overwritten automatically.')}</p></div></header>
    {state.scene ? <article className="director-recovery-card"><div className="director-card-heading"><ShieldCheck size={18} /><h3>{t('已保存场景', 'Saved scene')} · r{state.scene.revision}</h3></div><SceneFacts content={state.scene.content} language={language} /><p className="director-muted">{new Date(state.scene.updatedAt).toLocaleString()}</p><button type="button" disabled={state.saving || state.decisionPending} className="primary-button" onClick={() => run(() => controller.openSaved())}><span className="action-label">{t('使用已保存场景，保留恢复副本', 'Use saved scene; keep recovery copies')}</span></button></article> : null}
    {state.recoveries.map((copy) => <article className="director-recovery-card" key={copy.id}><h3>{t('恢复副本', 'Recovery copy')} · r{copy.revision}</h3><SceneFacts content={copy.content} language={language} /><p className="director-muted">{new Date(copy.updatedAt).toLocaleString()} · {t('基于场景版本', 'Based on scene revision')} {copy.baseRevision}</p>
      {discarding === copy.id ? <div className="director-inline-confirm"><p>{t('仅移除这份恢复副本，不影响已保存场景和导出原件。', 'Remove only this recovery copy; the saved scene and export originals remain unchanged.')}</p><div className="director-inline-actions"><button type="button" disabled={state.saving || state.decisionPending} onClick={() => setDiscarding(undefined)}>{t('保留副本', 'Keep copy')}</button><button type="button" disabled={state.saving || state.decisionPending} onClick={() => run(async () => { await controller.chooseRecovery(copy.id, false); setDiscarding(undefined) })}>{t('确认移除此副本', 'Remove this copy')}</button></div></div> : <div className="director-inline-actions"><button type="button" className="primary-button" disabled={state.saving || state.decisionPending} onClick={() => run(() => controller.chooseRecovery(copy.id, true))}><span className="action-label"><RotateCcw size={14} />{t('恢复为新的场景版本', 'Restore as a new scene revision')}</span></button><button type="button" disabled={state.saving || state.decisionPending} onClick={() => setDiscarding(copy.id)}><Trash2 size={14} />{t('移除副本…', 'Remove copy…')}</button></div>}
    </article>)}
    {state.errorCode ? <p className="director-error" role="alert">{directorError(state.errorCode, language)}</p> : null}
    {state.decisionPending ? <button type="button" disabled={state.saving} onClick={() => run(() => controller.retryPendingAction())}>{t('重试上次恢复决定', 'Retry previous recovery decision')}</button> : null}
  </section>
}
export function DirectorVersionsDialog({ state, controller, language, onClose, run }: Readonly<{ state: DirectorDocumentState; controller: DirectorDocumentController; language: DirectorLanguage; onClose(): void; run(action: () => Promise<unknown> | void): void }>) {
  const id = useId(), t = directorText(language), [selected, setSelected] = useState<number>()
  return <ModalSurface open portal labelledBy={id} onClose={() => { if (!state.saving && !state.decisionPending) onClose() }} backdropClassName="director-modal-backdrop" surfaceClassName="director-dialog director-versions-dialog">
    <header className="director-dialog-header"><h2 id={id}>{t('场景版本', 'Scene versions')}</h2><button type="button" className="icon-button" aria-label={t('关闭', 'Close')} disabled={state.saving || state.decisionPending} onClick={onClose}><X size={18} /></button></header>
    <div className="director-dialog-body"><p className="director-help">{t('恢复会新增场景版本，不会改写旧视频或旧静帧。', 'Restoring creates a new scene revision. Existing videos and stills never change.')}</p>
      {state.versions.map((version) => <article key={version.revision} className="director-recovery-card"><header className="director-version-heading"><h3>r{version.revision} {state.scene?.revision === version.revision ? t('· 当前', '· current') : ''}</h3><time dateTime={version.savedAt}>{new Date(version.savedAt).toLocaleString(language === 'zh' ? 'zh-CN' : 'en-US')}</time></header><SceneFacts content={version.content} language={language} />{selected === version.revision ? <div className="director-inline-actions director-version-actions"><button type="button" disabled={state.saving || state.decisionPending} onClick={() => setSelected(undefined)}>{t('取消', 'Cancel')}</button><button type="button" disabled={state.saving || state.decisionPending} className="primary-button" onClick={() => run(async () => { await controller.restoreVersion(version.revision); await controller.loadVersions(); setSelected(undefined) })}><span className="action-label">{t('确认为新的当前版本', 'Confirm as a new current revision')}</span></button></div> : <div className="director-version-actions"><button type="button" disabled={state.saving || state.decisionPending || state.scene?.revision === version.revision} onClick={() => setSelected(version.revision)}>{t('恢复此版本', 'Restore this revision')}</button></div>}</article>)}
      {state.errorCode ? <p className="director-error" role="alert">{directorError(state.errorCode, language)}</p> : null}
      {state.decisionPending ? <button type="button" disabled={state.saving} onClick={() => run(() => controller.retryPendingAction())}>{t('重试上次恢复决定', 'Retry previous recovery decision')}</button> : null}
    </div>
  </ModalSurface>
}
