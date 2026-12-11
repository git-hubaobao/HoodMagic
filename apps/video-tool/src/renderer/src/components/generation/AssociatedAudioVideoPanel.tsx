import './AssociatedAudioVideoPanel.css'
import type { GenerationArtifact } from '@hoodmagic/generation-core'
import { useEffect, useRef, useState } from 'react'
import type { VideoToolApi } from '../../../../shared/video'
import { getVideoToolApi } from '../../api'
import { ArtifactPreview } from '../workflow/ArtifactPreview'
import { managedContentPreviewUrl } from '../../../../shared/workbench/managedContentLocator'

/** Associated video is never the primary output of an audio run. */
export function AssociatedAudioVideoPanel({ artifact, language, api = typeof window === 'undefined' ? undefined : getVideoToolApi() }: Readonly<{
  artifact: GenerationArtifact
  language: 'zh' | 'en'
  api?: VideoToolApi | undefined
}>) {
  const zh = language === 'zh'
  const [notice, setNotice] = useState('')
  const [pending, setPending] = useState<string>()
  const [title, setTitle] = useState(zh ? '配音视频' : 'Soundtrack video')
  const operations = useRef(new Map<string, string>()), flight = useRef(false), live = useRef(true)
  useEffect(() => { live.current = true; return () => { live.current = false } }, [])
  const outputs = (artifact.associatedArtifacts ?? []).filter(item =>
    artifact.mediaKind === 'audio' && item.version === 1 && item.mediaKind === 'video' &&
    item.role === 'soundtrack_video' && item.parentArtifactId === artifact.id &&
    item.runId === artifact.runId && item.workflowId === artifact.workflowId && item.nodeId === artifact.nodeId)
  if (!outputs.length) return null
  const action = async (key: string, fn: () => Promise<unknown>) => {
    if (flight.current || !api) return
    flight.current = true; setPending(key); setNotice('')
    try { const result = await fn(); if (live.current) setNotice(result && typeof result === 'object' && 'cancelled' in result && result.cancelled ? (zh ? '已取消' : 'Cancelled') : (zh ? '操作已完成' : 'Done')) }
    catch { if (live.current) setNotice(zh ? '操作未完成，请检查本地原件后重试。' : 'Action did not finish. Check the local original and retry.') }
    finally { flight.current = false; if (live.current) setPending(undefined) }
  }
  // biome-ignore lint/a11y/useSemanticElements: This group contains media previews and actions, not form fields; fieldset would misrepresent it.
  return <div role="group" className="associated-audio-video" data-associated-parent={artifact.id} onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
    {outputs.map(item => {
      const target = { workflowId: artifact.workflowId, nodeId: artifact.nodeId, runId: artifact.runId, parentArtifactId: artifact.id, associatedArtifactId: item.id }
      const managedId = typeof item.metadata.contentId === 'string' && /^[a-f0-9]{64}\.mp4$/u.test(item.metadata.contentId) && item.metadata.contentId === item.contentIdentity.slice(7) + '.mp4' ? item.metadata.contentId : undefined
      const safeUrl = item.locator.kind === 'controlled_local' && (item.locator.url === 'hoodmagic-media://artifact/' + encodeURIComponent(item.id) || (managedId !== undefined && item.locator.url === managedContentPreviewUrl(managedId))) ? item.locator.url : undefined
      const available = item.availability === 'available' && Boolean(safeUrl)
      return <details key={item.id}><summary>{zh ? '关联配音视频' : 'Associated soundtrack video'}</summary>
        <ArtifactPreview className="associated-audio-video__preview" unavailableLabel={zh ? '本地视频不可用' : 'Local video unavailable'} language={language} label={zh ? '配音视频预览' : 'Soundtrack video preview'} mediaType="video"
          locator={available ? { kind: 'url', url: safeUrl!, source: 'local' } : { kind: 'unavailable', reason: 'no_output_locator' }} />
        <div className="generation-message-state-actions">
          <button className="ghost-button" type="button" disabled={!available || Boolean(pending) || !api} onClick={() => void action('export:' + item.id, () => api!.exportAssociatedAudioVideo(target))}>{zh ? '导出视频' : 'Export video'}</button>
          <button className="ghost-button" type="button" disabled={!available || Boolean(pending) || !api} onClick={() => void action('reveal:' + item.id, () => api!.revealAssociatedAudioVideo(target))}>{zh ? '打开文件位置' : 'Reveal file'}</button>
        </div>
        <label>{zh ? '素材名称' : 'Library title'}<input value={title} maxLength={200} onChange={event => setTitle(event.target.value)} /></label>
        <button className="ghost-button" type="button" disabled={!available || !title.trim() || Boolean(pending) || !api} onClick={() => {
          const key = JSON.stringify([target, title.trim()])
          const operationId = operations.current.get(key) ?? crypto.randomUUID(); operations.current.set(key, operationId)
          void action('library:' + item.id, () => api!.saveAssociatedAudioVideoToLibrary({ ...target, operationId, title: title.trim(), folderId: null }))
        }}>{zh ? '保存视频到素材库' : 'Save video to library'}</button>
      </details>
    })}
    {notice ? <output>{notice}</output> : null}
  </div>
}
