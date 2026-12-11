import { ANIMATE_ANYONE_RESOURCE_IPC, type AnimateAnyoneResourceApi, type AnimateAnyoneTemplateList } from '../shared/ipc/animateAnyoneResources'
export const createAnimateAnyoneResourceApi = (ipc: { invoke(channel: string, value: unknown): Promise<unknown> }): AnimateAnyoneResourceApi => {
  const invoke = async (channel: string, value: unknown): Promise<AnimateAnyoneTemplateList> => {
    const reply = await ipc.invoke(channel, value) as AnimateAnyoneTemplateList
    if (!reply || typeof reply.scope !== 'string' || !/^[a-f0-9]{64}$/u.test(reply.scope) || !Array.isArray(reply.resources))
      throw new Error('animate_template_reply_invalid')
    return reply
  }
  return Object.freeze({
    listAnimateAnyoneTemplates: request => invoke(ANIMATE_ANYONE_RESOURCE_IPC.list, request),
    createAnimateAnyoneTemplate: request => invoke(ANIMATE_ANYONE_RESOURCE_IPC.create, request),
    refreshAnimateAnyoneTemplate: request => invoke(ANIMATE_ANYONE_RESOURCE_IPC.refresh, request),
    forgetAnimateAnyoneTemplate: request => invoke(ANIMATE_ANYONE_RESOURCE_IPC.forget, request),
  } satisfies AnimateAnyoneResourceApi)
}
