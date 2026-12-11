import type {
  WorkflowAudioGenerationNode,
  WorkflowDocument,
  WorkflowNode,
  WorkflowPosition,
} from '@hoodmagic/video-core'
import { completeWorkflowTransferRecipeFields } from '@hoodmagic/video-core'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  AudioLegacyDisplayBindingProjection,
  AudioParameterControlProjection,
} from '../../../../shared/ipc/audioParameterSchema'
import type {
  AudioGenerationNodeViewDto,
  ProviderRuntimeCatalogPublicDto,
  VideoToolApi,
} from '../../../../shared/video'
import type { CanvasQueryClient } from '../../features/canvas/application/CanvasQueryClient'
import { rendererErrorMessage } from '../../i18n'
import { audioErrorMessage } from '../../i18n/audioErrors'
import { recoverableAudioRun } from '../../i18n/audioRecovery'
import { flattenReadyRuntimeCatalogModels } from '../../media/mediaCatalogModel'
import {
  type AudioGenerationDefaults,
  createAudioResultNodeFromGenerationArtifact,
  hasWorkflowCapacityFor,
} from '../../workflow/canvasModel'
import { projectAudioGenerationViews } from '../../workflow/workflowRuntimeProjection'
import type { WorkflowRuntimeState } from '../../workflow/workflowRuntimeState'
import { audioViewNodeIds } from './audioGenerationProjection'

export {
  audioGenerationMutationsDisabled,
  audioViewNodeIds,
  generatedAudioReferencesFor,
  isAudioGenerationViewStale,
  useGeneratedAudioReferences,
} from './audioGenerationProjection'

export type AudioGenerationNodePatch = Omit<
  Partial<WorkflowAudioGenerationNode['data']>,
  'responseFormat' | 'speed' | 'voice' | 'modelConfigId' | 'parameterState'
> & {
  responseFormat?: WorkflowAudioGenerationNode['data']['responseFormat'] | null
  speed?: number | null
  voice?: string | null
  modelConfigId?: string | null
  parameterState?: WorkflowAudioGenerationNode['data']['parameterState'] | null
}

export const applyAudioGenerationNodePatch = (
  data: WorkflowAudioGenerationNode['data'],
  patch: AudioGenerationNodePatch,
): WorkflowAudioGenerationNode['data'] => {
  const { responseFormat, speed, voice, modelConfigId, parameterState, ...rest } = patch
  const next: WorkflowAudioGenerationNode['data'] = { ...data, ...rest }
  const transferRecipe = patch.transferRecipe ?? completeWorkflowTransferRecipeFields(data.transferRecipe, patch)
  if (transferRecipe) next.transferRecipe = transferRecipe
  if (modelConfigId === null) delete next.modelConfigId
  else if (modelConfigId !== undefined) next.modelConfigId = modelConfigId
  if (parameterState === null) delete next.parameterState
  else if (parameterState !== undefined) next.parameterState = parameterState
  if (voice === null) delete next.voice
  else if (voice !== undefined) next.voice = voice
  if (responseFormat === null) delete next.responseFormat
  else if (responseFormat !== undefined) next.responseFormat = responseFormat
  if (speed === null) delete next.speed
  else if (typeof speed === 'number') next.speed = speed
  return next
}

export type WorkflowAudioParameterControl = AudioParameterControlProjection

export type WorkflowAudioModelOption = Readonly<{
  id: string
  label: string
  providerId: string
  model: string
  parameterSchemaId: string
  parameterControls: readonly WorkflowAudioParameterControl[]
  legacyDisplayBindings: readonly AudioLegacyDisplayBindingProjection[]
  supportsVoiceClone?: boolean
  supportsVoiceDesign?: boolean
  canListVoices?: boolean
  maxInputChars: number
  promptReferenceMode?: import('@hoodmagic/image-core').AudioPromptReferenceMode
  referencePolicy?: import('@hoodmagic/image-core').AudioReferencePolicy
  legacyOpenAiSpeech: boolean
  audioIntent?: 'speech' | 'sound' | 'music' | 'video_to_sound' | 'text_to_sound'
  isIntentDefault?: boolean
  musicInputModes?: readonly ('description' | 'lyrics' | 'auto_lyrics')[]
  lyricsUsesDescription?: boolean
  supportsInstrumental?: boolean
  supportsCoverPreprocess?: boolean
}>

