import { describe, expect, it, vi } from 'vitest'
import type { EditProject, EditProjectCommand, EditProjectIpcApi } from '../../../../shared/ipc/editProjects'
import { openingSequence } from '../canvas/application/sequenceEditorFixture'
import { canvasPictureMove } from '../canvas/application/canvasPictureOrder'
import { applyEditProjectOperation, checkEditProjectOperation, EditProjectOutcomeUnknown, newestEditProject } from './editProjectOperation'

const base = { id: 'edit-one', name: 'First', revision: 2, sequence: openingSequence.data.sequence, createdAt: '', updatedAt: '', canUndo: true, canRedo: false } satisfies EditProject
const command: EditProjectCommand = { editProjectId: base.id, expectedRevision: 1, operationId: 'op-1', type: 'reorder', clipIds: ['clip-2', 'clip-1'] }
const identity = { editProjectId: base.id, operationId: command.operationId }
const bridge = () => ({ applyEditProjectCommand: vi.fn(), getEditProjectOperation: vi.fn(), getEditProject: vi.fn() })

describe('independent editing operations', () => {
  it('checks the same operation and reads the current project after a lost reply, without resubmitting', async () => {
    const api = bridge()
    api.applyEditProjectCommand.mockRejectedValue(Error('unavailable transport'))
    api.getEditProjectOperation.mockResolvedValue({ ...identity, resultingRevision: 2 })
    api.getEditProject.mockResolvedValue({ ...base, revision: 3 })
    await expect(applyEditProjectOperation(api as unknown as EditProjectIpcApi, command, 'en')).resolves.toHaveProperty('revision', 3)
    expect(api.getEditProjectOperation.mock.calls).toEqual([[identity]])
    expect(api.applyEditProjectCommand).toHaveBeenCalledOnce()
  })
  it('does not accept another operation or another project, and distinguishes a definite conflict', async () => {
    const api = bridge()
    const editApi = api as unknown as EditProjectIpcApi
    api.applyEditProjectCommand.mockRejectedValue(Error('unavailable transport'))
    api.getEditProjectOperation.mockResolvedValue({ ...identity, operationId: 'wrong', resultingRevision: 2 })
    await expect(applyEditProjectOperation(editApi, command, 'en')).rejects.toBeInstanceOf(EditProjectOutcomeUnknown)
    api.getEditProjectOperation.mockResolvedValue({ ...identity, resultingRevision: 2 })
    api.getEditProject.mockResolvedValue({ ...base, id: 'wrong-project' })
    await expect(checkEditProjectOperation(editApi, identity)).resolves.toBeUndefined()
    api.getEditProjectOperation.mockResolvedValue(undefined)
    api.applyEditProjectCommand.mockRejectedValue(Error('Error: edit_project_revision_conflict: expected 1, current 2'))
    await expect(applyEditProjectOperation(editApi, command, 'en')).rejects.toThrow('edit_project_revision_conflict')
    expect(newestEditProject(base, { ...base, revision: 1 })).toBe(base)
  })
  it('reorders stable IDs only in a contiguous primary picture track without timed dependents', () => {
    const sequence = openingSequence.data.sequence
    const [picture] = sequence.tracks
    expect(canvasPictureMove(sequence, 'clip-2', -1)).toEqual(['clip-2', 'clip-1'])
    expect(canvasPictureMove(sequence, 'clip-2', 1)).toBeUndefined()
    expect(canvasPictureMove({ ...sequence, tracks: [picture!, { id: 'captions', kind: 'subtitle', clips: [], cues: [{ id: 'cue', text: 'Timed', startMs: 0, endMs: 100 }] }] }, 'clip-2', -1)).toBeUndefined()
    expect(canvasPictureMove({ ...sequence, tracks: [{ ...picture!, clips: [picture!.clips[0]!, { ...picture!.clips[1]!, startMs: 2500 }] }] }, 'clip-2', -1)).toBeUndefined()
  })
})
