import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { VideoToolApi } from '../../../../shared/video'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'
import { ChatAudioDraftController, chatAudioFailureCode } from './ChatAudioDraftController'
import { ChatAudioMessagesController } from './ChatAudioMessagesController'

type Configuration = Awaited<ReturnType<VideoToolApi['getChatAudioConfiguration']>>
const terminal = new Set(['succeeded', 'failed', 'cancelled', 'interrupted'])

/** The owner stays mounted with GenerateView even while its audio surface is hidden. */
export function useChatAudioController(api: VideoToolApi, workspaceItemId: string, active: boolean, catalogIdentity?: unknown) {
  const messages = useMemo(() => new ChatAudioMessagesController(api, workspaceItemId), [api, workspaceItemId])
  const drafts = useMemo(() => new ChatAudioDraftController(api, workspaceItemId), [api, messages, workspaceItemId])
  const draft = useSyncExternalStore(drafts.subscribe, drafts.getSnapshot, drafts.getSnapshot)
  const history = useSyncExternalStore(messages.subscribe, messages.getSnapshot, messages.getSnapshot)
  const [configuration, setConfiguration] = useState<Configuration>(), [configurationError, setConfigurationError] = useState<string>(), [configurationLoading, setConfigurationLoading] = useState(false)
  const [activated, setActivated] = useState(active)
  const configEpoch = useRef(0), mounted = useRef(true)
  const reloadConfiguration = useCallback(async () => {
    const epoch = ++configEpoch.current
    setConfigurationLoading(true); setConfigurationError(undefined)
    try {
      const config = await api.getChatAudioConfiguration()
      if (!config || typeof config.enabled !== 'boolean' || !Array.isArray(config.models)) throw new Error('Invalid audio configuration')
      if (mounted.current && configEpoch.current === epoch) setConfiguration(config)
    } catch (error) {
      if (mounted.current && configEpoch.current === epoch) setConfigurationError(chatAudioFailureCode(error, 'chat_audio_configuration_failed'))
      throw error
    } finally { if (mounted.current && configEpoch.current === epoch) setConfigurationLoading(false) }
  }, [api])
  useEffect(() => { if (active) setActivated(true) }, [active])
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; configEpoch.current += 1 }
  }, [])
  useEffect(() => {
    if (!activated) return
    void drafts.load().catch(() => {})
    const stop = workspaceLeaveBarrier.register({ id: `chat-audio-draft:${workspaceItemId}`, prepare: () => drafts.flush() })
    return stop
  }, [activated, drafts, messages, workspaceItemId])
  useEffect(() => {
    if (active) void reloadConfiguration().catch(() => {})
  }, [active, catalogIdentity, reloadConfiguration])
  useEffect(() => {
    if (!activated || !draft.dirty || draft.saving || draft.saveError || draft.phase !== 'ready') return
    const timer = setTimeout(() => { void drafts.save().catch(() => {}) }, 300)
    return () => clearTimeout(timer)
  }, [activated, draft.editRevision, draft.dirty, draft.saving, draft.saveError, draft.phase, drafts])
  useEffect(() => {
    let live = true, timer: ReturnType<typeof setTimeout> | undefined
    const changed = (owner: string) => {
      if (!live || owner !== workspaceItemId || timer) return
      timer = setTimeout(() => {
        timer = undefined
        if (!live) return
        if (drafts.getSnapshot().pending) void drafts.checkAcceptance().catch(() => {})
      }, 160)
    }
    const stop = api.onChatAudioChanged(changed)
    // This is a read-only safety refresh when a renderer misses an event. It cannot
    // retry a provider call, resume a canceled task, or mutate a user's selection.
    const interval = setInterval(() => {
      if (!live || typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      const state = messages.getSnapshot()
      if (state.items.some((item) => item.generation.runs.some((run) => !terminal.has(run.status)))) changed(workspaceItemId)
      if (drafts.getSnapshot().pending) void drafts.checkAcceptance().catch(() => {})
    }, 2000)
    return () => { live = false; stop(); if (timer) clearTimeout(timer); clearInterval(interval) }
  }, [api, drafts, messages, workspaceItemId])
  return { drafts, messages, draft, history, configuration, configurationError, configurationLoading, reloadConfiguration, active, activated }
}
export type ChatAudioController = ReturnType<typeof useChatAudioController>
