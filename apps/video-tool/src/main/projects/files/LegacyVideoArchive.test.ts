import { archiveUnsupportedWorkflowNode, createPrimaryWorkflow, validateWorkflowDocument } from '@hoodmagic/video-core'
import { expect, it } from 'vitest'
import { isLegacyVideoArchive, LEGACY_VIDEO_ARCHIVE } from './LegacyVideoArchive'

function clip(mode = 'extend') {
  return archiveUnsupportedWorkflowNode({ id: 'old-video', type: 'video_generation', position: { x: 0, y: 0 },
    data: { label: 'Clip', prompt: 'A scene', generationMode: mode, duration: 5, labelMode: 'default' } }, LEGACY_VIDEO_ARCHIVE)!
}

it.each(['extend','first_frame','last_frame','first_last_frame','avatar','lip_sync','motion_control','text_only'])('keeps %s non-executable', mode => {
  const node = clip(mode)
  expect(isLegacyVideoArchive(node)).toBe(true)
  const result = validateWorkflowDocument({ ...createPrimaryWorkflow('board'), nodes: [node] })
  if (result.ok) throw new Error('Historical node accepted for execution')
  expect(result.issues.some(issue => issue.code === 'unsupported_node')).toBe(true)
})

it.each(['modelConfigId','provider','unknown','selection','sourceAsset','outputUrl'])('rejects %s in historical video data', key => {
  const node = clip(), payload = node.data.archive.payload
  payload.data = { ...payload.data as Record<string, string>, [key]: 'foreign' }
  expect(isLegacyVideoArchive(node)).toBe(false)
})

it('rejects unexpected formats, external dependencies and active modes', () => {
  expect(isLegacyVideoArchive(clip('reference'))).toBe(false)
  expect(isLegacyVideoArchive(clip('edit'))).toBe(false)
  const node = clip()
  node.data.archive.attachments = [{ kind: 'input', id: 'foreign' }]
  expect(isLegacyVideoArchive(node)).toBe(false)
  node.data.archive.attachments = []
  node.data.archive.namespace = 'foreign'
  expect(isLegacyVideoArchive(node)).toBe(false)
})