export const audioIntentForNode = (
  node: WorkflowAudioGenerationNode,
  options: readonly WorkflowAudioModelOption[],
): 'speech' | 'music' | 'video_to_sound' | 'text_to_sound' => {
  const intent = node.data.audioIntent ?? options.find((option) => option.id === node.data.modelConfigId)?.audioIntent
  return intent === 'music' || intent === 'video_to_sound' || intent === 'text_to_sound' ? intent : 'speech'
}

const terminal = new Set(['cancelled', 'failed', 'interrupted', 'succeeded'])
const retryable = new Set(['cancelled', 'failed'])

export const hasActiveAudioGenerationRun = (views: ReadonlyMap<string, AudioGenerationNodeViewDto>): boolean =>
  [...views.values()].some((view) => view.runs.some((run) => !terminal.has(run.status)))

export type AudioActionSingleFlight = Readonly<{
  run(key: string, action: () => Promise<void>): Promise<void>
  isPending(key: string): boolean
}>

export const createAudioActionSingleFlight = (): AudioActionSingleFlight => {
  const pending = new Map<string, Promise<void>>()
  return {
    run: (key, action) => {
      const existing = pending.get(key)
      if (existing) return existing
      const operation = Promise.resolve()
        .then(action)
        .finally(() => {
          if (pending.get(key) === operation) pending.delete(key)
        })
      pending.set(key, operation)
      return operation
    },
    isPending: (key) => pending.has(key),
  }
}

export const audioParameterStateDefaults = (
  option: Pick<WorkflowAudioModelOption, 'parameterControls' | 'parameterSchemaId'>,
): NonNullable<WorkflowAudioGenerationNode['data']['parameterState']> => ({
  schemaId: option.parameterSchemaId,
  values: Object.fromEntries(option.parameterControls.map((control) => [control.key, control.defaultValue])),
})

const isAudioParameterPrimitive = (value: unknown): value is string | number | boolean =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'

type AudioParameterValueData = Pick<WorkflowAudioGenerationNode['data'], 'transferRecipe' | 'parameterState' | 'voice' | 'speed' | 'responseFormat'>
const legacyDisplayValuesFor = (
  data: AudioParameterValueData,
  bindings: readonly AudioLegacyDisplayBindingProjection[],
): Readonly<Record<string, string | number | boolean>> =>
  Object.fromEntries(
    bindings.flatMap((binding) => {
      const value = data[binding.legacyField]
      return value === undefined || !isAudioParameterPrimitive(value) ? [] : [[binding.parameterKey, value] as const]
    }),
  )

export const audioParameterValuesForData = (
  data: AudioParameterValueData,
  option: WorkflowAudioModelOption,
): Readonly<Record<string, string | number | boolean>> => {
  if (data.transferRecipe) {
    return data.parameterState
      ? { ...data.parameterState.values }
      : legacyDisplayValuesFor(data, option.legacyDisplayBindings)
  }
  const defaults = audioParameterStateDefaults(option)
  if (data.parameterState?.schemaId === option.parameterSchemaId) {
    return { ...defaults.values, ...data.parameterState.values }
  }
  if (data.parameterState === undefined) {
    return { ...defaults.values, ...legacyDisplayValuesFor(data, option.legacyDisplayBindings) }
  }
  return defaults.values
}

export const audioParameterValuesFor = (node: WorkflowAudioGenerationNode, option: WorkflowAudioModelOption) =>
  audioParameterValuesForData(node.data, option)

