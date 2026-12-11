import {
  EDIT_PROJECT_ASSET_BATCH_LIMIT, EDIT_PROJECT_ASSET_IPC, type EditProjectAssetIpcApi,
} from '../shared/ipc/editProjectAssets'

type Ipc = Readonly<{ invoke(channel: string, request: unknown): Promise<unknown> }>
type FileUtilities = Readonly<{ getPathForFile(file: File): string }>

/** Only disk-backed File handles may grant paths; never trust a caller's path or spread extra keys over IPC. */
export function createEditProjectAssetApi(ipc: Ipc, files: FileUtilities): EditProjectAssetIpcApi {
  const invoke = <T>(channel: string, request: unknown) => ipc.invoke(channel, request) as Promise<T>
  const identity = ({ editProjectId, expectedRevision }: { editProjectId: string; expectedRevision: number }) =>
    ({ editProjectId, expectedRevision })
  const mutation = (request: Parameters<EditProjectAssetIpcApi['importEditProjectAssets']>[0]) =>
    ({ ...identity(request), operationId: request.operationId })
  const granted = (file: File): string => {
    const path = files.getPathForFile(file)
    if (!path) throw new Error('edit_project_disk_file_required')
    return path
  }
  return Object.freeze<EditProjectAssetIpcApi>({
    importEditProjectAssets: async (request, selected) => {
      if (selected !== undefined && (!Array.isArray(selected) || !selected.length || selected.length > EDIT_PROJECT_ASSET_BATCH_LIMIT))
        throw new Error('edit_project_asset_batch_invalid')
      return invoke(EDIT_PROJECT_ASSET_IPC.import, { ...mutation(request), ...(selected ? { files: selected.map(granted) } : {}) })
    },
    referenceEditProjectAsset: request => invoke(EDIT_PROJECT_ASSET_IPC.reference, {
      ...mutation(request), ...('assetId' in request ? { assetId: request.assetId } : { selection: {
        entryId: request.selection.entryId, placementId: request.selection.placementId,
        expectedEntryRevision: request.selection.expectedEntryRevision, expectedPlacementRevision: request.selection.expectedPlacementRevision,
      } }),
    }),
    getEditProjectAssetPreview: request => invoke(EDIT_PROJECT_ASSET_IPC.preview, { ...identity(request), assetId: request.assetId }),
    removeEditProjectAsset: request => invoke(EDIT_PROJECT_ASSET_IPC.remove, { ...mutation(request), assetId: request.assetId }),
    relinkEditProjectAsset: async (request, file) => invoke(EDIT_PROJECT_ASSET_IPC.relink, {
      ...mutation(request), assetId: request.assetId, ...(file === undefined ? {} : { file: granted(file) }),
    }),
  })
}
