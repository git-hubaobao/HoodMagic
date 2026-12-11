/** Opaque Main-owned receipts only; never remote task/template IDs, URLs, paths or credentials. */
export type AnimateAnyoneTemplateDto = Readonly<{
  receiptId: string
  name: string
  state: 'preparing' | 'submitted' | 'processing' | 'ready' | 'failed' | 'submission_unknown' | 'unavailable'
  durationSeconds: number
  canRefresh: boolean
  canForget: boolean
}>
export type AnimateAnyoneTemplateList = Readonly<{ scope: string; resources: readonly AnimateAnyoneTemplateDto[] }>
export type AnimateAnyoneTemplateCreateRequest = Readonly<{
  modelConfigId: string; expectedScope: string; requestId: string; name: string; consentConfirmed: true
}>
export type AnimateAnyoneTemplateActionRequest = Readonly<{ modelConfigId: string; expectedScope: string; receiptId: string }>
export type AnimateAnyoneResourceApi = Readonly<{
  listAnimateAnyoneTemplates(request: { modelConfigId: string }): Promise<AnimateAnyoneTemplateList>
  createAnimateAnyoneTemplate(request: AnimateAnyoneTemplateCreateRequest): Promise<AnimateAnyoneTemplateList>
  refreshAnimateAnyoneTemplate(request: AnimateAnyoneTemplateActionRequest): Promise<AnimateAnyoneTemplateList>
  forgetAnimateAnyoneTemplate(request: AnimateAnyoneTemplateActionRequest & { confirmed: true }): Promise<AnimateAnyoneTemplateList>
}>
export const ANIMATE_ANYONE_RESOURCE_IPC = {
  list: 'video-tool:animate-anyone-templates:list',
  create: 'video-tool:animate-anyone-templates:create',
  refresh: 'video-tool:animate-anyone-templates:refresh',
  forget: 'video-tool:animate-anyone-templates:forget',
} as const
