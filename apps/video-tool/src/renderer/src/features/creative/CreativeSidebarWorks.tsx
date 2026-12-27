import type { CreativeObjectOpener } from './creativeObjectNavigation'
import { useEffect, useState } from 'react'
import { BookOpen, Clapperboard, Film, Image, LayoutTemplate } from 'lucide-react'
import { WorkspaceItemRow } from '../../components/workspace/WorkspaceItemRow'
import type { CreativeArtifactPresentation, CreativeRecord, CreativeRequest, CreativeResponse } from '../../../../shared/creative/contracts'
import type { CreativeArtifactRef } from '../../../../shared/creative/artifacts'
import { creativeLinkTarget, creativeObjectIdentity } from './creativeObjectNavigation'

const nativeKinds: Readonly<Record<string, CreativeArtifactRef['kind']>> = {
  photocraft: 'photocraft', animation: 'animation', storyboard: 'storyboard', storyboard_book: 'storyboard',
  director: 'director_scene', director_scene: 'director_scene', director_export: 'director_export',
  library_entry: 'library_entry', asset: 'asset', template: 'template',
}

/** The tree represents native works, while node/run references stay in results. */
export function creativeSidebarWorkLinks(links: readonly CreativeRecord[], projectId: string): readonly CreativeRecord[] {
  const seen = new Set<string>()
  return links.filter(link => {
    const kind = nativeKinds[String(link.value.objectKind)], id = link.value.objectId
    if (link.projectId !== projectId || !kind || typeof id !== 'string' || !id) return false
    const key = JSON.stringify([kind, id, link.value.parentId])
    if (seen.has(key)) return false
    seen.add(key); return true
  })
}

export function CreativeSidebarWorks({ links, projectId, language, read, onOpen }: Readonly<{
  links: readonly CreativeRecord[]; projectId: string; language: 'zh' | 'en'
  read?: ((request: CreativeRequest) => Promise<CreativeResponse>) | undefined
  onOpen: CreativeObjectOpener
}>) {
  const c = (zh: string, en: string) => language === 'zh' ? zh : en
  const [cards, setCards] = useState<ReadonlyMap<string, CreativeArtifactPresentation>>(new Map())
  const [failed, setFailed] = useState(false)
  const refs = links.map(link => ({ ...creativeLinkTarget(link), kind: nativeKinds[String(link.value.objectKind)]! }))
  const scope = JSON.stringify(links.map((link, index) => [creativeObjectIdentity(refs[index]!), link.revision]))
  useEffect(() => {
    let live = true; setCards(new Map()); setFailed(false)
    if (read && refs.length) void (async () => {
      const values: CreativeArtifactPresentation[] = []
      for (let start = 0; start < refs.length; start += 30) {
        const response = await read({ type: 'artifactPresentation', projectId, refs: refs.slice(start, start + 30) })
        if (Array.isArray(response.result)) values.push(...response.result as CreativeArtifactPresentation[])
      }
      if (live) setCards(new Map(values.map(card => [creativeObjectIdentity(card.ref), card])))
    })().catch(() => { if (live) setFailed(true) })
    return () => { live = false }
  }, [projectId, scope, read])
  const names: Record<string, string> = {
    photocraft: c('图片编辑', 'Image editor'), animation: c('动画', 'Animation'), storyboard: c('分镜本', 'Storyboard'),
    director_scene: c('导演场景', 'Director scene'), director_export: c('导演台渲染', 'Director render'),
    library_entry: c('素材', 'Asset'), asset: c('素材', 'Asset'), template: c('模板', 'Template'),
  }
  return <>{links.map((link, index) => {
    const ref = refs[index]!, card = cards.get(creativeObjectIdentity(ref)), name = names[ref.kind]!
    const persisted = typeof link.value.title === 'string' ? link.value.title.trim() : typeof link.value.name === 'string' ? link.value.name.trim() : ''
    const title = card?.title && card.title !== ref.kind ? card.title : persisted || (failed ? c(`无法读取${name}`, `Cannot read ${name.toLowerCase()}`) : card ? c(`不可用的${name}`, `Unavailable ${name.toLowerCase()}`) : c(`正在读取${name}…`, `Loading ${name.toLowerCase()}…`))
    const Icon = ref.kind === 'animation' ? Film : ref.kind === 'storyboard' ? BookOpen : ref.kind === 'director_scene' || ref.kind === 'director_export' ? Clapperboard : ref.kind === 'template' ? LayoutTemplate : Image
    return <WorkspaceItemRow key={link.id} title={title} description={name} icon={<Icon size={14} aria-hidden="true"/>} buttonProps={{'data-object-id':ref.id,'data-object-parent-id':ref.parentId,'data-object-revision':ref.revision === undefined ? undefined : String(ref.revision),'data-native-work-kind':ref.kind,disabled:!!read&&!card?.openable}} onSelect={() => onOpen(String(link.value.objectKind), ref.id, projectId, creativeLinkTarget(link))}/>
  })}</>
}
