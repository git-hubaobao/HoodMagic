import type { VideoGenerationRequest, VideoOperationAttachment } from '@hoodmagic/video-core'
export type ResolvedVideoAttachment = Readonly<{ type: 'file' | 'link'; url: string }>
export type VideoAttachmentResolver = (input: Readonly<{ attachments: readonly VideoOperationAttachment[]; modelConfigId: string; providerConnectionId: string; signal?: AbortSignal }>) => Promise<readonly ResolvedVideoAttachment[]>
export const prepareVideoAttachments = async (request: VideoGenerationRequest, providerConnectionId: string, resolve?: VideoAttachmentResolver, signal?: AbortSignal): Promise<VideoGenerationRequest> => {
  const fail = (): never => { throw Object.assign(new Error('附件不可用于当前视频操作。'), { code: 'video_attachment_invalid' }) }
  if (request.providerAttachments !== undefined) return fail()
  const attachments = request.attachments
  if (!attachments?.length) return request
  if (!request.modelConfigId || attachments.length > 1 || !['wan3.0-video', 'wan3.0-video-prime'].includes(request.model) || !['reference', 'edit', 'extend'].includes(request.mode) || !resolve) return fail()
  const resolved = await resolve({ attachments, modelConfigId: request.modelConfigId, providerConnectionId, ...(signal ? {signal} : {}) })
  if (resolved.length !== attachments.length) return fail()
  for (let index = 0; index < resolved.length; index++) {
    const item = resolved[index]!, expected = attachments[index]!.kind === 'web_link' ? 'link' : 'file'
    if (item.type !== expected) return fail()
    try { const url = new URL(item.url); if (!['http:','https:'].includes(url.protocol) || url.username || url.password) return fail() } catch { return fail() }
  }
  return Object.freeze({ ...request, providerAttachments: Object.freeze(resolved.map(item => Object.freeze({...item}))) })
}
