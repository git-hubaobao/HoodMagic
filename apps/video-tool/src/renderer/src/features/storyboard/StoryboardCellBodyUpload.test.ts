import { expect, it, vi } from 'vitest'
import type { StoryboardApi, StoryboardCell, StoryboardColumn } from '../../../../shared/workbench/storyboardContracts'
import { uploadStoryboardCellBody } from './StoryboardCellBodyUpload'
import type { StoryboardEditorController } from './StoryboardEditorController'
import { flushStoryboardBookHosts } from './storyboardHostSessions'

it('replays an acknowledged body upload with its original cell/revision and command after a lost reply', async () => {
  const requests: unknown[] = []
  let valueRevision = 3
  const cell = { bookId: 'upload-book', rowId: 'row', columnId: 'col', cellId: 'body', valueRevision } as StoryboardCell
  const controller = { clientId: 'upload-test', flush: vi.fn(async () => {}), load: vi.fn(async () => {}), getCell: () => ({ ...cell, valueRevision }) } as unknown as StoryboardEditorController
  const api = { importStoryboardCellMedia: vi.fn(async request => { requests.push(structuredClone(request)); if (requests.length === 1) { valueRevision++; throw new Error('acknowledgement lost') } return { commandId: request.commandId } }) } as unknown as StoryboardApi
  const col = { kind: 'image', binding: { kind: 'reference', role: 'subject', semanticOrder: 1 } } as StoryboardColumn
  await expect(uploadStoryboardCellBody(api, controller, cell, col)).rejects.toThrow('acknowledgement lost')
  await expect(flushStoryboardBookHosts('upload-book')).rejects.toThrow('storyboard_operation_unconfirmed')
  await uploadStoryboardCellBody(api, controller, cell, col)
  expect(requests[0]).toEqual(requests[1])
  expect(requests[0]).toMatchObject({ target: { cellId: 'body', rowId: 'row' }, role: 'subject', expectedValueRevision: 3 })
  await flushStoryboardBookHosts('upload-book')
  expect(controller.load).toHaveBeenCalledOnce()
})
