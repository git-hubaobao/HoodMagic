import { expect, it, vi } from 'vitest'
import { CanvasGenerationApplicationService } from './CanvasGenerationApplicationService'
it('blocks only a dirty annotation target before preflight or generation work', async () => {
  const preflight = { preflight: vi.fn() }
  const startCanvas = vi.fn()
  const service = new CanvasGenerationApplicationService({
    preflight: preflight as never, generationHost: { startCanvas },
    hasUnsavedAnnotations: (workflowId, nodeId) => workflowId === 'workflow' && nodeId === 'edited',
  })
  const identity = { workflowId: 'workflow', nodeId: 'edited', expectedWorkflowRevision: 1 }
  expect(await service.preflight(identity)).toMatchObject({ ok: false,
    diagnostics: [{ code: 'video_annotation_unsaved', nodeId: 'edited' }] })
  await expect(service.start({ ...identity, commandId: 'new-run' })).rejects.toMatchObject({ code: 'video_annotation_unsaved' })
  expect(preflight.preflight).not.toHaveBeenCalled()
  expect(startCanvas).not.toHaveBeenCalled()
})
