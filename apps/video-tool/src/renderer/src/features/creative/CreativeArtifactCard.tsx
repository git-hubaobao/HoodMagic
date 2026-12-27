import type { CreativeObjectOpener } from './creativeObjectNavigation'
import { useState } from 'react'
import { creativeErrorMessage } from './creativeErrorMessage'
import { FileText, Film, Image, Layers, Music, Shapes } from 'lucide-react'
import type { CreativeTarget } from '../../../../shared/creative/contracts'
import type { VideoToolApi } from '../../../../shared/video'
import { useCreativeArtifactPresentation } from './useCreativeArtifactPresentation'

type Language = 'zh' | 'en'
type Original = Readonly<{ id: string; outputIndex: number; mediaUrl: string }>

function CreativeChatImageOriginals({ originals, requestedCount, title, language }: Readonly<{
  originals: readonly Original[]; requestedCount?: number; title: string; language: Language
}>) {
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set())
  const available = originals.filter(original => !failed.has(original.id))
  const count = available.length
  const copy = (zh: string, en: string) => language === 'zh' ? zh : en
  return <>
    {count ? <div className="creative-image-originals">{available.map(original =>
      <img key={original.id} src={original.mediaUrl} loading="lazy"
        alt={requestedCount && requestedCount > 1 ? copy(`${title} · 第 ${original.outputIndex + 1} 张`, `${title} · Image ${original.outputIndex + 1}`) : title}
        onError={() => setFailed(previous => new Set([...previous, original.id]))} />)}</div> : null}
    {requestedCount && count ? <small role="status">{count < requestedCount
      ? copy(`可用原图 ${count} / ${requestedCount} 张，其余原件不可用。`, `${count} of ${requestedCount} original images available. The rest are unavailable.`)
      : copy(`${count} 张原图可用`, `${count} original ${count === 1 ? 'image' : 'images'} available`)}</small>
      : !count ? <small role="status">{copy('图片原件不可用。', 'Image original unavailable.')}</small> : null}
  </>
}