export const audioModelOptionsFromCatalog = (
  catalog: ProviderRuntimeCatalogPublicDto,
): readonly WorkflowAudioModelOption[] =>
  flattenReadyRuntimeCatalogModels(catalog, 'audio', 'canvas').flatMap(({ model }) => {
    if (model.mediaKind !== 'audio') return []
    const maxInputChars = model.capabilities.maxInputChars
    if (maxInputChars < 1) return []
    return [
      {
        id: model.modelConfigId,
        label: model.display.modelLabel,
        providerId: '',
        model: model.display.modelLabel,
        parameterSchemaId: model.capabilities.parameterSchema?.schemaId ?? model.modelConfigId,
        parameterControls: model.capabilities.parameterSchema?.controls ?? [],
        legacyDisplayBindings: model.capabilities.parameterSchema?.legacyDisplayBindings ?? [],
        maxInputChars,
        ...(model.capabilities.supportsVoiceClone ? { supportsVoiceClone: true } : {}),
        ...(model.capabilities.supportsVoiceDesign ? { supportsVoiceDesign: true } : {}),
        ...(model.capabilities.canListVoices ? { canListVoices: true } : {}),
        ...(model.capabilities.referencePolicy ? { referencePolicy: model.capabilities.referencePolicy } : {}),
        ...(model.capabilities.promptReferenceMode
          ? { promptReferenceMode: model.capabilities.promptReferenceMode }
          : {}),
        ...(model.capabilities.audioIntent
          ? {
              audioIntent: model.capabilities.audioIntent,
              isIntentDefault: catalog.defaults[model.capabilities.audioIntent] === model.modelConfigId,
            }
          : {}),
        ...(model.capabilities.lyricsUsesDescription === undefined
          ? {}
          : { lyricsUsesDescription: model.capabilities.lyricsUsesDescription }),
        ...(model.capabilities.supportsInstrumental === undefined
          ? {}
          : { supportsInstrumental: model.capabilities.supportsInstrumental }),
        ...(model.capabilities.supportsCoverPreprocess ? { supportsCoverPreprocess: true } : {}),
        ...(model.capabilities.musicInputModes ? { musicInputModes: model.capabilities.musicInputModes } : {}),
        legacyOpenAiSpeech: false,
      },
    ]
  })

export const defaultAudioGenerationFromCatalog = (
  catalog: ProviderRuntimeCatalogPublicDto,
): AudioGenerationDefaults | undefined => {
  const options = audioModelOptionsFromCatalog(catalog).filter((option) => option.audioIntent === 'speech')
  const defaultId = catalog.defaults.speech
  const selected =
    options.find((option) => option.id === defaultId) ?? [...options].sort((a, b) => a.id.localeCompare(b.id))[0]
  if (!selected) return undefined
  return {
    modelConfigId: selected.id,
    providerId: selected.providerId,
    model: selected.model,
    parameterState: audioParameterStateDefaults(selected),
  }
}

export type AudioRunDisabledCode = 'active' | 'model' | 'parameters' | 'prompt'

export const audioRunDisabledCode = (
  node: WorkflowAudioGenerationNode,
  text: string,
  view: AudioGenerationNodeViewDto | undefined,
  options: readonly WorkflowAudioModelOption[],
): AudioRunDisabledCode | undefined => {
  if (view?.runs.some((run) => !terminal.has(run.status))) return 'active'
  const selected = options.find((candidate) => candidate.id === node.data.modelConfigId)
  if (!selected) return 'model'
  if (selected.audioIntent && selected.audioIntent !== audioIntentForNode(node, options)) return 'model'
  if (
    node.data.transferRecipe?.missingFields.length ||
    node.data.transferRecipe?.inputs.some((input) => input.state !== 'retained')
  )
    return 'parameters'
  if (
    node.data.transferRecipe &&
    selected.parameterControls.some((control) => !Object.hasOwn(audioParameterValuesFor(node, selected), control.key))
  )
    return 'parameters'
  if (audioParameterValuesFor(node, selected).voiceId === '__voice_unavailable__') return 'parameters'
  const musicLyrics =
    audioIntentForNode(node, options) === 'music' &&
    node.data.audioContent?.instrumental !== true &&
    node.data.audioContent?.musicInputMode === 'lyrics' &&
    Boolean(node.data.audioContent.lyrics.trim())
  const dormantDescription = musicLyrics && selected.lyricsUsesDescription === false
  if ((!text && !musicLyrics && audioIntentForNode(node, options) !== 'video_to_sound') || text.length > 9999 || (!dormantDescription && text.length > selected.maxInputChars))
    return 'prompt'
  if (
    node.data.parameterState?.schemaId !== undefined &&
    node.data.parameterState.schemaId !== selected.parameterSchemaId
  )
    return 'parameters'
  if (selected.legacyOpenAiSpeech === false && node.data.parameterState === undefined) return 'parameters'
  return undefined
}

