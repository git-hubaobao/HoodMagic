import { useEffect, useMemo, useRef, useState } from 'react'
import type { AssetItem } from '@hoodmagic/video-core'
import type { EditProject, EditProjectIpcApi } from '../../../../shared/ipc/editProjects'
import { managedContentPreviewUrl, parseManagedContentLocator } from '../../../../shared/workbench/managedContentLocator'
import type { LibraryPage, WorkbenchLibraryApi } from '../../../../shared/workbench/libraryContracts'
import { editingAssetAvailable } from './EditProjectMediaControls'
import type { WorkspaceAsset } from './WorkspaceAssetBin'

export function useWorkspaceAssets(api: EditProjectIpcApi, project: EditProject, assets: readonly AssetItem[]) {
  const { id: editProjectId, revision: expectedRevision } = project
  const [checked, setChecked] = useState<{ revision: number; assets: ReadonlyMap<string, { missing: boolean; url?: string }> }>()
  useEffect(() => {
    if (!api.getEditProjectAssetPreview || !project.assets?.length) return
    const get = api.getEditProjectAssetPreview
    const references = project.assets
    let live = true; let offset = 0
    const consume = async () => {
      while (live && offset < references.length) {
        const ref = references[offset++]!
        try {
          const state = await get({ editProjectId, expectedRevision, assetId: ref.id })
          if (!live || state.assetId !== ref.id) continue
          setChecked(previous => ({ revision: expectedRevision, assets: new Map([
            ...(previous?.revision === expectedRevision ? previous.assets : []), [ref.id, state],
          ]) }))
        } catch { /* Transport errors are not evidence of a missing original. */ }
      }
    }
    for (let worker = 0; worker < Math.min(4, references.length); worker++) void consume()
    return () => { live = false }
  }, [api, editProjectId, expectedRevision, project.assets])
  const legacyLibrary = useMemo(() => assets.filter(editingAssetAvailable).flatMap((asset): WorkspaceAsset[] => {
    const kind = asset.assetType === 'Image' ? 'image' : asset.assetType === 'Audio' ? 'audio' : asset.assetType === 'Video' ? 'video' : undefined
    const managed = parseManagedContentLocator(asset.assetUrl) ?? (asset.url && parseManagedContentLocator(asset.url))
    if (!kind || !managed || !managed.id) return []
    const url = managedContentPreviewUrl(managed.id)
    return [{ id: asset.id, name: asset.name, kind, url, ...(asset.thumbnailUrl || kind === 'image' ? { thumbnail: asset.thumbnailUrl ?? url } : {}) }]
  }), [assets])
  const workbench = api as EditProjectIpcApi & Partial<WorkbenchLibraryApi>
  const [page, setPage] = useState<{ items: LibraryPage['items']; next?: string }>()
  const loading = useRef(false)
  const loadLibrary = async (more = false) => {
    if (!workbench?.listWorkbenchLibrary || loading.current || (!more && page)) return
    loading.current = true
    const cursor = more ? page?.next : undefined
    try {
      const response = await workbench.listWorkbenchLibrary({ scope: { kind: 'local' }, category: 'all', recursive: true, limit: 100, ...(cursor ? { cursor } : {}) })
      setPage(previous => ({ items: [...(cursor ? previous?.items ?? [] : []), ...response.items], ...(response.nextCursor ? { next: response.nextCursor } : {}) }))
    } finally { loading.current = false }
  }
  const library = page ? page.items.flatMap(({ entry, placement }): WorkspaceAsset[] => {
    if (entry.contentKind !== 'video' && entry.contentKind !== 'image' && entry.contentKind !== 'audio') return []
    const preview = entry.previewUrl && parseManagedContentLocator(entry.previewUrl)
    return [{ id: placement.id, name: entry.title, kind: entry.contentKind,
      selection: { entryId: entry.id, placementId: placement.id, expectedEntryRevision: entry.revision, expectedPlacementRevision: placement.revision },
      ...(entry.availability === 'missing' || entry.availability === 'remote' ? { missing: true } : {}),
      ...(entry.durationMs ? { durationMs: entry.durationMs } : {}), ...(entry.thumbnailUrl ? { thumbnail: entry.thumbnailUrl } : {}),
      ...(preview ? { url: managedContentPreviewUrl(preview.id) } : {}) }]
  }) : legacyLibrary
  const items = useMemo(() => (project.assets ?? []).map((asset): WorkspaceAsset => {
    const info = checked?.revision === expectedRevision ? checked.assets.get(asset.id) : undefined
    const url = info?.url
    return { id: asset.id, name: asset.name, kind: asset.kind, durationMs: asset.source.durationMs,
      ...(info?.missing ? { missing: true } : {}), ...(url ? { url, ...(asset.kind === 'image' ? { thumbnail: url } : {}) } : {}) }
  }), [project.assets, checked, expectedRevision])
  const ref = useRef(0)
  const cancelPreview = () => { ++ref.current }
  const preview = async (asset: WorkspaceAsset) => {
    const token = ++ref.current
    if (asset.selection && !asset.url && !asset.missing && workbench?.previewWorkbenchLibrary) {
      const selected = await workbench.previewWorkbenchLibrary(asset.selection.entryId, asset.selection.placementId)
      return { token, url: selected.entry.revision === asset.selection.expectedEntryRevision ? selected.mediaUrl : undefined }
    }
    if (asset.url || asset.missing || !api.getEditProjectAssetPreview || !project.assets?.some(item => item.id === asset.id)) return { token, url: asset.url }
    const result = await api.getEditProjectAssetPreview({ editProjectId, expectedRevision, assetId: asset.id })
    return { token, url: result.assetId === asset.id ? result.url : undefined }
  }
  return { items, library, loadLibrary, libraryHasMore: Boolean(page?.next), preview, isCurrent: (token: number) => token === ref.current, cancelPreview }
}
