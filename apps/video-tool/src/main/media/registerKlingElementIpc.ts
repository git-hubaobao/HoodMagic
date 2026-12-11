import { dialog, ipcMain } from 'electron'
import { KLING_ELEMENT_IPC_CHANNELS, type KlingElementCreateRequest } from '../../shared/ipc/klingElements'
import type { KlingElementResourceService } from './KlingElementResourceService'
import { readKlingElementSource, type KlingElementVideoSource } from './KlingElementSource'

export const registerKlingElementIpc = (service: KlingElementResourceService, uploadVideo?: (source: KlingElementVideoSource) => Promise<string>, listModels?: () => Promise<readonly { id: string; label: string; supportsVoice: boolean }[]>): void => {
  const parse = (value: unknown, keys: readonly string[]): Record<string, unknown> => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid element request.')
    const request = value as Record<string, unknown>
    if (Object.keys(request).some(key => !keys.includes(key)) || keys.some(key => key !== 'voice' && !Object.hasOwn(request,key)) ||
        typeof request.modelConfigId !== 'string' || request.modelConfigId.length > 256 ||
        (keys.includes('expectedScope') && (typeof request.expectedScope !== 'string' || !/^[a-f0-9]{64}$/u.test(request.expectedScope)))) throw new Error('Invalid element request.')
    return request
  }
  const guarded = async <T>(operation: () => Promise<T>): Promise<T> => {
    try { return await operation() } catch { throw new Error('Element operation failed or is pending. Refresh the resource state before trying another creation or deletion.') }
  }
  ipcMain.handle(KLING_ELEMENT_IPC_CHANNELS.models, () => guarded(() => listModels?.() ?? Promise.resolve([])))
  ipcMain.handle(KLING_ELEMENT_IPC_CHANNELS.list, (_event, value: unknown) => {
    const request = parse(value, ['modelConfigId'])
    return guarded(() => service.list(request.modelConfigId as string))
  })
  ipcMain.handle(KLING_ELEMENT_IPC_CHANNELS.sync, (_event, value: unknown) => {
    const request = parse(value, ['modelConfigId','expectedScope','kind','page'])
    if (!['custom','official'].includes(String(request.kind)) || !Number.isSafeInteger(request.page) || Number(request.page) < 1 || Number(request.page) > 1000) throw new Error('Invalid element list request.')
    return guarded(() => service.sync(request.modelConfigId as string, request.expectedScope as string, request.kind as 'custom' | 'official', request.page as number))
  })
  for (const action of ['refresh','delete'] as const) ipcMain.handle(KLING_ELEMENT_IPC_CHANNELS[action], (_event, value: unknown) => {
    const request = parse(value, action === 'delete' ? ['modelConfigId','expectedScope','receiptId','confirmed'] : ['modelConfigId','expectedScope','receiptId'])
    if (typeof request.receiptId !== 'string' || request.receiptId.length > 256 || (action === 'delete' && request.confirmed !== true)) throw new Error('Invalid element action.')
    return guarded(() => action === 'refresh'
      ? service.refresh(request.modelConfigId as string, request.expectedScope as string, request.receiptId as string)
      : service.deleteRemote(request.modelConfigId as string, request.expectedScope as string, request.receiptId as string, true))
  })
  ipcMain.handle(KLING_ELEMENT_IPC_CHANNELS.create, async (_event, value: unknown) => {
    const request = parse(value, ['modelConfigId','expectedScope','requestId','name','description','referenceType','tags','consentConfirmed','voice'])
    if (request.consentConfirmed !== true || !['image_refer','video_refer'].includes(String(request.referenceType)) ||
        typeof request.name !== 'string' || typeof request.description !== 'string' || typeof request.requestId !== 'string' ||
        !Array.isArray(request.tags) || request.tags.some(tag => typeof tag !== 'string')) throw new Error('Invalid element creation request.')
    if (request.voice !== undefined) {
      const voice = request.voice as Record<string, unknown>
      if (!voice || typeof voice !== 'object' || Array.isArray(voice) || Object.keys(voice).length !== 2 || typeof voice.voiceId !== 'string' || typeof voice.expectedScope !== 'string') throw new Error('Invalid voice binding.')
    }
    const current = await guarded(() => service.list(request.modelConfigId as string))
    if (current.scope !== request.expectedScope) throw new Error('The Kling account changed. Reopen element management.')
    const images = request.referenceType === 'image_refer'
    const first = await dialog.showOpenDialog({
      title: images ? '选择主体正面图（上传至 Kling 创建持久主体）' : '选择 3–8 秒 1080p 视频（上传对象存储及 Kling；人声可能创建绑定音色）',
      properties: ['openFile'], filters: [{ name: images ? 'PNG/JPEG 图片' : 'MP4/MOV 视频', extensions: images ? ['png','jpg','jpeg'] : ['mp4','mov'] }],
    })
    if (first.canceled || first.filePaths.length !== 1) return current
    let files = first.filePaths
    if (images) {
      const others = await dialog.showOpenDialog({ title: '选择 1–3 张不同角度或细节参考图', properties: ['openFile','multiSelections'], filters: [{ name: 'PNG/JPEG 图片', extensions: ['png','jpg','jpeg'] }] })
      if (others.canceled) return current
      if (others.filePaths.length < 1 || others.filePaths.length > 3) throw new Error('Choose one to three additional views.')
      files = [...first.filePaths, ...others.filePaths]
    }
    return guarded(() => service.create(request as KlingElementCreateRequest, () => readKlingElementSource(files, images ? 'image_refer' : 'video_refer', uploadVideo)))
  })
}