export const useAudioGenerationState = (
  queryClient: Pick<CanvasQueryClient, 'loadAudioRuntime'>,
  catalog: ProviderRuntimeCatalogPublicDto,
  workflowId: string,
  runtimeState?: WorkflowRuntimeState,
) => {
  const modelOptions = useMemo(() => audioModelOptionsFromCatalog(catalog), [catalog])
  const [availability, setAvailability] = useState<Awaited<ReturnType<VideoToolApi['getAudioGenerationAvailability']>>>(
    {
      available: false,
      runtimeV2Enabled: true,
      reason: 'configuration_required',
    },
  )
  const [views, setViews] = useState<
    ReadonlyMap<string, Awaited<ReturnType<VideoToolApi['getAudioGenerationNodeView']>>>
  >(() => new Map())
  const eventSequenceRef = useRef(0)
  const runtimeStateRef = useRef(runtimeState)
  runtimeStateRef.current = runtimeState
  useEffect(() => {
    if (runtimeState?.workflowId !== workflowId || runtimeState.status !== 'ready') return
    setViews((current) => projectAudioGenerationViews(runtimeState, current))
  }, [runtimeState, workflowId])
  const prepare = useCallback(
    async (nodes: readonly WorkflowNode[], signal?: AbortSignal): Promise<(() => void) | undefined> => {
      const nodeIds = audioViewNodeIds(nodes)
      const outcome = await queryClient.loadAudioRuntime(
        {
          workflowId,
          nodeIds,
          afterSequence: eventSequenceRef.current,
          limit: 200,
        },
        signal ? { signal } : undefined,
      )
      if (outcome.status === 'cancelled' || signal?.aborted) return
      const { availability: loadedAvailability, views: loadedViews, events } = outcome.value
      return () => {
        if (signal?.aborted) return
        const latest = events.at(-1)
        if (latest) eventSequenceRef.current = Math.max(eventSequenceRef.current, latest.workflowSequence)
        setAvailability(loadedAvailability)
        setViews(() => {
          const loaded = new Map(loadedViews)
          const currentRuntime = runtimeStateRef.current
          return currentRuntime?.workflowId === workflowId && currentRuntime.status === 'ready'
            ? projectAudioGenerationViews(currentRuntime, loaded)
            : loaded
        })
      }
    },
    [queryClient, workflowId],
  )
  const load = useCallback(
    async (nodes: readonly WorkflowNode[]): Promise<void> => {
      const apply = await prepare(nodes)
      apply?.()
    },
    [prepare],
  )
  return { availability, load, prepare, modelOptions, views }
}

