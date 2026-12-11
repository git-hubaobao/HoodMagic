import { dialog, ipcMain } from 'electron'
import { ANIMATE_ANYONE_RESOURCE_IPC, type AnimateAnyoneTemplateCreateRequest } from '../../shared/ipc/animateAnyoneResources'
import type { AnimateAnyoneTemplateResourceService } from './AnimateAnyoneTemplateResourceService'
import { readAnimateAnyoneTemplateSource, type AnimateAnyoneTemplateSource } from './AnimateAnyoneTemplateSource'

export const registerAnimateAnyoneResourceIpc = (
  service: AnimateAnyoneTemplateResourceService,
  upload: (source: AnimateAnyoneTemplateSource) => Promise<string>,
): void => {
  const parse = (value: unknown, keys: readonly string[]): Record<string, unknown> => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('animate_template_request_invalid')
    const input = value as Record<string, unknown>
    if (Object.keys(input).length !== keys.length || keys.some(key => !Object.hasOwn(input,key)) ||
        typeof input.modelConfigId !== 'string' || !input.modelConfigId.trim() || input.modelConfigId.length > 256 ||
        (keys.includes('expectedScope') && (typeof input.expectedScope !== 'string' || !/^[a-f0-9]{64}$/u.test(input.expectedScope))) ||
        (keys.includes('receiptId') && (typeof input.receiptId !== 'string' || !/^[a-f0-9-]{36}$/iu.test(input.receiptId))))
      throw new Error('animate_template_request_invalid')
    return input
  }
  const guarded = async <T>(operation: () => Promise<T>): Promise<T> => {
    try { return await operation() } catch (error) {
      const code = error instanceof Error && /^animate_template_[a-z_]{1,64}$/u.test(error.message)
        ? error.message : 'animate_template_operation_failed'
      throw new Error(code)
    }
  }
  ipcMain.handle(ANIMATE_ANYONE_RESOURCE_IPC.list, (_event, value: unknown) => {
    const request = parse(value,['modelConfigId'])
    return guarded(() => service.list(request.modelConfigId as string))
  })
  ipcMain.handle(ANIMATE_ANYONE_RESOURCE_IPC.refresh, (_event, value: unknown) => {
    const request = parse(value,['modelConfigId','expectedScope','receiptId'])
    return guarded(() => service.refresh(request.modelConfigId as string,request.expectedScope as string,request.receiptId as string))
  })
  ipcMain.handle(ANIMATE_ANYONE_RESOURCE_IPC.forget, (_event, value: unknown) => {
    const request = parse(value,['modelConfigId','expectedScope','receiptId','confirmed'])
    if (request.confirmed !== true) throw new Error('animate_template_request_invalid')
    return guarded(() => service.forget(request.modelConfigId as string,request.expectedScope as string,request.receiptId as string,true))
  })
  const creating = new Set<string>()
  ipcMain.handle(ANIMATE_ANYONE_RESOURCE_IPC.create, (_event, value: unknown) => guarded(async () => {
    const request = parse(value,['modelConfigId','expectedScope','requestId','name','consentConfirmed'])
    if (request.consentConfirmed !== true || typeof request.requestId !== 'string' ||
        !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/iu.test(request.requestId) ||
        typeof request.name !== 'string' || request.name !== request.name.trim() || !request.name || request.name.length > 100 ||
        /[\u0000-\u001f\u007f]/u.test(request.name)) throw new Error('animate_template_request_invalid')
    const modelConfigId = request.modelConfigId as string
    if (creating.has(modelConfigId)) throw new Error('animate_template_creation_in_progress')
    creating.add(modelConfigId)
    try {
      const current = await service.list(modelConfigId)
      if (current.scope !== request.expectedScope) throw new Error('animate_template_account_changed')
      const selected = await dialog.showOpenDialog({
        title: '选择动作视频 / Choose motion video: upload to public storage and Bailian; template creation may be billed',
        properties: ['openFile'], filters: [{ name: 'MP4 / AVI / MOV (2–60s, 200–2048px, 24+fps, H.264/H.265)', extensions: ['mp4','avi','mov'] }],
      })
      if (selected.canceled) return current
      if (selected.filePaths.length !== 1) throw new Error('animate_template_source_invalid')
      const source = await readAnimateAnyoneTemplateSource(selected.filePaths[0]!)
      return await service.create(request as AnimateAnyoneTemplateCreateRequest, source, () => upload(source))
    } finally { creating.delete(modelConfigId) }
  }))
}
