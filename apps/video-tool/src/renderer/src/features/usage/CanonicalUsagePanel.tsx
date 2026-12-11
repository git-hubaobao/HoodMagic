import { generationOwnerKey } from '@hoodmagic/generation-core'
import {
  ArrowUpRight,
  AudioLines,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FileText,
  Film,
  Image,
  RefreshCw,
  Search,
} from 'lucide-react'
import { type FormEvent, type JSX, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { canonicalUsageErrorCode } from '../../../../shared/ipc/canonicalUsage'
import type {
  CanonicalTaskTarget,
  CanonicalTaskDetails as TaskDetails,
} from '../../../../shared/usage/canonicalTaskDetails'
import { parseCanonicalUsageQuery } from '../../../../shared/usage/canonicalUsage'
import type {
  CanonicalUsageApi,
  CanonicalUsagePage,
  CanonicalUsageQuery,
  CanonicalUsageRecord,
} from '../../../../shared/usage/canonicalUsageTypes'
import { DateField } from '../../components/DateField'
import { FormSelect } from '../../components/FormSelect'
import { taskHistoryCopy } from '../../i18n/features/taskHistory'
import { parseTaskHistoryFocusRequest } from '../../views/TaskHistoryReadModel'
import { CanonicalTaskDetails } from './CanonicalTaskDetails'
import { usageCalendarRange } from './usageDateRange'
import {
  usageLabels,
  usageOperationLabel,
  usageSourceLabel,
  usageStatusLabel,
} from './usagePresentation'
import { taskOutputSummary } from './taskOutputSummary'
import './canonicalUsage.css'

type WorkspaceLabel = Readonly<{ id: string; title: string; kind: 'chat' | 'canvas' }>
export type CanonicalUsagePanelProps = Readonly<{
  initialTarget?: (CanonicalTaskTarget & Readonly<{ requestId?: string | number }>) | undefined
  api: CanonicalUsageApi
  language: 'zh' | 'en'
  mode: 'tasks' | 'usage'
  enabled?: boolean
  workspaceItems?: readonly WorkspaceLabel[]
  onLocateSource?: (attemptId: string) => Promise<void>
}>
const initialFilters = () => ({
  search: '',
  mediaKind: '',
  status: '',
  sourceKind: '',
  modelConfigId: '',
  connectionId: '',
  workspaceItemId: '',
  from: '',
  through: '',
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
})
const mediaIcons = { text: FileText, image: Image, video: Film, audio: AudioLines }

export function CanonicalUsagePanel({
  api,
  language,
  mode: _legacyMode,
  enabled = true,
  workspaceItems = [],
  onLocateSource,
  initialTarget,
}: CanonicalUsagePanelProps): JSX.Element {
  const mode = 'tasks' as const
  const copy = usageLabels(language),
    identity = useId()
  const [filters, setFilters] = useState(initialFilters)
  const [query, setQuery] = useState<CanonicalUsageQuery>(() => ({
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    limit: 30,
  }))
  const [cursors, setCursors] = useState<readonly (string | undefined)[]>([undefined])
  const [pageIndex, setPageIndex] = useState(0)
  const [page, setPage] = useState<CanonicalUsagePage>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<
    'unavailable' | 'changed' | 'invalidDate' | 'sourceError' | 'deleted' | 'unresolved' | 'unsavedSettings' | ''
  >('')
  const [stale, setStale] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [expanded, setExpanded] = useState<string>()
  const [locating, setLocating] = useState<string>()
  const [target, setTarget] = useState(initialTarget)
  const [targetRecord, setTargetRecord] = useState<CanonicalUsageRecord>()
  const [taskDetails, setTaskDetails] = useState<TaskDetails>()
  const [detailError, setDetailError] = useState(false)
  const [targetNotice, setTargetNotice] = useState<'located' | 'notFound'>()
  const [focusAttempt, setFocusAttempt] = useState<{ id: string; sequence: number }>()
  const [detailRetry, setDetailRetry] = useState(0)
  const loadedDetailKey = useRef('')
  const targetEpoch = useRef(0),
    detailEpoch = useRef(0)
  const host = useRef<HTMLElement>(null)
  const detailsCopy = taskHistoryCopy(language)
  const pageScope = useRef('')
  const epoch = useRef(0)
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const number = useMemo(() => new Intl.NumberFormat(language), [language])
  const dateTime = useMemo(
    () => new Intl.DateTimeFormat(language, { timeZone: query.timezone, dateStyle: 'medium', timeStyle: 'short' }),
    [language, query.timezone],
  )
  const labels = useMemo(() => new Map(workspaceItems.map((item) => [item.id, item.title])), [workspaceItems])
  const cursor = cursors[pageIndex]
  const targetKey = JSON.stringify(initialTarget)
  // biome-ignore lint/correctness/useExhaustiveDependencies: stable identity key prevents route replays on unrelated parent renders.
  useEffect(() => {
    setTarget(initialTarget)
  }, [targetKey])
  useEffect(() => {
    if (mode !== 'tasks') return
    const receive = (event: Event) => {
      const request = parseTaskHistoryFocusRequest((event as CustomEvent<unknown>).detail)
      if (request) setTarget({ ...request, requestId: crypto.randomUUID() })
    }
    window.addEventListener('hoodmagic:open-task-history', receive)
    return () => window.removeEventListener('hoodmagic:open-task-history', receive)
  }, [mode])
  useEffect(() => {
    if (!enabled || mode !== 'tasks' || !target) return
    const defaults = initialFilters()
    setFilters({ ...defaults, workspaceItemId: target.workspaceItemId ?? '' })
    setQuery({ timezone: defaults.timezone, ...(target.bookId ? { bookId: target.bookId, sourceKind: 'storyboard' as const } : { workspaceItemId: target.workspaceItemId! }), limit: 30 })
    setCursors([undefined])
    setPageIndex(0)
  }, [enabled, mode, target])
  useEffect(() => {
    if (!enabled || mode !== 'tasks' || !target) return
    const request = ++targetEpoch.current
    setTargetRecord(undefined)
    setTargetNotice(undefined)
    setFocusAttempt(undefined)
    setTaskDetails(undefined)
    setDetailError(false)
    setExpanded(undefined)
    loadedDetailKey.current = ''
    if (!target.taskId && !target.runId && !target.attemptId) return
    const exact: CanonicalTaskTarget = {
      ...(target.bookId ? { bookId: target.bookId, cellId: target.cellId! } : { workspaceItemId: target.workspaceItemId! }),
      ...(target.taskId ? { taskId: target.taskId } : {}),
      ...(target.runId ? { runId: target.runId } : {}),
      ...(target.attemptId ? { attemptId: target.attemptId } : {}),
    }
    void api
      .readGenerationTaskDetails(exact)
      .then((result) => {
        if (!mounted.current || request !== targetEpoch.current) return
        if (
          (result.record.owner?.kind === 'storyboard'
            ? result.record.owner.bookId !== exact.bookId || result.record.owner.cellId !== exact.cellId
            : result.record.owner?.workspaceItemId !== exact.workspaceItemId) ||
          (exact.runId && result.record.runId !== exact.runId)
        )
          throw new Error('History source mismatch')
        loadedDetailKey.current = `${result.record.attemptId}:${result.record.observationSequence}:${refresh}:${detailRetry}`
        setTargetRecord({ ...result.record, outputs: result.outputs })
        setTaskDetails(result)
        setExpanded(result.record.attemptId)
        setFocusAttempt({ id: result.record.attemptId, sequence: request })
      })
      .catch(() => {
        if (mounted.current && request === targetEpoch.current) setTargetNotice('notFound')
      })
    return () => {
      if (request === targetEpoch.current) targetEpoch.current++
    }
  }, [api, detailRetry, enabled, mode, refresh, target])
  useLayoutEffect(() => {
    if (!focusAttempt) return
    let frame = 0,
      retries = 0
    const focus = () => {
      const article = [...(host.current?.querySelectorAll<HTMLElement>('[data-attempt-id]') ?? [])].find(
        (element) => element.dataset.attemptId === focusAttempt.id,
      )
      if (article && !article.closest('[inert]')) {
        article.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        article.focus({ preventScroll: true })
        if (document.activeElement === article) {
          setTargetNotice('located')
          return
        }
      }
      if (++retries < 180) frame = requestAnimationFrame(focus)
    }
    focus()
    return () => cancelAnimationFrame(frame)
  }, [focusAttempt])
  // biome-ignore lint/correctness/useExhaustiveDependencies: explicit refresh re-reads the same immutable query.
  useEffect(() => {
    if (!enabled) return
    const request = ++epoch.current
    setLoading(true)
    const scope = JSON.stringify([query, cursor])
    if (pageScope.current !== scope) setPage(undefined)
    pageScope.current = scope
    setError('')
    setStale(false)
    void api
      .queryGenerationHistory({ ...query, ...(cursor ? { cursor } : {}) })
      .then((result) => {
        if (request !== epoch.current || !mounted.current) return
        setPage(result)
      })
      .catch((failure: unknown) => {
        if (request !== epoch.current || !mounted.current) return
        setError(canonicalUsageErrorCode(failure) === 'usage_page_changed' ? 'changed' : 'unavailable')
      })
      .finally(() => {
        if (request === epoch.current && mounted.current) setLoading(false)
      })
    return () => {
      if (epoch.current === request) epoch.current += 1
    }
  }, [api, cursor, enabled, query, refresh])
  useEffect(() => {
    if (!enabled) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const remove = api.onCanonicalUsageChanged(() => {
      if (timer) return
      timer = setTimeout(() => {
        timer = undefined
        if (pageIndex > 0) setStale(true)
        else setRefresh((value) => value + 1)
      }, 150)
    })
    return () => {
      remove()
      if (timer) clearTimeout(timer)
    }
  }, [api, enabled, pageIndex])
  const expandedRecord =
    page?.items.find((item) => item.attemptId === expanded) ??
    (targetRecord?.attemptId === expanded ? targetRecord : undefined)
  const expandedRecordKey = expandedRecord
    ? `${expandedRecord.attemptId}:${expandedRecord.observationSequence}:${refresh}:${detailRetry}`
    : ''
  // biome-ignore lint/correctness/useExhaustiveDependencies: observe identity/revision, not unrelated page object changes.
  useEffect(() => {
    if (!enabled || mode !== 'tasks' || !expandedRecord) return
    const record = expandedRecord
    if (!record) return
    if (loadedDetailKey.current === expandedRecordKey) return
    const request = ++detailEpoch.current
    setTaskDetails(undefined)
    setDetailError(false)
    if (!record.owner) {
      setDetailError(true)
      return
    }
    void api
      .readGenerationTaskDetails({ ...(record.owner.kind === 'storyboard' ? { bookId: record.owner.bookId, cellId: record.owner.cellId } : { workspaceItemId: record.owner.workspaceItemId }), attemptId: record.attemptId })
      .then((result) => {
        if (!mounted.current || request !== detailEpoch.current) return
        if (
          result.record.attemptId !== record.attemptId ||
          !result.record.owner || !record.owner || generationOwnerKey(result.record.owner) !== generationOwnerKey(record.owner)
        )
          throw new Error('History source mismatch')
        loadedDetailKey.current = expandedRecordKey
        setTaskDetails(result)
      })
      .catch(() => {
        if (mounted.current && request === detailEpoch.current) setDetailError(true)
      })
    return () => {
      if (request === detailEpoch.current) detailEpoch.current++
    }
  }, [api, enabled, expandedRecordKey, mode])

  const reload = () => {
    setPageIndex(0)
    setCursors([undefined])
    setStale(false)
    setRefresh((value) => value + 1)
  }
  const apply = (event: FormEvent) => {
    event.preventDefault()
    try {
      const { from, through, ...raw } = filters
      const chosen = Object.fromEntries(
        Object.entries(raw)
          .filter(([, value]) => value !== '')
          .map(([key, value]) => [key, value.trim()]),
      )
      const next = parseCanonicalUsageQuery({
        ...chosen,
        ...usageCalendarRange(from, through, filters.timezone.trim()),
        limit: 30,
      })
      setTarget(undefined)
      setTargetRecord(undefined)
      setTargetNotice(undefined)
      setFocusAttempt(undefined)
      setExpanded(undefined)
      setTaskDetails(undefined)
      setQuery(next)
      setPageIndex(0)
      setCursors([undefined])
      setError('')
    } catch {
      setError('invalidDate')
    }
  }
  const reset = () => {
    const next = initialFilters()
    setTarget(undefined)
    setTargetRecord(undefined)
    setTargetNotice(undefined)
    setFocusAttempt(undefined)
    setExpanded(undefined)
    setTaskDetails(undefined)
    setFilters(next)
    setQuery({ timezone: next.timezone, limit: 30 })
    reload()
  }
  const update = (key: keyof typeof filters, value: string) => setFilters((current) => ({ ...current, [key]: value }))
  const locate = async (record: CanonicalUsageRecord) => {
    if (!onLocateSource || locating) return
    setLocating(record.attemptId)
    try {
      await onLocateSource(record.attemptId)
    } catch (failure) {
      if (mounted.current) {
        const code = canonicalUsageErrorCode(failure)
        setError(
          code === 'usage_source_deleted'
            ? 'deleted'
            : code === 'usage_source_unresolved'
              ? 'unresolved'
              : code === 'settings_unsaved'
                ? 'unsavedSettings'
                : 'sourceError',
        )
      }
    } finally {
      if (mounted.current) setLocating(undefined)
    }
  }
  const select = (key: keyof typeof filters, label: string, options: readonly [string, string][]) => (
    <label htmlFor={`${identity}-${key}`}>
      <span>{label}</span>
      <FormSelect
        id={`${identity}-${key}`}
        value={filters[key]}
        onChange={(event) => update(key, event.target.value)}
        aria-label={label}
      >
        <option value="">{copy.all}</option>
        {options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </FormSelect>
    </label>
  )
  const hasFilters = Object.keys(query).some(key => key !== 'timezone' && key !== 'limit')
  const summary = page?.summary
  const toggleDetails = (attemptId: string) => {
    setTarget(undefined)
    setTargetNotice(undefined)
    setFocusAttempt(undefined)
    setExpanded(expanded === attemptId ? undefined : attemptId)
  }
  const visibleRecords =
    targetRecord && !page?.items.some((record) => record.attemptId === targetRecord.attemptId)
      ? [targetRecord, ...(page?.items ?? [])]
      : (page?.items ?? [])

  return (
    <section
      ref={host}
      className={`canonical-usage-panel canonical-usage-panel--${mode}`}
      aria-labelledby={`${identity}-title`}
    >
      <header className="canonical-usage-heading">
        <div>
          <h2 id={`${identity}-title`}>{copy.tasksTitle}</h2>
          <p>{copy.tasksSubtitle}</p>
        </div>
        <button type="button" className="secondary-button" onClick={reload} disabled={loading}>
          <RefreshCw size={15} aria-hidden="true" />
          {copy.refresh}
        </button>
      </header>
      <form className="canonical-usage-filters" onSubmit={apply}>
        <label className="canonical-usage-search">
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            value={filters.search}
            maxLength={300}
            onChange={(event) => update('search', event.target.value)}
            aria-label={copy.search}
            placeholder={copy.search}
          />
        </label>
        <div className="canonical-usage-filter-grid">
          {select('mediaKind', copy.media, Object.entries(copy.kinds))}
          {select('status', copy.status, [
            ['succeeded', copy.succeeded],
            ['failed', copy.failed],
            ['running', copy.active],
            ['queued', language === 'zh' ? '排队中' : 'Queued'],
            ['accepted', copy.accepted],
            ['cancelled', copy.cancelled],
            ['interrupted', copy.interrupted],
            ['submission_unknown', language === 'zh' ? '提交结果待确认' : 'Submission unknown'],
          ])}
          {select('sourceKind', copy.source, [
            ['chat', 'Chat'],
            ['canvas', 'Canvas'],
          ])}
          {select(
            'workspaceItemId',
            copy.workspace,
            workspaceItems.map((item) => [item.id, item.title]),
          )}
          <label htmlFor={`${identity}-from`}>
            <span>{copy.from}</span>
            <DateField
              id={`${identity}-from`}
              value={filters.from}
              onChange={(value) => update('from', value)}
              ariaLabel={copy.from}
            />
          </label>
          <label htmlFor={`${identity}-through`}>
            <span>{copy.through}</span>
            <DateField
              id={`${identity}-through`}
              value={filters.through}
              onChange={(value) => update('through', value)}
              ariaLabel={copy.through}
            />
          </label>

        </div>
        <div className="canonical-usage-filter-footer">
          <details>
            <summary>{language === 'zh' ? '高级筛选' : 'Advanced filters'}</summary>
          <label>
            <span>{copy.timezone}</span>
            <input
              list={`${identity}-zones`}
              value={filters.timezone}
              maxLength={100}
              onChange={(event) => update('timezone', event.target.value)}
              aria-label={copy.timezone}
            />
            <datalist id={`${identity}-zones`}>
              {[
                ...new Set([
                  Intl.DateTimeFormat().resolvedOptions().timeZone,
                  'UTC',
                  'Asia/Shanghai',
                  'Asia/Tokyo',
                  'America/Los_Angeles',
                  'Europe/London',
                ]),
              ].map((zone) => (
                <option value={zone} key={zone} />
              ))}
            </datalist>
          </label>
            <label>
              <span>{copy.model}</span>
              <input
                value={filters.modelConfigId}
                maxLength={256}
                onChange={(event) => update('modelConfigId', event.target.value)}
              />
            </label>
            <label>
              <span>{copy.connection}</span>
              <input
                value={filters.connectionId}
                maxLength={256}
                onChange={(event) => update('connectionId', event.target.value)}
              />
            </label>
          </details>
          <div>
            <button className="secondary-button" type="button" onClick={reset}>
              {copy.reset}
            </button>
            <button className="primary-button" type="submit"><span className="action-label">
              {copy.filter}
            </span></button>
          </div>
        </div>
      </form>
      {error ? (
        <div className="canonical-usage-notice" role="alert">
          <span>{error === 'unavailable' && page ? copy.updateIncomplete : copy[error]}</span>
        </div>
      ) : null}
      {stale ? (
        <div className="canonical-usage-notice">
          <output>{copy.changed}</output>
        </div>
      ) : null}
      {page?.projection?.state === 'incomplete' ? (
        <div className="canonical-usage-notice" role="status">
          <span>{copy.updateIncomplete} {copy.incompleteHint(page.projection.skippedRecords)}</span>
          {page.projection.lastSuccessfulAt ? <time dateTime={page.projection.lastSuccessfulAt}>{copy.lastUpdated} {dateTime.format(new Date(page.projection.lastSuccessfulAt))}</time> : null}
          <details><summary>{copy.diagnostics}</summary>{page.projection.issues.map(issue => <code key={issue.diagnosticId}>{issue.stage} · {issue.code} · {issue.diagnosticId}</code>)}</details>
        </div>
      ) : null}
      {targetNotice === 'notFound' ? (
        <output className="canonical-task-location" aria-live="polite">
          {detailsCopy[targetNotice]}
        </output>
      ) : null}
      <div className="canonical-usage-results" aria-busy={loading}>
        {loading ? (
          <output className="canonical-usage-empty">{copy.loading}</output>
        ) : page && !visibleRecords.length ? (
          <p className="canonical-usage-empty">{page.projection?.state === 'incomplete' ? copy.incompleteEmpty : hasFilters ? copy.noMatch : copy.empty}</p>
        ) : null}
        {visibleRecords.map((record) => {
          const Icon = mediaIcons[record.mediaKind],
            open = expanded === record.attemptId
          const sourceName = usageSourceLabel(record, labels, language)
          return (
            <article
              key={record.attemptId}
              className="canonical-usage-record"
              data-attempt-id={record.attemptId}
              tabIndex={-1}
            >
              <div className="canonical-usage-record-row">
                <span className="canonical-usage-media-icon" title={copy.kinds[record.mediaKind]}>
                  <Icon size={20} aria-label={copy.kinds[record.mediaKind]} />
                </span>
                <div className="canonical-usage-record-name">
                  <strong title={record.modelLabelSnapshot}>{record.modelLabelSnapshot}</strong>
                  <span>
                    {usageOperationLabel(record, language)} · {record.providerLabelSnapshot} · {sourceName}
                  </span>
                  <time dateTime={record.acceptedAt}>{dateTime.format(new Date(record.acceptedAt))}</time>
                </div>
                <div className="canonical-task-output-summary">
                  {taskOutputSummary(record, language)}
                </div>
                <span className="canonical-usage-status" data-status={record.status}>
                  {usageStatusLabel(record, language)}
                </span>
                <button
                  className="icon-button"
                  type="button"
                  aria-expanded={open}
                  aria-controls={`${identity}-${record.attemptId}`}
                  aria-label={open ? copy.close : detailsCopy.details}
                  onClick={() => toggleDetails(record.attemptId)}
                >
                  <ChevronDown size={17} aria-hidden="true" />
                </button>
              </div>
              {open ? (
                <div className="canonical-usage-details" id={`${identity}-${record.attemptId}`}>
                  {
                    taskDetails?.record.attemptId === record.attemptId ? (
                      <CanonicalTaskDetails
                        details={taskDetails}
                        language={language}
                        onSelectAttempt={(next) => setTarget({ ...next, requestId: crypto.randomUUID() })}
                      />
                    ) : (
                      <div>
                        <output role={detailError ? 'alert' : 'status'}>
                          {detailError ? detailsCopy.detailError : detailsCopy.readingDetails}
                        </output>
                        {detailError ? (
                          <button
                            type="button"
                            className="ghost-button"
                            onClick={() => setDetailRetry((value) => value + 1)}
                          >
                            {detailsCopy.retryDetails}
                          </button>
                        ) : null}
                      </div>
                    )

                  }
                  <button
                    className="secondary-button"
                    type="button"
                    disabled={!onLocateSource || Boolean(locating) || record.sourceAvailability !== 'available'}
                    onClick={() => void locate(record)}
                  >
                    <ArrowUpRight size={15} aria-hidden="true" />
                    {record.sourceAvailability === 'deleted'
                      ? copy.deleted
                      : record.sourceAvailability === 'unresolved'
                        ? copy.unresolved
                        : copy.locate}
                  </button>
                </div>
              ) : null}
            </article>
          )
        })}
      </div>
      {page && (page.items.length > 0 || pageIndex > 0) ? <footer className="canonical-usage-pagination">
        <span>
          {summary ? `${number.format(summary.totalAttempts)} ${copy.count} · ${copy.page} ${pageIndex + 1}` : ''}
        </span>
        <div>
          <button
            type="button"
            className="secondary-button"
            disabled={pageIndex === 0 || loading || stale}
            onClick={() => setPageIndex((value) => value - 1)}
          >
            <ChevronLeft size={15} aria-hidden="true" />
            {copy.previous}
          </button>
          <button
            type="button"
            className="secondary-button"
            disabled={!page?.nextCursor || loading || stale}
            onClick={() => {
              if (!page?.nextCursor) return
              setCursors((values) => [...values.slice(0, pageIndex + 1), page.nextCursor])
              setPageIndex((value) => value + 1)
            }}
          >
            {copy.next}
            <ChevronRight size={15} aria-hidden="true" />
          </button>
        </div>
      </footer> : null}
    </section>
  )
}
