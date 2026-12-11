import { createGenerationRunEvent, type GenerationRun } from '../domain'
import {
  type AdoptGenerationProviderBindingInput,
  GenerationApplicationError,
  type GenerationApplicationServiceDependencies,
} from './GenerationApplicationContracts'
import { GenerationRunNotFoundError } from './GenerationQueryService'

export const adoptGenerationProviderBinding = async (
  dependencies: GenerationApplicationServiceDependencies,
  input: AdoptGenerationProviderBindingInput,
): Promise<GenerationRun> => {
  const required = [input.workflowId, input.runId, input.provider, input.accountScope, input.providerTaskId]
  if (required.some((value) => typeof value !== 'string' || !value.trim())) {
    throw new GenerationApplicationError('provider_result_invalid', 'Adopted provider binding is incomplete.')
  }
  return dependencies.unitOfWork.transact(input.workflowId, async (unitOfWork) => {
    const run = await unitOfWork.getRun(input.runId)
    if (!run) throw new GenerationRunNotFoundError(input.runId)
    if (run.workflowId !== input.workflowId) {
      throw new GenerationApplicationError('provider_result_invalid', 'Adopted provider binding workflow is invalid.')
    }
    const candidate = {
      provider: input.provider,
      accountScope: input.accountScope,
      providerTaskId: input.providerTaskId,
      boundAt: dependencies.clock.now(),
    }
    if (run.providerBinding) {
      if (
        run.providerBinding.provider === candidate.provider &&
        run.providerBinding.accountScope === candidate.accountScope &&
        run.providerBinding.providerTaskId === candidate.providerTaskId
      ) {
        return run
      }
      throw new GenerationApplicationError('provider_result_invalid', `Run ${run.id} already has another binding.`)
    }
    if (run.status !== 'submitting' && run.status !== 'submission_unknown') {
      throw new GenerationApplicationError(
        'provider_result_invalid',
        `Run ${run.id} cannot adopt a provider binding from ${run.status}.`,
      )
    }
    const owner = await unitOfWork.findByProviderBinding(candidate)
    if (owner && owner.id !== run.id) {
      throw new GenerationApplicationError(
        'provider_result_invalid',
        `Provider task ${candidate.providerTaskId} is already bound to run ${owner.id}.`,
      )
    }
    const adopted = await unitOfWork.transitionRun(run.id, run.revision, {
      type: 'bind_provider',
      binding: candidate,
      at: candidate.boundAt,
    })
    await unitOfWork.appendEvents([
      createGenerationRunEvent(
        {
          workflowId: adopted.workflowId,
          nodeId: adopted.nodeId,
          runId: adopted.id,
          type: 'provider.bound',
          revision: adopted.revision,
          payload: {
            accountScope: candidate.accountScope,
            provider: candidate.provider,
            providerTaskId: candidate.providerTaskId,
            recoveryAdopted: true,
          },
        },
        dependencies,
      ),
    ])
    return adopted
  })
}
