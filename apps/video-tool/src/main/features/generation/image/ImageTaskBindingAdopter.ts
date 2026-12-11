import type { GenerationRun } from '@hoodmagic/generation-core'
import type { ImageTask } from '@hoodmagic/image-core'

import { IMAGE_TASK_BINDING_PROVIDER } from './ImageGenerationExecutor'

export type ImageTaskBindingAdoptionHost = Readonly<{
  getRun(runId: string): Promise<GenerationRun | undefined>
  adoptProviderBinding(
    input: Readonly<{
      workflowId: string
      runId: string
      provider: string
      accountScope: string
      providerTaskId: string
    }>,
  ): Promise<GenerationRun>
}>

export type ImageTaskBindingAdoptionCoordinator = Readonly<{
  list(): Promise<readonly ImageTask[]>
}>

/**
 * Repairs the only paid-submission crash window: the coordinator task is
 * durable and carries the V2 run origin, but the V2 provider binding was not
 * committed before process loss. Legacy-only tasks are deliberately ignored.
 */
export const adoptImageTaskBindings = async (
  host: ImageTaskBindingAdoptionHost,
  coordinator: ImageTaskBindingAdoptionCoordinator,
): Promise<readonly GenerationRun[]> => {
  const adopted: GenerationRun[] = []
  const tasks = [...(await coordinator.list())].sort(
    (left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id),
  )
  for (const task of tasks) {
    const origin = task.request.origin
    if (origin.kind !== 'workflow') continue
    const run = await host.getRun(origin.runId)
    if (!run) continue
    if (
      run.mediaKind !== 'image' ||
      run.workflowId !== origin.workflowId ||
      run.nodeId !== origin.nodeId ||
      !task.id.trim() ||
      !task.request.providerProfileId.trim()
    ) {
      throw new Error(`Image task ${task.id || '<unknown>'} cannot be adopted by run ${origin.runId}.`)
    }
    if (run.providerBinding) {
      if (
        run.providerBinding.provider !== IMAGE_TASK_BINDING_PROVIDER ||
        run.providerBinding.accountScope !== task.request.providerProfileId ||
        run.providerBinding.providerTaskId !== task.id
      ) {
        throw new Error(`Image run ${run.id} is bound to a different task.`)
      }
      continue
    }
    adopted.push(
      await host.adoptProviderBinding({
        workflowId: run.workflowId,
        runId: run.id,
        provider: IMAGE_TASK_BINDING_PROVIDER,
        accountScope: task.request.providerProfileId,
        providerTaskId: task.id,
      }),
    )
  }
  return Object.freeze(adopted)
}
