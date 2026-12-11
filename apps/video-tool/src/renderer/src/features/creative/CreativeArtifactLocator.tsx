import type { CreativeObjectOpener } from './creativeObjectNavigation'
import type { CreativeTarget } from '../../../../shared/creative/contracts'
import type { VideoToolApi } from '../../../../shared/video'
import { creativeErrorMessage } from './creativeErrorMessage'
import { useCreativeArtifactPresentation } from './useCreativeArtifactPresentation'

/** An expanded receipt keeps its own Main-authorized native action when the
 * same turn already presents this exact version as a complete result card. */
export function CreativeArtifactLocator({ api, projectId, target, language, onOpen }: Readonly<{ api: VideoToolApi; projectId: string; target: CreativeTarget; language: 'zh' | 'en'; onOpen: CreativeObjectOpener }>) {
  const c = (zh: string, en: string) => language === 'zh' ? zh : en
  const { element, card, error } = useCreativeArtifactPresentation(api, projectId, target)
  const revision = card?.sourceRevision ?? target.revision
  const state = card?.state === 'processing' ? c('处理中，尚未完成', 'Processing; not completed') : card?.state === 'outcome_unknown' ? c('执行结果待核对', 'Outcome requires reconciliation') : card?.state === 'trashed' ? c('已移入回收站', 'Moved to trash') : card?.state === 'unavailable' ? c('对象或原件不可用', 'Object or original unavailable') : !card ? c('正在检查对象与原件…', 'Checking object and original…') : ''
  return <article ref={element} className="creative-artifact-locator" data-object-kind={target.kind} data-object-id={target.id} data-object-parent-id={target.parentId} data-object-revision={target.revision} data-artifact-state={card?.state}>
    <button type="button" disabled={!card?.openable} onClick={() => onOpen(target.kind, target.id, projectId, target)}>{card?.readOnly ? c('打开查看', 'Open to view') : c('打开编辑', 'Open to edit')} · {card?.title || c('创作成果', 'Creative result')}{revision !== undefined ? ` · r${revision}` : ''}</button>
    {state || error ? <small>{error ? creativeErrorMessage(error, language) : state}</small> : null}
  </article>
}
