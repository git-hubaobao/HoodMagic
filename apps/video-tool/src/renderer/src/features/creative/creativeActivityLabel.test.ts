import { expect, it } from 'vitest'
import type { CreativeConversationEvent, CreativeEvent } from '../../../../shared/creative/contracts'
import { creativeActivityIsRead, creativeActivityLabel, creativeToolActionLabel, creativeToolLabel } from './creativeActivityLabel'

it('uses specific business labels before broad tool families and keeps dynamic extension identities private', () => {
  expect(creativeToolLabel('project_document', 'zh')).toBe('项目文档')
  expect(creativeToolLabel('project_context_read', 'zh')).toBe('项目操作')
  expect(creativeToolLabel('chat_audio_generate', 'en')).toBe('Chat audio')
  expect(creativeToolLabel('chat_result_to_canvas', 'en')).toBe('Chat content action')
  expect(creativeToolLabel('skill_1234567890abcdef_0123456789ab', 'zh')).toBe('技能扩展')
  expect(creativeToolLabel('ext_1234567890abcdef_0123456789ab_remote_function', 'en')).toBe('Extension tool')
})

it.each([undefined, '', 'new_private_wire_tool', '__proto__', 'constructor', 'toString'])('uses a readable fallback for unknown identity %s without reflecting it', (tool) => {
  expect(creativeToolLabel(tool, 'zh')).toBe('业务操作')
  expect(creativeToolLabel(tool, 'en')).toBe('Project action')
})

it('keeps tool receipt phases distinct from successful delivery and never exposes wire metadata in activity text', () => {
  const event = (tool: string, phase: string): CreativeEvent => ({ sequence: 1, projectId: 'P', type: 'tool_completed', data: { tool, phase, rawRuntimePayload: 'private-wire-data' }, createdAt: '2026-11-10T00:00:00.000Z' })
  expect(creativeActivityLabel(event('generation_read', 'accepted'), 'zh')).toBe('媒体生成：已受理')
  expect(creativeActivityLabel(event('generation_read', 'unknown'), 'en')).toBe('Media generation: needs reconciliation')
  expect(creativeActivityLabel(event('project_document', 'completed'), 'en')).toBe('Project document: receipt saved')
  expect(creativeActivityLabel(event('new_private_wire_tool', 'waiting'), 'zh')).toBe('业务操作：仍在等待')
  expect(creativeActivityLabel(event('ext_1234567890abcdef_0123456789ab_remote_function', 'completed'), 'en')).toBe('Extension tool: receipt saved')
})

it('shows concrete product verbs and the safe Main action rather than broad family names', () => {
  const event = (tool: string): CreativeConversationEvent => ({ projectId: 'P', sessionId: 'A', turnId: 'turn', type: 'tool_summary', sequence: 1, tool })
  expect(creativeToolActionLabel(event('canvas_create_nodes'), 'zh')).toBe('添加画板节点')
  expect(creativeToolActionLabel(event('project_context_read'), 'en')).toBe('Read project record contents')
  expect(creativeToolActionLabel({ ...event('canvas_apply'), activity: { action: { zh: '连接图片输入', en: 'Connect image input' }, category: 'write' } }, 'en')).toBe('Connect image input')
  expect(creativeToolActionLabel(event('unrecognized_private_wire_name'), 'en')).toBe('Project action')
  expect(creativeActivityIsRead(event('project_context_read'))).toBe(true)
  expect(creativeToolActionLabel(event('photocraft_edit'), 'zh')).toBe('编辑图片')
  expect(creativeActivityIsRead(event('photocraft_list'))).toBe(true)
  expect(creativeActivityIsRead(event('photocraft_read'))).toBe(true)
  expect(creativeActivityIsRead(event('photocraft_edit'))).toBe(false)
  expect(creativeActivityIsRead(event('canvas_apply'))).toBe(false)
  expect(creativeActivityIsRead({ ...event('project_context_read'), activity: { action: { zh: '变更', en: 'Change' }, category: 'write' } })).toBe(false)
})
