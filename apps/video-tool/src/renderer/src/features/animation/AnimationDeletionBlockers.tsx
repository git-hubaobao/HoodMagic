import { useState } from 'react'
import type { AnimationApi, AnimationBlockerTarget, AnimationDeletionImpact } from '../../../../shared/animation/contracts'
import type { AnimationProjectChoice } from './AnimationCatalog'

/** These controls only open an owner or request cancellation. They never replay a write. */
export function AnimationDeletionBlockers({ api, impact, projects, language, onRefresh, onManageProjects, onOpen, onNavigate, onError }: Readonly<{
  api: AnimationApi; impact: AnimationDeletionImpact; projects: readonly AnimationProjectChoice[]; language: 'zh' | 'en'
  onRefresh(): Promise<void>; onManageProjects(): void; onOpen(id: string): Promise<void>
  onNavigate?(target: AnimationBlockerTarget): Promise<void>; onError(error: unknown): void
}>) {
  const t = (zh: string, en: string) => language === 'zh' ? zh : en
  const [busy, setBusy] = useState(false), [cancelling, setCancelling] = useState<readonly string[]>([])
  const run = async (action: () => Promise<void>) => { if (busy) return; setBusy(true); try { await action() } catch (error) { onError(error) } finally { setBusy(false) } }
  return <div className="animation-deletion-blockers">
    {impact.blockers.length ? <ul>{impact.blockers.map(blocker => {
      const project = blocker.code === 'animation_project_reference', render = blocker.kind === 'render', target = blocker.target
      const label = project ? t('项目仍关联此源码', 'A project is still associated with this source') : render ? t('渲染仍活动或等待核对', 'A render is active or awaiting review') : blocker.code === 'animation_manual_lease_active' ? t('请先保存并关闭人工编辑器', 'Save and close the manual editor first') : blocker.kind === 'storyboard_cells' ? t('分镜单元格仍引用可编辑源码', 'A storyboard cell still references editable source') : blocker.kind === 'director_scenes' ? t('导演场景仍引用可编辑源码', 'A director scene still references editable source') : blocker.kind === 'creative_document' ? t('项目文档仍引用可编辑源码', 'A project document still references editable source') : t('会话中仍有活动或待核对的写入', 'A conversation has an active or unreviewed write')
      return <li key={`${blocker.code}:${blocker.id}`}><div><strong>{label}</strong><small>{projects.find(value => value.id === blocker.id)?.title ?? blocker.id}</small></div><div className="animation-actions">
        {project ? <button type="button" disabled={busy} onClick={onManageProjects}>{t('管理项目关联', 'Manage project associations')}</button> : null}
        {render ? <button type="button" disabled={busy || cancelling.includes(blocker.id)} onClick={() => { void run(async () => { const result = await api.cancel(blocker.id); if (result.state !== 'cancelled' && result.state !== 'failed' && result.state !== 'succeeded') setCancelling(previous => [...previous, blocker.id]); await onRefresh() }) }}>{cancelling.includes(blocker.id) ? t('等待渲染结束', 'Waiting for render to settle') : t('取消或核对渲染', 'Cancel or review render')}</button> : null}
        {target?.kind === 'animation' ? <button type="button" disabled={busy} onClick={() => { void run(() => onOpen(target.id)) }}>{t('打开动画', 'Open animation')}</button> : target && onNavigate ? <button type="button" disabled={busy} onClick={() => { void run(() => onNavigate(target)) }}>{target.kind === 'assistant' ? target.documentId ? t('定位项目文档', 'Locate project document') : t('打开相关会话', 'Open related conversation') : target.kind === 'storyboard' ? t('定位分镜单元格', 'Locate storyboard cell') : t('打开导演场景', 'Open director scene')}</button> : null}
      </div></li>
    })}</ul> : null}
    <button type="button" disabled={busy} onClick={() => { void run(onRefresh) }}>{t('重新检查删除影响', 'Recheck deletion impact')}</button>
    {cancelling.some(id => impact.blockers.some(blocker => blocker.kind === 'render' && blocker.id === id)) ? <p role="status">{t('已请求取消。真实渲染结束前仍不能删除，请重新检查。', 'Cancellation was requested. Deletion stays blocked until the render settles; recheck its state.')}</p> : null}
  </div>
}
