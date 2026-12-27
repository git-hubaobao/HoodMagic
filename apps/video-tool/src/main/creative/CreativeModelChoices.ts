import type { CreativeModelChoice } from '../../shared/creative/contracts'
import type { MediaConfigurationV5Service } from '../media/mediaConfigurationV5Service'
import { classifyAssistantError } from './CreativeAssistantErrors'
import { agentModelConfigurationFingerprint, resolveAgentModelPolicy } from './runtime/AgentModelPolicy'
import { isAgentModelProbeValid, type AgentModelProbeEvidence } from './runtime/AgentModelProbe'

/** This snapshot is for the read-only model menu. Sending, dequeuing and
 * capability testing continue to resolve their own current execution binding. */
export async function listCreativeModelChoices(
  inspect: () => ReturnType<MediaConfigurationV5Service['inspectRuntimeBindings']>,
  evidence: (modelId: string) => Promise<AgentModelProbeEvidence | undefined>,
): Promise<readonly CreativeModelChoice[]> {
  const { catalog, bindings } = await inspect()
  const connections = new Map(catalog.providerConnections.map(connection => [connection.id, connection]))
  const providers = new Map(catalog.providerProfiles.map(provider => [provider.id, provider]))
  const candidates = catalog.mediaModelConfigs.filter(model => model.mediaKind === 'text')
  const preferred = catalog.defaults.defaultTextModelId
  if (preferred) candidates.sort((a, b) => Number(b.id === preferred) - Number(a.id === preferred))
  return Promise.all(candidates.map(async candidate => {
    const connection = connections.get(candidate.providerConnectionId)
    const provider = connection ? providers.get(connection.providerProfileId) : undefined
    let state: CreativeModelChoice['state'] = 'unavailable'
    const resolved = bindings.get(candidate.id)
    if (candidate.enabled && connection?.enabled && provider?.enabled && resolved && candidate.textInputPolicy) {
      try {
        const policy = resolveAgentModelPolicy(resolved, candidate.textInputPolicy)
        const saved = await evidence(candidate.id)
        state = isAgentModelProbeValid(saved, agentModelConfigurationFingerprint(resolved, policy)) ? 'ready' : saved ? 'retest_required' : 'untested'
      } catch (error) { state = classifyAssistantError(error).code === 'model_protocol_unsupported' ? 'unsupported' : 'unavailable' }
    }
    return { modelConfigId: candidate.id, label: candidate.label, providerLabel: provider?.name ?? '', state }
  }))
}
