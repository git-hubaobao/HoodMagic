export type KlingElementResourceDto = Readonly<{
  receiptId: string
  name: string
  description: string
  referenceType: 'image_refer' | 'video_refer'
  kind: 'official' | 'custom'
  state: 'preparing' | 'submitted' | 'processing' | 'ready' | 'failed' | 'submission_unknown' | 'deletion_pending' | 'deletion_unknown' | 'deleted'
  canDelete: boolean
  stale: boolean
}>
export type KlingElementResourceList = Readonly<{ scope: string; resources: readonly KlingElementResourceDto[] }>
export type KlingElementCreateRequest = Readonly<{
  modelConfigId: string; expectedScope: string; requestId: string
  name: string; description: string; referenceType: 'image_refer' | 'video_refer'
  tags: readonly string[]; consentConfirmed: true
  voice?: Readonly<{ voiceId: string; expectedScope: string }>
}>
export type KlingElementApi = Readonly<{
  listKlingElementModels(): Promise<readonly Readonly<{ id: string; label: string; supportsVoice: boolean }>[]>
  listKlingElements(request: { modelConfigId: string }): Promise<KlingElementResourceList>
  syncKlingElements(request: { modelConfigId: string; expectedScope: string; kind: 'official' | 'custom'; page: number }): Promise<KlingElementResourceList>
  createKlingElement(request: KlingElementCreateRequest): Promise<KlingElementResourceList>
  refreshKlingElement(request: { modelConfigId: string; expectedScope: string; receiptId: string }): Promise<KlingElementResourceList>
  deleteKlingElement(request: { modelConfigId: string; expectedScope: string; receiptId: string; confirmed: true }): Promise<KlingElementResourceList>
}>
export const KLING_ELEMENT_IPC_CHANNELS = {
  models: 'video-tool:kling-elements:models',
  list: 'video-tool:kling-elements:list',
  sync: 'video-tool:kling-elements:sync',
  create: 'video-tool:kling-elements:create',
  refresh: 'video-tool:kling-elements:refresh',
  delete: 'video-tool:kling-elements:delete',
} as const
