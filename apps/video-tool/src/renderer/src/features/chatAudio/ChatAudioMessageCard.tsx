import { AssociatedAudioVideoPanel } from '../../components/generation/AssociatedAudioVideoPanel'
import type { GenerationArtifact } from '@hoodmagic/generation-core'
import { AudioLines, Download, FileAudio, RotateCcw, Square, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { VideoToolApi } from '../../../../shared/video'
import type { ChatAudioMessageView, ChatAudioModel } from '../../../../shared/workbench/chatAudio'
import { ActionMenu } from '../../components/ActionMenu'
import { FormSelect } from '../../components/FormSelect'
import { GenerationMessageHeader } from '../../components/generation/GenerationMessageHeader'
import { PopoverSurface } from '../../components/PopoverSurface'
import { CompactAudioPlayer } from '../../components/workflow/CompactAudioPlayer'
import { audioErrorMessage } from '../../i18n/audioErrors'
import { audioRecoveryLabel, isAudioResultRecoverable } from '../../i18n/audioRecovery'
import { audioOptionLabel } from '../../i18n/audioUi'
import { chatAudioMessageCopy } from '../../i18n/features/chatAudioMessage'
import type { ChatAudioActionKind, ChatAudioActionSeed } from './ChatAudioActionDialog'
import { chatAudioCopy, chatAudioError, chatAudioStatus } from './chatAudioUi'
import type { AddChatResultToCanvasHandler } from '../canvasTransfer/canvasTransferTypes'
import { canvasTransferCopy } from '../../i18n/features/canvasTransfer'

const terminal = new Set(['succeeded', 'failed', 'cancelled', 'interrupted', 'abandoned'])
const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

export function chatAudioPlayableUrl(artifact: GenerationArtifact): string | undefined {
  if (
    artifact.mediaKind !== 'audio' ||
    artifact.availability !== 'available' ||
    artifact.locator.kind !== 'controlled_local'
  )
    return undefined
  try {
    const url = new URL(artifact.locator.url)
    return url.protocol === 'hoodmagic-media:' &&
      url.hostname === 'artifact' &&
      decodeURIComponent(url.pathname.slice(1)) === artifact.id &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
      ? url.href
      : undefined
  } catch {
    return undefined
  }
}

export function ChatAudioMessageCard({
  api,
  item,
  models,
  language,
  onAction,
  onRefresh,
  onLoadOlder,
  loadingOlder,
  focusedRunId,
  highlight,
  onReedit,
  onAddChatResultToCanvas,
}: Readonly<{
  api: VideoToolApi
  item: ChatAudioMessageView
  models: readonly ChatAudioModel[]
  language: 'zh' | 'en'
  onAction(seed: ChatAudioActionSeed): void
  onRefresh(): Promise<void>
  onLoadOlder(): Promise<void>
  loadingOlder: boolean
  focusedRunId?: string | undefined
  onReedit?: (runId: string) => Promise<void>
  onAddChatResultToCanvas?: AddChatResultToCanvasHandler | undefined
  highlight: number
}>) {
  const c = chatAudioCopy(language),
    ui = chatAudioMessageCopy(language),
    { message, generation } = item
  const [browsedRunId, setBrowsedRunId] = useState<string>()
  const [error, setError] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [panel, setPanel] = useState<'versions' | 'lyrics'>()
  const menuAnchor = useRef<HTMLDivElement>(null),
    panelRef = useRef<HTMLDivElement>(null)
  const refreshPending = useRef(false)
  const previousSelectionPolicy = useRef(generation.selection?.policy)
  // biome-ignore lint/correctness/useExhaustiveDependencies: repeated deep links must restore the exact attempted version.
  useEffect(() => {
    if (focusedRunId) setBrowsedRunId(focusedRunId)
  }, [focusedRunId, highlight])
  useEffect(() => {
    if (panel) panelRef.current?.querySelector<HTMLElement>('button, input')?.focus()
  }, [panel])

  const runs = [...generation.runs].sort((a, b) => b.submissionSequence - a.submissionSequence)
  const run =
    runs.find(
      (candidate) => candidate.id === (browsedRunId ?? generation.activeArtifact?.runId ?? message.latestRunId),
    ) ?? (browsedRunId ? undefined : runs[0])
  const artifacts = run
    ? generation.artifacts
        .filter(
          (artifact) =>
            artifact.runId === run.id && artifact.mediaKind === 'audio' && run.artifactIds.includes(artifact.id),
        )
        .sort((a, b) => a.outputIndex - b.outputIndex || a.id.localeCompare(b.id))
    : []
  const selected = generation.selection
  useEffect(() => {
    // Clear an audition only after Main confirms "Use latest result".
    // Opening the confirmation (or a failed mutation) must preserve the old result.
    if (previousSelectionPolicy.current === 'pinned' && selected?.policy === 'auto_latest_success')
      setBrowsedRunId(undefined)
    previousSelectionPolicy.current = selected?.policy
  }, [selected?.policy])
  const historicalPrompt = typeof run?.inputSnapshot.prompt === 'string' ? run.inputSnapshot.prompt : message.prompt
  const title = (historicalPrompt.trim().split('\n')[0] || (c[message.mode])).slice(0, 200)
  const model = models.find((candidate) => candidate.id === run?.configurationSnapshot.modelConfigId)
  const snapshotLabel = run?.configurationSnapshot.modelLabel
  const upstream = run?.configurationSnapshot.upstreamModel
  const modelLabel =
    typeof snapshotLabel === 'string'
      ? snapshotLabel
      : (model?.name ?? (typeof upstream === 'string' ? upstream.slice(0, 240) : ''))
  const values = record(record(run?.inputSnapshot.parameterState).values)
  const voiceControl = model?.parameters.controls.find((control) =>
    ['voice', 'voiceId', 'voice_id', 'speaker', 'speakerId'].includes(control.key),
  )
  const voiceOption =
    voiceControl?.kind === 'select'
      ? voiceControl.options.find((option) => option.value === values[voiceControl.key])
      : undefined
  const voiceLabel = voiceControl && voiceOption ? audioOptionLabel(voiceControl.key, voiceOption, language) : ''
  const creation = record(run?.inputSnapshot.creation)
  const lyrics = typeof creation.lyrics === 'string' ? creation.lyrics : message.lyrics
  const recoverable = isAudioResultRecoverable(run)
  const active = Boolean(run && !terminal.has(run.status))
  const unknown = run?.status === 'submission_unknown' || run?.status === 'interrupted'
  const pinnedHere = selected?.policy === 'pinned' && selected.runId === run?.id

  const action = (kind: ChatAudioActionKind, artifact?: GenerationArtifact) =>
    onAction({
      id: crypto.randomUUID(),
      kind,
      message,
      ...(run ? { runId: run.id } : {}),
      ...(artifact ? { artifactId: artifact.id } : {}),
      selectionRevision: selected?.revision ?? 0,
      title,
    })
  const copy = (kind: 'prompt' | 'lyrics') => {
    if (kind === 'lyrics' && !run) {
      setError(ui.unavailable)
      return
    }
    setError('')
    const target = { workspaceItemId: message.workspaceItemId, messageId: message.id }
    void api.copyChatAudioMessageContent(
      kind === 'lyrics' ? { ...target, kind, runId: run!.id } : { ...target, kind },
    ).catch((failure) => setError(chatAudioError(failure, language)))
  }
  const openHistory = () =>
    window.dispatchEvent(
      new CustomEvent('hoodmagic:open-task-history', {
        detail: { workspaceItemId: message.workspaceItemId, ...(run ? { runId: run.id } : {}) },
      }),
    )
  const closePanel = () => {
    setPanel(undefined)
    menuAnchor.current?.querySelector<HTMLButtonElement>('button')?.focus()
  }
  const refresh = async () => {
    if (refreshPending.current || !run) return
    refreshPending.current = true
    setRefreshing(true)
    setError('')
    try {
      await api.refreshChatAudioRun({ workspaceItemId: message.workspaceItemId, messageId: message.id, runId: run.id })
      await onRefresh()
    } catch (failure) {
      setError(chatAudioError(failure, language))
    } finally {
      refreshPending.current = false
      setRefreshing(false)
    }
  }
  const outputActions = (artifact: GenerationArtifact) => {
    const isPinned = selected?.policy === 'pinned' && selected.artifactId === artifact.id
    return (
      <>
        <button
          className="ghost-button"
          type="button"
          title={c.export}
          aria-label={c.export}
          disabled={artifact.availability !== 'available'}
          onClick={() => action('export', artifact)}
        >
          <Download size={14} />
          <span>{ui.download}</span>
        </button>
        {!message.deletedAt ? (
          <ActionMenu
            iconOnly
            label={ui.moreAudio}
            items={[
              {
                id: 'library',
                label: c.saveLibrary,
                disabled: artifact.availability !== 'available',
                onSelect: () => action('library', artifact),
              },
              {
                id: 'canvas',
                label: canvasTransferCopy(language).title,
                disabled: artifact.availability !== 'available',
                onSelect: () => {
                  if (onAddChatResultToCanvas) onAddChatResultToCanvas({
                    source: {
                      kind: 'generation_artifact', workspaceItemId: message.workspaceItemId, messageId: message.id,
                      runId: artifact.runId, artifactId: artifact.id,
                    },
                    mediaKind: message.mode, title,
                  })
                  else action('canvas', artifact)
                },
              },
              {
                id: 'pin',
                label: isPinned ? ui.pinned : c.pin,
                disabled: isPinned || artifact.availability !== 'available' || !generation.runtimeV2Enabled,
                onSelect: () => action('pin', artifact),
              },
            ]}
          />
        ) : null}
      </>
    )
  }
  return (
    <article
      data-compact-message="audio"
      className={`generation-message-entry chat-audio-message${highlight ? ' chat-audio-message-focused' : ''}`}
      data-generation-source-id={message.id}
      data-audio-message-id={message.id}
      tabIndex={-1}
    >
      <GenerationMessageHeader
        prompt={message.prompt}
        language={language}
        metadata={[
          c[message.mode],
          modelLabel,
          voiceLabel,
          pinnedHere ? ui.pinned : '',
        ].filter(Boolean)}
      />
      <div className="chat-audio-results">
        {artifacts.length ? (
          artifacts.map((artifact) => {
            const src = chatAudioPlayableUrl(artifact)
            return (
              <section key={artifact.id} className="chat-audio-result" data-audio-artifact-id={artifact.id}>
                {src ? (
                  <CompactAudioPlayer
                    variant="chat"
                    key={`${artifact.runId}:${artifact.id}`}
                    src={src}
                    label={title}
                    title={c[message.mode]}
                    language={language}
                    actions={outputActions(artifact)}
                  />
                ) : (
                  <>
                    <div className="chat-audio-unavailable-heading">
                      <FileAudio size={20} />
                      <span>{c[message.mode]}</span>
                      <div className="chat-audio-unavailable-actions">{outputActions(artifact)}</div>
                    </div>
                    <p className="chat-audio-original-missing">{c.noOriginal}</p>
                  </>
                )}
                <AssociatedAudioVideoPanel artifact={artifact} api={api} language={language} />
              </section>
            )
          })
        ) : (
          <div className="chat-audio-pending-output">
            <AudioLines size={24} />
            <span>
              {browsedRunId && !run
                ? ui.unavailable
                : active && run
                  ? chatAudioStatus(run.status, language)
                  : c.noOriginal}
            </span>
          </div>
        )}
      </div>
      {active && run && artifacts.length ? (
        <output className={`chat-audio-run-status status-${run.status}`}>
          {chatAudioStatus(run.status, language)}
        </output>
      ) : null}
      {run && terminal.has(run.status) && run.status !== 'succeeded' && !run.error ? (
        <output className={`chat-audio-run-status status-${run.status}`}>
          {chatAudioStatus(run.status, language)}
        </output>
      ) : null}
      {run?.outputSummary?.failedOutputCount ? <output className="chat-audio-partial">{ui.partial}</output> : null}
      {error ? <p role="alert">{error}</p> : null}
      {run?.error ? (
        <output className="chat-audio-message-error">
          {audioErrorMessage(run.error, language, true) ?? chatAudioError(run.error.code, language)}
        </output>
      ) : null}
      {!message.deletedAt && run && (active || unknown || recoverable) ? (
        <div className="generation-message-state-actions">
          {active ? (
            <button className="ghost-button" type="button" onClick={() => action('cancel')}>
              <Square size={12} />
              {c.cancel}
            </button>
          ) : null}
          {unknown ? (
            <button className="ghost-button" type="button" disabled={refreshing} onClick={() => void refresh()}>
              {c.check}
            </button>
          ) : null}
          {recoverable ? (
            <button
              className="ghost-button"
              type="button"
              disabled={!generation.runtimeV2Enabled}
              onClick={() => action('recover')}
            >
              {audioRecoveryLabel(run, language)}
            </button>
          ) : null}
        </div>
      ) : null}
      <footer className="generation-message-entry__actions">
        {message.deletedAt ? (
          <span>{language === 'zh' ? '旧版已移除记录 · 只读' : 'Previously removed · read only'}</span>
        ) : (
          <>
            {run && onReedit ? (
              <button
                className="ghost-button"
                type="button"
                onClick={() => void onReedit(run.id).catch((failure) => setError(chatAudioError(failure, language)))}
              >
                {ui.reedit}
              </button>
            ) : null}
            {run && ['succeeded', 'failed', 'cancelled', 'abandoned'].includes(run.status) ? (
              <button
                className="ghost-button"
                type="button"
                disabled={!generation.runtimeV2Enabled}
                onClick={() => action('regenerate')}
              >
                <RotateCcw size={13} />
                {ui.regenerate}
              </button>
            ) : null}
          </>
        )}
        <div ref={menuAnchor}>
          <ActionMenu
            iconOnly
            label={ui.moreMessage}
            items={[
              { id: 'copy', label: ui.copyPrompt, onSelect: () => copy('prompt') },
              ...(lyrics
                ? [
                    { id: 'lyrics', label: ui.viewLyrics, onSelect: () => setPanel('lyrics') },
                    { id: 'copy-lyrics', label: ui.copyLyrics, onSelect: () => copy('lyrics') },
                  ]
                : []),
              ...(message.attemptCount > 1 || runs.length > 1 || item.nextAttemptCursor
                ? [{ id: 'versions', label: ui.switchVersion, onSelect: () => setPanel('versions') }]
                : []),
              ...(selected?.policy === 'pinned' && !message.deletedAt
                ? [
                    {
                      id: 'resume',
                      label: c.resume,
                      disabled: !generation.runtimeV2Enabled,
                      onSelect: () => action('resume'),
                    },
                  ]
                : []),
              { id: 'history', label: ui.history, disabled: !run, onSelect: openHistory },
              {
                id: 'refresh',
                label: c.refresh,
                disabled: refreshing || !run,
                onSelect: () => {
                  void refresh()
                },
              },
              ...(!message.deletedAt && run && ['failed', 'cancelled', 'abandoned'].includes(run.status)
                ? [
                    {
                      id: 'retry',
                      label: ui.retry,
                      disabled: !generation.runtimeV2Enabled,
                      onSelect: () => action('retry'),
                    },
                  ]
                : []),
            ]}
          />
        </div>
      </footer>
      {panel ? (
        <PopoverSurface
          anchor={menuAnchor}
          panelRef={panelRef}
          role="dialog"
          className="chat-audio-message-panel"
          label={panel === 'lyrics' ? c.lyrics : ui.switchVersion}
          onClose={closePanel}
          maxHeight={320}
        >
          <header>
            <strong>{panel === 'lyrics' ? c.lyrics : ui.switchVersion}</strong>
            <button className="icon-button" type="button" aria-label={ui.close} onClick={closePanel}>
              <X size={16} />
            </button>
          </header>
          {panel === 'lyrics' ? (
            <>
              <pre>{lyrics}</pre>
              <button className="ghost-button" type="button" onClick={() => copy('lyrics')}>
                {ui.copyLyrics}
              </button>
            </>
          ) : (
            <>
              <FormSelect
                aria-label={c.versions}
                value={run?.id ?? ''}
                onChange={(event) => setBrowsedRunId(event.target.value)}
              >
                {runs.map((version) => (
                  <option key={version.id} value={version.id}>
                    {new Date(version.acceptedAt).toLocaleString(language === 'zh' ? 'zh-CN' : 'en-US')} ·{' '}
                    {chatAudioStatus(version.status, language)}
                    {selected?.policy === 'pinned' && selected.runId === version.id ? ` · ${ui.pinned}` : ''}
                  </option>
                ))}
              </FormSelect>
              {item.nextAttemptCursor ? (
                <button
                  type="button"
                  className="ghost-button"
                  disabled={loadingOlder}
                  onClick={() => void onLoadOlder().catch((failure) => setError(chatAudioError(failure, language)))}
                >
                  {c.more}
                </button>
              ) : null}
              {selected?.hasNewerVersion ? <span>{ui.newer}</span> : null}
            </>
          )}
        </PopoverSurface>
      ) : null}
    </article>
  )
}