export function CreativeArtifactCard({ api, projectId, target, language, onOpen }: Readonly<{ api: VideoToolApi; projectId: string; target: CreativeTarget; language: Language; onOpen: CreativeObjectOpener }>) {
  const c = (zh: string, en: string) => language === 'zh' ? zh : en
  const { element, card, error: failure } = useCreativeArtifactPresentation(api, projectId, target)
  const error = failure ? creativeErrorMessage(failure, language) : ''
  const chatImage = target.kind === 'image_task'
  const names: Record<string, string> = { edit_project: c('剪辑工程', 'Editing project'), photocraft: c('图片编辑', 'Image editor'), animation: c('动画工程', 'Animation project'), storyboard: c('分镜本', 'Storyboard'), storyboard_book: c('分镜本', 'Storyboard'), director_scene: c('导演场景', 'Director scene'), director_export: c('导演台渲染', 'Director render'), library_entry: c('素材', 'Asset'), canvas_node: c('画板节点', 'Canvas node'), workflow: c('画板', 'Canvas'), chat_message: c('Chat 文本', 'Chat text'), task: c('工作区作品', 'Workspace work'), generation_run: c('媒体生成任务', 'Media generation'), image_task: c('Chat 图片', 'Chat image'), document: c('项目文档', 'Project document'), project_document: c('项目文档', 'Project document') }
  const Icon = target.kind.includes('audio') ? Music : target.kind.includes('image') || target.kind === 'photocraft' ? Image : target.kind.includes('video') || target.kind === 'director_export' || target.kind === 'edit_project' ? Film : target.kind === 'animation' ? Shapes : target.kind.includes('document') || target.kind === 'chat_message' ? FileText : Layers
  const available = card?.state === 'available' && !error
  const mediaUrl = available ? creativeArtifactMediaUrl(card.mediaUrl) : undefined
  const imageDelivery = chatImage ? card?.imageDelivery : undefined
  const originals = chatImage && available ? imageDelivery
    ? imageDelivery.originals.flatMap(original => creativeArtifactMediaUrl(original.mediaUrl) ? [original] : [])
    : mediaUrl && card?.mediaKind === 'image' ? [{ id: target.id, outputIndex: 0, mediaUrl }] : [] : []
  const imageStatusOnly = chatImage && !originals.length
  const revision = card?.sourceRevision ?? target.revision
  const title = card?.title || names[target.kind] || c('创作成果', 'Creative result')
  const status = error ? c('无法读取成果', 'Cannot read result')
    : card?.state === 'processing' ? chatImage ? c('正在生成图片，尚无可用原图。', 'Generating image; no original available yet.') : c('处理中，尚未完成', 'Processing; not completed')
    : card?.state === 'outcome_unknown' ? c('执行结果待核对', 'Outcome requires reconciliation')
    : chatImage && card?.reasonCode === 'generation_failed' ? c('图片生成失败。', 'Image generation failed.')
    : chatImage && card?.reasonCode === 'generation_cancelled' ? c('图片生成已取消。', 'Image generation was cancelled.')
    : chatImage && card?.reasonCode === 'original_missing' ? c('图片原件不可用。', 'Image original unavailable.')
    : card?.state === 'trashed' ? c('已移入回收站', 'Moved to trash')
    : card?.state === 'unavailable' || imageStatusOnly && available ? c('对象或原件不可用', 'Object or original unavailable')
    : c('正在检查对象与原件…', 'Checking object and original…')
  const reason = error || (card?.reasonCode !== 'not_completed' || !chatImage ? ({
    original_missing: c('原件缺失，请检查原任务与本地文件。', 'The original is missing. Check its task and local file.'),
    object_missing: c('原生对象不存在或无权限。', 'The native object is unavailable or not permitted.'),
    version_missing: c('来源版本不可读。', 'The source version cannot be read.'),
    not_completed: c('任务已经受理，尚未形成可用成果。', 'The task was accepted but has not produced a usable result.'),
    recycled: c('恢复回收站中的工程后可继续编辑。', 'Restore the project from trash to edit it.'),
  } as Record<string, string>)[card?.reasonCode ?? ''] : undefined)
  return <article ref={element} className={imageStatusOnly ? 'creative-image-status' : 'creative-artifact-card'}
    data-object-kind={target.kind} data-object-id={target.id} data-object-parent-id={target.parentId} data-object-revision={target.revision} data-artifact-state={card?.state}>
    {!imageStatusOnly ? <div className="creative-artifact-icon"><Icon size={22} aria-hidden="true" /></div> : null}
    <div>
      {!imageStatusOnly ? <><strong>{title}</strong><small>{names[target.kind] ?? target.kind}{revision !== undefined ? ` · r${revision}` : ''}</small></> : null}
      {!available || imageStatusOnly ? <small role={chatImage ? 'status' : undefined}>{status}</small> : null}
      {chatImage && originals.length ? <CreativeChatImageOriginals key={JSON.stringify(originals)} originals={originals} title={title} language={language} {...(imageDelivery ? { requestedCount: imageDelivery.requestedCount } : {})} />
        : !chatImage && mediaUrl && card?.mediaKind === 'image' ? <img src={mediaUrl} alt={title} loading="lazy" />
        : !chatImage && mediaUrl && card?.mediaKind === 'video' ? <video src={mediaUrl} controls preload="metadata"><track kind="captions" /></video>
        : !chatImage && mediaUrl && card?.mediaKind === 'audio' ? <audio src={mediaUrl} controls preload="metadata"><track kind="captions" /></audio>
        : available && card.text ? <details><summary>{c('查看正文', 'Read text')}</summary><p>{card.text}</p></details> : null}
      {reason ? <details><summary>{c('查看原因', 'View reason')}</summary><p>{reason}</p></details> : null}
      <button type="button" disabled={!!error || !card?.openable} onClick={() => onOpen(target.kind, target.id, projectId, target)}>
        {chatImage ? c('在 Chat 中打开', 'Open in Chat') : card?.readOnly ? c('打开查看', 'Open to view') : c('打开编辑', 'Open to edit')}
      </button>
    </div>
  </article>
}

export function creativeArtifactMediaUrl(value: string | undefined): string | undefined {
  if (!value) return undefined
  // Chromium's registered custom schemes do not consistently expose userinfo
  // through URL.username. Validate the original authority as well as the URL.
  const authority = /^(hoodmagic-image|hoodmagic-media|hoodmagic-workbench):\/\/([^/?#]+)/u.exec(value)
  if (!authority || authority[2]?.includes('@')) return undefined
  try { const url = new URL(value); return !url.username && !url.password ? value : undefined } catch { return undefined }
}
