import { type RefObject, useCallback, useEffect, useId, useRef, useState } from 'react'
import type { DirectorExport } from '../../../../shared/workbench/director'
import type { LibraryPage } from '../../../../shared/workbench/libraryContracts'
import { getVideoToolApi } from '../../api'
import { ModalSurface } from '../ModalSurface'
import { AssetSelectionContent, type AssetSelectionItem } from './AssetSelectionContent'
import { directorMetadataLine, libraryMetadataLine } from '../../../../shared/assetMetadata'

export type NodeBodySourceSelection =
  | Readonly<{ kind: 'text'; item: LibraryPage['items'][number] }>
  | Readonly<{ kind: 'director'; item: DirectorExport }>

/** Shared source list; callers own the captured node/editor and final adoption. */
export function NodeBodySourcePicker({ kind, language, onChoose, onClose, openerRef }: Readonly<{
  kind: 'text' | 'image' | 'video'; language: 'zh' | 'en'
  onChoose(selection: NodeBodySourceSelection): Promise<boolean>
  onClose(): void
  openerRef?: RefObject<HTMLElement | null>
}>) {
  const titleId = useId(), life = useRef({ live: true, epoch: 0 })
  const [search, setSearch] = useState(''), [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false), [error, setError] = useState<string>()
  const busyRef = useRef(false)
  const [library, setLibrary] = useState<LibraryPage['items']>([]), [exports, setExports] = useState<readonly DirectorExport[]>([])
  const [cursor, setCursor] = useState<string>()
  const zh = language === 'zh'
  const load = useCallback(async (next?: string) => {
    const epoch = ++life.current.epoch, api = getVideoToolApi()
    if (!api) return
    setLoading(true); setError(undefined)
    try {
      if (kind === 'text') {
        const page = await api.listWorkbenchLibrary({ scope: { kind: 'local' }, category: 'text', recursive: true, search, limit: 60, ...(next ? { cursor: next } : {}) })
        if (!life.current.live || life.current.epoch !== epoch) return
        setLibrary(current => next ? [...current, ...page.items] : page.items); setCursor(page.nextCursor)
      } else {
        const jobs = await api.listDirectorExports()
        if (life.current.live && life.current.epoch === epoch) setExports(jobs)
      }
    } catch {
      if (life.current.live && life.current.epoch === epoch) setError(zh ? '素材加载失败，请刷新。' : 'Unable to load sources. Refresh and try again.')
    } finally {
      if (life.current.live && life.current.epoch === epoch) setLoading(false)
    }
  }, [kind, search, zh])
  useEffect(() => {
    life.current.live = true
    void load()
    return () => { life.current.live = false; life.current.epoch++ }
  }, [load])
  const choose = async (selection: NodeBodySourceSelection) => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true); setError(undefined)
    try {
      const applied = await onChoose(selection)
      if (applied && life.current.live) onClose()
      else if (life.current.live) setError(zh ? '目标已变化，请重新打开上传菜单。' : 'The target changed. Reopen the upload menu.')
    } catch (cause) {
      if (life.current.live) setError(cause instanceof Error ? cause.message : zh ? '导入未完成，原正文保持不变。' : 'Import was not confirmed. The existing content is preserved.')
    } finally { busyRef.current = false; if (life.current.live) setBusy(false) }
  }
  const items: AssetSelectionItem[] = kind === 'text'
    ? library.filter(item => item.entry.contentKind === 'text' && item.entry.availability === 'available' && item.placement.scope.kind === 'local' && !item.placement.deletedAt).map(item => ({
      id: item.placement.id, name: item.entry.title, description: libraryMetadataLine(item, language), text: true, disabled: busy,
      onSelect: () => { void choose({ kind: 'text', item }) },
    }))
    : exports.filter(item => item.kind === kind && item.state === 'completed' && (!search || item.title.toLowerCase().includes(search.toLowerCase()))).map(item => ({
      id: item.id, name: item.title, description: directorMetadataLine(item, language), disabled: busy,
      thumbnail: { mediaType: kind === 'image' ? 'Image' : 'Video', name: item.title, previewUrl: item.thumbnailUrl ?? (kind === 'image' ? item.previewUrl : undefined) },
      onSelect: () => { void choose({ kind: 'director', item }) },
    }))
  const title = kind === 'text' ? (zh ? '素材库' : 'Library') : kind === 'image' ? (zh ? '导演台关键帧' : 'Director keyframes') : (zh ? '导演台运镜' : 'Director camera videos')
  const close = () => { if (!busyRef.current) onClose() }
  return <ModalSurface open portal labelledBy={titleId} onClose={close} {...(openerRef ? { openerRef } : {})} backdropClassName="asset-selection-backdrop" surfaceClassName="asset-selection-drawer">
    <AssetSelectionContent titleId={titleId} title={title} subtitle={zh ? '填入当前节点正文' : 'Use in this node'} language={language}
      closeLabel={zh ? '关闭' : 'Close'} search={search} searchLabel={zh ? '搜索素材' : 'Search sources'} searchPlaceholder={zh ? '搜索' : 'Search'} searchDisabled={busy}
      refreshLabel={zh ? '刷新' : 'Refresh'} refreshing={loading} loadingLabel={zh ? '加载中' : 'Loading'} emptyLabel={zh ? '暂无可用内容' : 'No available content'}
      items={items} queryError={error} onClose={close} onSearchChange={setSearch} onRefresh={() => { void load() }}
      footer={cursor && kind === 'text' ? <button type="button" disabled={busy || loading} onClick={() => { void load(cursor) }}>{zh ? '更多' : 'More'}</button> : undefined} />
  </ModalSurface>
}