export const useAudioGenerationActions = ({
  api,
  views,
  workflowId,
  refresh,
  language,
  onError,
}: Readonly<{
  api: VideoToolApi
  views: ReturnType<typeof useAudioGenerationState>['views']
  workflowId: string
  refresh(): Promise<void>
  language: 'en' | 'zh'
  onError(message: string): void
}>) => {
  const perform = useCallback(
    async (action: () => Promise<unknown>): Promise<void> => {
      try {
        await action()
        await refresh()
      } catch (error) {
        onError(audioErrorMessage(error, language) ?? rendererErrorMessage(error, language, 'canvas.operation'))
      }
    },
    [language, onError, refresh],
  )
  const singleFlightRef = useRef<AudioActionSingleFlight>(createAudioActionSingleFlight())
  const cancelRun = useCallback(
    (runId: string) =>
      singleFlightRef.current.run(`cancel:${runId}`, () =>
        perform(() => api.cancelAudioGeneration({ runId, commandId: crypto.randomUUID() })),
      ),
    [api, perform],
  )
  const retryRun = useCallback(
    (runId: string) =>
      singleFlightRef.current.run(`retry:${runId}`, () =>
        perform(() => api.retryAudioGeneration({ sourceRunId: runId, commandId: crypto.randomUUID() })),
      ),
    [api, perform],
  )
  const recoverRun = useCallback(
    (runId: string) =>
      singleFlightRef.current.run(`recover:${runId}`, () =>
        perform(() => api.recoverAudioGenerationResult({ sourceRunId: runId, commandId: crypto.randomUUID() })),
      ),
    [api, perform],
  )
  const recoverNode = useCallback(
    async (nodeId: string) => {
      const run = recoverableAudioRun(views.get(nodeId)?.runs ?? [])
      if (run) await recoverRun(run.id)
    },
    [recoverRun, views],
  )
  const cancelNode = useCallback(
    async (nodeId: string) => {
      const run = views.get(nodeId)?.runs.find((candidate) => !terminal.has(candidate.status))
      if (run) await cancelRun(run.id)
    },
    [cancelRun, views],
  )
  const retryNode = useCallback(
    async (nodeId: string) => {
      const run = views.get(nodeId)?.runs.find((candidate) => retryable.has(candidate.status))
      if (run) await retryRun(run.id)
    },
    [retryRun, views],
  )
  const pin = useCallback(
    async (nodeId: string, runId: string, artifactId: string) => {
      const selection = views.get(nodeId)?.selection
      if (!selection) return
      await singleFlightRef.current.run(`pin:${nodeId}:${runId}:${artifactId}`, () =>
        perform(() =>
          api.pinAudioArtifact({
            commandId: crypto.randomUUID(),
            workflowId,
            nodeId,
            runId,
            artifactId,
            expectedSelectionRevision: selection.revision,
          }),
        ),
      )
    },
    [api, perform, views, workflowId],
  )
  const resume = useCallback(
    async (nodeId: string) => {
      const selection = views.get(nodeId)?.selection
      if (!selection) return
      await singleFlightRef.current.run(`resume:${nodeId}`, () =>
        perform(() =>
          api.resumeAudioAutoSelection({
            commandId: crypto.randomUUID(),
            workflowId,
            nodeId,
            expectedSelectionRevision: selection.revision,
          }),
        ),
      )
    },
    [api, perform, views, workflowId],
  )
  return { cancelNode, cancelRun, pin, resume, retryNode, retryRun, recoverNode, recoverRun }
}

export const useAudioResultNodeCreation = ({
  views,
  getWorkflow,
  positionFor,
  commit,
  onCreated,
  language,
  onError,
}: Readonly<{
  views: ReturnType<typeof useAudioGenerationState>['views']
  getWorkflow(): WorkflowDocument
  positionFor(nodeId: string): WorkflowPosition
  commit(workflow: WorkflowDocument): boolean
  onCreated(nodeId: string): void
  language: 'en' | 'zh'
  onError(message: string): void
}>): ((nodeId: string, runId: string, artifactId: string) => boolean) =>
  useCallback(
    (nodeId, runId, artifactId) => {
      const workflow = getWorkflow()
      if (!hasWorkflowCapacityFor(workflow, { type: 'add-node' })) return false
      const artifact = views
        .get(nodeId)
        ?.artifacts.find(
          (candidate) =>
            candidate.id === artifactId &&
            candidate.runId === runId &&
            candidate.nodeId === nodeId &&
            candidate.mediaKind === 'audio' &&
            candidate.availability === 'available' &&
            candidate.locator.kind === 'controlled_local',
        )
      if (!artifact) return false
      try {
        const next = createAudioResultNodeFromGenerationArtifact(workflow, artifact, positionFor(nodeId))
        if (!commit(next)) return false
        const resultNodeId = next.nodes.at(-1)?.id
        if (resultNodeId) onCreated(resultNodeId)
        return Boolean(resultNodeId)
      } catch (error) {
        onError(rendererErrorMessage(error, language, 'canvas.operation'))
        return false
      }
    },
    [commit, getWorkflow, language, onCreated, onError, positionFor, views],
  )
