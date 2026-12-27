import { sanitizeWorkflowNodeValue } from '@hoodmagic/video-core'
import type { NodeProps } from '@xyflow/react'
import { createContext, useContext, useEffect, useState } from 'react'
import { Clapperboard, ImagePlus, Puzzle, Video } from 'lucide-react'
import type { CreativeApi } from '../../../../shared/creative/contracts'
import type { PluginDocument } from '../../../../shared/plugins/catalog'
import { managedContentPreviewUrl, parseManagedContentLocator } from '../../../../shared/workbench/managedContentLocator'
import type { WorkflowFlowNode } from '../../workflow/workflowAdapter'
import { DirectorStageOutput } from './DirectorStageOutput'
import { PluginUnavailable } from './PluginUnavailable'
import './PluginSourceNode.css'

type Navigation = {
  api: CreativeApi
  language: 'zh' | 'en'
  boardVisible?: boolean
  localSessionId?: string
  open(document: PluginDocument): void
  focus?: { boardId: string; nodeId: string }
  clearFocus(): void
}
export const PluginNavigation = createContext<Navigation | null>(null)
type Source = Extract<WorkflowFlowNode, { type: 'director_stage' | 'director_scene' | 'animation_source' | 'photocraft_source' }>
type SourcePlugin = 'director' | 'animation' | 'photocraft'

function safePreview(value: unknown) {
  if (typeof value !== 'string') return undefined
  if (/^data:image\/(?:jpeg|png|webp);base64,[a-zA-Z0-9+/]+=*$/u.test(value)) return value
  const locator = parseManagedContentLocator(value)
  if (!locator) return undefined
  const preview = managedContentPreviewUrl(locator.id)
  return preview.startsWith('hoodmagic-workbench:') ? undefined : preview
}

async function readOriginal(api: CreativeApi, pluginId: SourcePlugin, id: string, sourceRevision: number, localSessionId?: string): Promise<PluginDocument | null> {
  const { result, error } = await api.creative({ type: 'canvasPlugin', action: 'read', pluginId, id, ...(localSessionId ? {localSessionId} : {}) })
  if (error || !result || typeof result !== 'object') return null
  const doc = result as Partial<PluginDocument>
  if (doc.id !== id || doc.pluginId !== pluginId || typeof doc.title !== 'string' || !doc.title.trim() ||
      typeof doc.attachable !== 'boolean' || typeof doc.revision !== 'number' ||
      !Number.isSafeInteger(doc.revision) || doc.revision < sourceRevision) return null
  const preview = safePreview(doc.preview)
  return { pluginId, id, title: doc.title, revision: doc.revision, attachable: doc.attachable, ...(preview ? { preview } : {}) }
}

function SourceDocument({ navigation, pluginId, data, stageId }: { stageId?: string; navigation: Navigation; pluginId: SourcePlugin; data: Source['data'] }) {
  const { api, language, localSessionId } = navigation
  const { documentId, sourceRevision, label } = data
  const zh = language === 'zh'
  const [attempt, retry] = useState(0)
  const [read, setRead] = useState<{ api: CreativeApi; localSessionId: string | undefined; attempt: number; doc: PluginDocument | null }>()
  // A matching ID alone does not identify an original across Main profiles.
  const doc = read?.api === api && read.localSessionId === localSessionId && read.attempt === attempt ? read.doc : undefined
  useEffect(() => {
    let active = true
    setRead(undefined)
    void readOriginal(api, pluginId, documentId, sourceRevision, localSessionId).catch(() => null).then(doc => {
      if (active) setRead({ api, localSessionId, attempt, doc })
    })
    return () => { active = false }
  }, [api, pluginId, documentId, sourceRevision, attempt, navigation.boardVisible, localSessionId])

  return <>
    {doc?.preview && (doc.preview.startsWith('hoodmagic-media:')
      ? <video muted preload="metadata" src={doc.preview} />
      : <img alt="" src={doc.preview} draggable={false} />)}
    <strong title={doc?.title ?? label}>{doc?.title ?? label}</strong>
    {doc ? <>
      <small>{zh ? '当前版本' : 'Current revision'} {doc.revision}</small>
      {doc.revision > sourceRevision && <small>{zh ? '挂入后原作已更新' : 'Updated since attachment'}</small>}
    </> : <>
      <small>{zh ? '挂入版本' : 'Attached revision'} {sourceRevision} · {documentId}</small>
      {doc === null
        ? <PluginUnavailable language={language} reason="unavailable" retry={() => retry(n => n + 1)} />
        : <small role="status">{zh ? '正在读取…' : 'Loading…'}</small>}
    </>}
    <button className="nodrag nopan" type="button" disabled={!doc} onClick={() => doc && navigation.open(doc)}>
      {pluginId === 'photocraft' ? (zh ? '打开图片编辑' : 'Open image editor') : stageId ? (zh ? '打开导演台' : 'Open Director') : (zh ? '编辑原作' : 'Edit original')}
    </button>
    {stageId && doc && <DirectorStageOutput stageId={stageId} sceneId={documentId} zh={zh}/>}
  </>
}

export function PluginSourceNode({ id, type, data, selected }: NodeProps<Source>) {
  const navigation = useContext(PluginNavigation)
  const language = navigation?.language ?? 'en', zh = language === 'zh'
  // Storyboards and sequences have their own strongly typed nodes. Do not infer
  // a plugin from documentId or treat an unrecognized type as an animation.
  const pluginId = type === 'director_stage' || type === 'director_scene' ? 'director' : type === 'animation_source' ? 'animation' : type === 'photocraft_source' ? 'photocraft' : undefined
  const source = pluginId && sanitizeWorkflowNodeValue({ id, type, data, position: { x: 0, y: 0 } })
  const valid = source && 'node' in source
  const Icon = pluginId === 'director' ? Video : pluginId === 'animation' ? Clapperboard : pluginId === 'photocraft' ? ImagePlus : Puzzle
  const name = pluginId === 'director' ? (zh ? '3D 导演台' : '3D Director')
    : pluginId === 'photocraft' ? (zh ? '图片编辑' : 'Image editor')
    : pluginId === 'animation' ? (zh ? '动画' : 'Animation') : (zh ? '插件原作' : 'Plugin original')
  return <article className="canvas-plugin-source" data-selected={selected} lang={language}>
    <header><Icon size={16} aria-hidden />{name}</header>
    {pluginId && valid && navigation
      ? <SourceDocument key={`${pluginId}:${data.documentId}:${data.sourceRevision}`} {...(type==='director_stage'?{stageId:id}:{})} navigation={navigation} pluginId={pluginId} data={data} />
      : <>
        {typeof data?.label === 'string' && <strong>{data.label}</strong>}
        {!pluginId && typeof type === 'string' && /^[a-zA-Z0-9_.-]{1,80}$/.test(type) && <small>{type}</small>}
        {valid && <small>{zh ? '挂入版本' : 'Attached revision'} {data.sourceRevision} · {data.documentId}</small>}
        <PluginUnavailable language={language} reason={!pluginId ? 'unknown' : !valid ? 'invalid' : 'unavailable'} />
      </>}
  </article>
}
