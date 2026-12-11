import { expect, it, vi } from 'vitest'
import { createStoryboardApi } from './storyboardApi'
import { storyboardWireError } from '../main/workbench/storyboard/registerStoryboardIpc'
import { storyboardContextErrorMessage } from '../shared/workbench/storyboardErrors'

it.each([
  ['upstream_media_empty','请先上传素材或断开连接'],
  ['upstream_text_empty','请先填写文本或断开连接'],
  ['upstream_selection_missing','请选择上游结果'],
  ['upstream_artifact_missing','素材已丢失，请重新上传'],
  ['storyboard_target_deleted','来源镜头已删除'],
  ['incompatible_media','当前模型不支持此素材'],
])('carries %s from Main through the plain bridge into safe Chinese', async (code,message) => {
  const wire = storyboardWireError({ code, nodeId:'node-1',edgeId:'edge-1',portId:'references',message:'Bearer private',payload:{key:'private'} })
  const api = createStoryboardApi({invoke:vi.fn(async()=>({ok:false,error:wire})),on:vi.fn(),removeListener:vi.fn()})
  for (const invoke of [()=>api.getStoryboardBook('book'),()=>api.previewCanvasStoryboardInput({workflowId:'workflow',nodeId:'node'}),()=>api.applyStoryboardCommand({} as never)]) {
    try { await invoke();throw Error('Expected rejection') } catch(error) {
      expect(error).toMatchObject({code,nodeId:'node-1',edgeId:'edge-1'})
      expect(storyboardContextErrorMessage(error,'zh')).toBe(message)
      expect(JSON.stringify(error)).not.toContain('private')
    }
  }
})
