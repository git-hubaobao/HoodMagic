import { LoaderCircle } from 'lucide-react'
import { activeStoryboardGeneration, useStoryboardGenerationProjection } from '../../storyboard/StoryboardGenerationProjection'
import {
  storyboardRowIdFromHandle,
  storyboardShotHandle,
  type WorkflowEdge,
  type WorkflowStoryboardSourceNode,
} from '@hoodmagic/video-core'
import { Handle, type Node, type NodeProps, Position, useStoreApi } from '@xyflow/react'
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { isStoryboardRetiredVideoColumn } from '../../../../../shared/workbench/storyboardColumnCategories'
import type {
  StoryboardApi,
  StoryboardCell,
  StoryboardDocument,
  StoryboardMediaSource,
  StoryboardRow,
  StoryboardViewPreferences,
} from '../../../../../shared/workbench/storyboardContracts'
import { ActionMenu } from '../../../components/ActionMenu'
import { ModalSurface } from '../../../components/ModalSurface'
import { SelectMenu } from '../../../components/SelectMenu'
import { StoryboardViewPreferenceQueue } from '../../storyboard/StoryboardViewPreferenceQueue'
import { useStoryboardHorizontalWheel } from '../../storyboard/useStoryboardHorizontalWheel'
import { flushStoryboardBookHosts } from '../../storyboard/storyboardHostSessions'
import { useCanvasStoryboard, useStoryboardDocument } from './CanvasStoryboardContext'
import './storyboard-canvas.css'

export function storyboardRowsForNode(
  node: Pick<WorkflowStoryboardSourceNode, 'id' | 'data'>,
  document: StoryboardDocument | undefined,
  edges: readonly WorkflowEdge[],
): readonly (StoryboardRow & { missing: boolean })[] {
  const live = (document?.rows ?? [])
    .filter(
      (row) => !row.deletedAt && (node.data.rowScope.kind === 'all' || node.data.rowScope.rowIds.includes(row.rowId)),
    )
    .sort((a, b) => a.orderKey - b.orderKey)
  const selected = node.data.rowScope.kind === 'selected' ? node.data.rowScope.rowIds : []
  const connected = edges
    .filter((edge) => edge.sourceNodeId === node.id)
    .map((edge) => storyboardRowIdFromHandle(edge.sourceHandle))
    .filter((id): id is string => Boolean(id))
  const missing = [...new Set([...selected, ...connected])].filter((id) => !live.some((row) => row.rowId === id))
  return [
    ...live.map((row) => ({ ...row, missing: false })),
    ...missing.map((rowId) => ({
      rowId,
      bookId: node.data.bookId,
      orderKey: Number.MAX_SAFE_INTEGER,
      shotNumber: '',
      title: rowId,
      revision: 0,
      missing: true,
    })),
  ]
}
const initialPreferences: StoryboardViewPreferences = { columns: [], rowHeight: 'compact', search: '', sort: 'manual' }
const cellText = (cell?: StoryboardCell) => {
  const v = cell?.value
  return !v
    ? ''
    : v.kind === 'text' || v.kind === 'motion'
      ? v.text
      : v.kind === 'scalar'
        ? String(v.value ?? '')
        : v.kind === 'inherited' && v.value.mode === 'value'
          ? String(v.value.value ?? '')
          : ''
}
function ReadonlyMedia({
  api,
  cell,
  zh,
  onLayout,
}: {
  api: StoryboardApi
  cell: StoryboardCell
  zh: boolean
  onLayout(): void
}) {
  const [previews, setPreviews] = useState<
    readonly { slotId: string; versionId: string; source: StoryboardMediaSource }[]
  >([])
  const [error, setError] = useState(false)
  const [preview, setPreview] = useState<StoryboardMediaSource>()
  const title = useId()
  const anchor = useRef<HTMLDivElement>(null)
  // Only a media-content change needs a synchronous first-paint snapshot.
  // XYFlow's native resize publication also re-renders this child; re-measuring
  // that unchanged content here feeds the same native delivery back into its store.
  useLayoutEffect(() => {
    onLayout()
  }, [onLayout, previews, error])
  useEffect(() => {
    let alive = true,
      started = false
    setPreviews([])
    setError(false)
    const load = () => {
      if (started) return
      started = true
      void api
        .getStoryboardCellPreviews({
          bookId: cell.bookId,
          rowId: cell.rowId,
          columnId: cell.columnId,
          cellId: cell.cellId,
        })
        .then((value) => {
          if (alive) setPreviews(value)
        })
        .catch(() => {
          if (alive) setError(true)
        })
    }
    const observer =
      typeof IntersectionObserver === 'undefined'
        ? undefined
        : new IntersectionObserver(
            (entries) => {
              if (entries.some((entry) => entry.isIntersecting)) {
                load()
                observer?.disconnect()
              }
            },
            { rootMargin: '240px' },
          )
    if (observer && anchor.current) observer.observe(anchor.current)
    else load()
    return () => {
      alive = false
      observer?.disconnect()
    }
  }, [api, cell.bookId, cell.rowId, cell.columnId, cell.cellId, cell.valueRevision])
  return (
    <div ref={anchor} className="storyboard-readonly-media">
      {error ? (
        <span>{zh ? '预览暂不可读' : 'Preview unavailable'}</span>
      ) : (
        previews.map(({ slotId, source }) => (
          <div key={slotId} className="storyboard-readonly-media-item">
            {source.availability !== 'available' || !source.previewUrl ? (
              <span>
                {source.name} · {zh ? '原件缺失' : 'Original missing'}
              </span>
            ) : source.mediaKind === 'image' ? (
              <button
                type="button"
                onClick={() => setPreview(source)}
                aria-label={(zh ? '预览 ' : 'Preview ') + source.name}
              >
                <img src={source.previewUrl} alt={source.name} loading="lazy" />
              </button>
            ) : source.mediaKind === 'audio' ? (
              <audio controls preload="none" src={source.previewUrl} aria-label={source.name} />
            ) : (
              <video controls preload="metadata" src={source.previewUrl} aria-label={source.name} />
            )}
          </div>
        ))
      )}
      <ModalSurface
        open={Boolean(preview)}
        portal
        labelledBy={title}
        backdropClassName="storyboard-recipe-backdrop"
        surfaceClassName="storyboard-recipe-dialog storyboard-readonly-preview nodrag nopan"
        onClose={() => setPreview(undefined)}
      >
        <h2 id={title}>{preview?.name}</h2>
        {preview?.previewUrl ? <img src={preview.previewUrl} alt={preview.name} /> : null}
        <button type="button" onClick={() => setPreview(undefined)}>
          {zh ? '关闭' : 'Close'}
        </button>
      </ModalSurface>
    </div>
  )
}

/** Canvas owns only selection and sorting. The read-only projection creates no editor host. */
export const StoryboardSourceWorkflowNode = ({
  id,
  data,
  selected,
}: NodeProps<Node<WorkflowStoryboardSourceNode['data'], 'storyboard_source'>>) => {
  const context = useCanvasStoryboard(),
    { document, error } = useStoryboardDocument(data.bookId),
    zh = context?.language === 'zh'
  const generations = useStoryboardGenerationProjection(context?.api, data.bookId, context?.report)
  const hostId = 'canvas:' + (context?.workflow.id ?? '') + ':' + id
  const queue = useMemo(
    () =>
      context?.api
        ? new StoryboardViewPreferenceQueue(context.api, data.bookId, hostId, initialPreferences)
        : undefined,
    [context?.api, data.bookId, hostId],
  )
  const [preferences, setPreferences] = useState(initialPreferences),
    [sourcePreferences, setSourcePreferences] = useState(initialPreferences)
  useEffect(() => {
    if (!queue) return
    const stop = queue.subscribe(() => setPreferences(queue.state.preferences))
    void queue
      .load()
      .then(() => setPreferences(queue.state.preferences))
      .catch((cause) => context?.report(cause))
    return () => {
      stop()
      void queue.flush().catch((cause) => context?.report(cause))
    }
  }, [queue])
  useEffect(() => {
    if (!context?.api?.getStoryboardViewPreferences) return
    let alive = true
    const load = () =>
      void context.api
        .getStoryboardViewPreferences({ bookId: data.bookId, hostId: 'storyboard-main' })
        .then((value) => {
          if (alive) setSourcePreferences(value)
        })
        .catch((cause) => {
          if (alive) context.report(cause)
        })
    const changed = (event: Event) => {
      const detail = (event as CustomEvent<{ bookId: string; hostId: string; preferences: StoryboardViewPreferences }>)
        .detail
      if (detail?.bookId === data.bookId && detail.hostId === 'storyboard-main') {
        // This external event can arrive between layout and native resize
        // delivery. Commit its row projection now so XYFlow's synchronous
        // measurement publication cannot flush a queued size-changing update.
        flushSync(() => setSourcePreferences(detail.preferences))
      }
    }
    load()
    window.addEventListener('hoodmagic:storyboard-view-preferences-changed', changed)
    return () => {
      alive = false
      window.removeEventListener('hoodmagic:storyboard-view-preferences-changed', changed)
    }
  }, [context?.api, data.bookId])
  const unsorted = useMemo(
    () => storyboardRowsForNode({ id, data }, document, context?.workflow.edges ?? []),
    [id, data, document, context?.workflow.edges],
  )
  const rows = useMemo(
    () =>
      preferences.sort === 'manual'
        ? unsorted
        : [...unsorted].sort(
            (a, b) =>
              Number(a.missing) - Number(b.missing) ||
              a.shotNumber.localeCompare(b.shotNumber, undefined, { numeric: true }) *
                (preferences.sort === 'shot_descending' ? -1 : 1),
          ),
    [unsorted, preferences.sort],
  )
  const columns = useMemo(() => {
    const live = (document?.columns ?? []).filter(
      (column) => !column.deletedAt && !isStoryboardRetiredVideoColumn(column),
    )
    const visible = live.filter(
      (column) => !sourcePreferences.columns.find((value) => value.columnId === column.columnId)?.hidden,
    )
    const order = preferences.columns.length ? preferences.columns : sourcePreferences.columns
    return [...visible].sort((a, b) => {
      const ai = order.findIndex((value) => value.columnId === a.columnId),
        bi = order.findIndex((value) => value.columnId === b.columnId)
      return (ai < 0 ? 100000 : ai) - (bi < 0 ? 100000 : bi)
    })
  }, [document?.columns, preferences.columns, sourcePreferences.columns])
  const cells = useMemo(
    () => new Map(document?.cells.map((cell) => [cell.rowId + '\0' + cell.columnId, cell])),
    [document?.cells],
  )
  const [checked, setChecked] = useState<readonly string[]>([]),
    [connectOpen, setConnectOpen] = useState(false),
    [sorting, setSorting] = useState(false),
    [target, setTarget] = useState(''),
    [connectionRow, setConnectionRow] = useState('')
  const card = useRef<HTMLElement>(null),
    table = useRef<HTMLDivElement>(null),
    flowStore = useStoreApi(),
    publishedGeometry = useRef<{ nodeElement: HTMLDivElement; signature: string } | undefined>(undefined),
    dialogTitle = useId(),
    sortTitle = useId()
  useStoryboardHorizontalWheel(table, true)
  const key = rows.map((row) => row.rowId).join('\0')
  const measure = useCallback(() => {
    const root = card.current
    // Canvas remains mounted while its source book is open. Hidden ancestors
    // have no layout: their zero offsets are not new row/port coordinates.
    if (!root || !root.getClientRects().length) return
    const positions = new Map<string, number>()
    root.querySelectorAll<HTMLElement>('[data-storyboard-preview-row]').forEach((element) => {
      const rowId = element.dataset.storyboardPreviewRow
      if (rowId) positions.set(rowId, element.offsetTop + element.offsetHeight / 2)
    })
    // Rows can change height after a preview loads. Publish the actual port
    // DOM and XYFlow bounds together before paint; a React state update plus
    // useUpdateNodeInternals' deferred RAF exposes old bounds for one frame.
    root.querySelectorAll<HTMLElement>('.storyboard-source-ports > .react-flow__handle').forEach((handle) => {
      const top = positions.get(handle.dataset.rowId ?? '')
      if (top !== undefined) handle.style.top = `${top}px`
    })
    const nodeElement = root.closest<HTMLDivElement>('.react-flow__node')
    const state = flowStore.getState()
    if (nodeElement && state.domNode) {
      const signature = JSON.stringify([nodeElement.offsetWidth, nodeElement.offsetHeight, [...positions]])
      if (publishedGeometry.current?.nodeElement === nodeElement && publishedGeometry.current.signature === signature)
        return
      publishedGeometry.current = { nodeElement, signature }
      state.updateNodeInternals(new Map([[id, { id, nodeElement, force: true }]]), {
        triggerFitView: false,
      })
    }
  }, [id, flowStore])
  // biome-ignore lint/correctness/useExhaustiveDependencies: These commits replace measured row DOM while measure remains stable.
  useLayoutEffect(() => {
    const root = card.current
    if (!root) return
    measure()
    let active = true,
      dirty = false,
      subscriptionFrame: number | undefined,
      measurementFrame: number | undefined,
      observer: ResizeObserver | undefined,
      visibilityObserver: MutationObserver | undefined
    const current = () => active && card.current === root && root.isConnected
    // The native source editor can change row layout while Canvas is hidden.
    // Restore its actual bounds in the visibility mutation's microtask, before
    // the first returned frame or XYFlow's native resize delivery can read old
    // handle bounds. Invalidate the publication cache because XYFlow may have
    // independently refreshed its internals during the keepalive transition.
    visibilityObserver = new MutationObserver(() => {
      if (!current()) return
      publishedGeometry.current = undefined
      measure()
    })
    for (let ancestor = root.parentElement; ancestor; ancestor = ancestor.parentElement)
      visibilityObserver.observe(ancestor, { attributes: true, attributeFilter: ['hidden'] })
    const schedule = () => {
      if (!current()) return
      dirty = true
      if (measurementFrame !== undefined) return
      measurementFrame = window.requestAnimationFrame(() => {
        measurementFrame = undefined
        if (!current() || !dirty) return
        dirty = false
        measure()
      })
    }
    // Keep the synchronous layout snapshot above. A commit can follow a deeper
    // native resize delivery, so neither a shallower first subscription nor its
    // measurement/store publication may join that in-progress notification cycle.
    subscriptionFrame = window.requestAnimationFrame(() => {
      subscriptionFrame = undefined
      if (!current() || typeof ResizeObserver === 'undefined') return
      observer = new ResizeObserver(schedule)
      observer.observe(root)
      root.querySelectorAll<HTMLElement>('[data-storyboard-preview-row]').forEach((element) => {
        observer!.observe(element)
      })
    })
    return () => {
      active = false
      dirty = false
      observer?.disconnect()
      visibilityObserver?.disconnect()
      if (subscriptionFrame !== undefined) window.cancelAnimationFrame(subscriptionFrame)
      if (measurementFrame !== undefined) window.cancelAnimationFrame(measurementFrame)
    }
  }, [key, columns, document, measure])
  const availableRows = rows.filter((row) => !row.missing)
  const targets =
    context?.workflow.nodes.filter(
      (node) =>
        node.type === 'video_generation' &&
        !node.data.storyboardInput?.retainedSnapshotId &&
        !context.workflow.edges.some((edge) => edge.targetNodeId === node.id),
    ) ?? []
  const afterSaved = (action: () => void) =>
    void flushStoryboardBookHosts(data.bookId)
      .then(action)
      .catch((cause) => context?.report(cause))
  const updatePreferences = (update: (value: StoryboardViewPreferences) => StoryboardViewPreferences) => {
    if (!queue?.state.loaded) return
    queue.update(update)
    void queue.flush().catch((cause) => context?.report(cause))
  }
  const moveColumn = (columnId: string, offset: number) =>
    updatePreferences((value) => {
      const ordered = [...columns],
        index = ordered.findIndex((column) => column.columnId === columnId),
        next = index + offset
      if (index < 0 || next < 0 || next >= ordered.length) return value
      const [column] = ordered.splice(index, 1)
      ordered.splice(next, 0, column!)
      return { ...value, columns: ordered.map((column) => ({ columnId: column.columnId, width: 172, hidden: false })) }
    })
  return (
    <article
      ref={card}
      className="workflow-node storyboard-source-node"
      data-selected={selected ? 'true' : 'false'}
      data-storyboard-book-id={data.bookId}
      aria-label={zh ? '分镜节点' : 'Storyboard node'}
    >
      <header className="storyboard-source-header">
        <strong className="storyboard-source-title" title={document?.book.title}>
          {document?.book.title ?? data.name ?? (zh ? '分镜本' : 'Storyboard')}
        </strong>
        <span className="storyboard-source-count">{availableRows.length}</span>
        <button
          type="button"
          className="nodrag nopan"
          onClick={() => afterSaved(() => context?.openSource?.(data.bookId))}
        >
          {zh ? '打开' : 'Open'}
        </button>
        <ActionMenu
          className="nodrag nopan"
          label={zh ? '分镜本更多操作' : 'Storyboard actions'}
          iconOnly
          disabled={Boolean(context?.disabled)}
          items={[
            { id: 'sort', label: zh ? '排序' : 'Sort', onSelect: () => setSorting(true) },
            {
              id: 'select',
              label: zh ? '选择全部镜头' : 'Select all shots',
              onSelect: () => setChecked(availableRows.map((row) => row.rowId)),
            },
            {
              id: 'clear',
              label: zh ? '清除选择' : 'Clear selection',
              disabled: !checked.length,
              onSelect: () => setChecked([]),
            },
            {
              id: 'videos',
              label: (zh ? '从所选镜头创建视频' : 'Create videos from selection') + ' (' + checked.length + ')',
              disabled: !checked.length,
              onSelect: () => afterSaved(() => context?.batch(id, checked)),
            },
            {
              id: 'connect',
              label: zh ? '连接到已有视频' : 'Connect to existing video',
              disabled: !availableRows.length || !targets.length,
              onSelect: () => {
                setConnectionRow(
                  checked.find((rowId) => availableRows.some((row) => row.rowId === rowId)) ??
                    availableRows[0]?.rowId ??
                    '',
                )
                setTarget(targets[0]?.id ?? '')
                setConnectOpen(true)
              },
            },
          ]}
        />
      </header>
      {error ? (
        <output role="alert" className="storyboard-source-error">
          {error}
        </output>
      ) : null}
      <div ref={table} className="storyboard-source-table storyboard-readonly-scroll nodrag nopan nowheel">
        <div
          className="storyboard-readonly-grid"
          role="table"
          style={{
            gridTemplateColumns:
              '68px ' +
              columns
                .map((column) =>
                  column.kind === 'image' || column.kind === 'audio' || column.kind === 'video' ? '172px' : '156px',
                )
                .join(' '),
          }}
        >
          <div className="storyboard-readonly-heading storyboard-readonly-shot" role="columnheader">
            {zh ? '镜头' : 'Shot'}
          </div>
          {columns.map((column) => (
            <div role="columnheader" className="storyboard-readonly-heading" key={column.columnId}>
              {column.title}
            </div>
          ))}
          {rows.map((row, index) => (
            <div
              className="storyboard-readonly-row"
              role="row"
              key={row.rowId}
              data-row-id={row.rowId}
              data-storyboard-preview-row={row.rowId}
              data-missing={row.missing ? 'true' : undefined}
            >
              <div className="storyboard-readonly-cell storyboard-readonly-shot" role="cell">
                <label>
                  <input
                    type="checkbox"
                    aria-label={(zh ? '选择镜头 ' : 'Select shot ') + (row.shotNumber || index + 1)}
                    disabled={row.missing}
                    checked={checked.includes(row.rowId)}
                    onChange={(event) =>
                      setChecked((value) =>
                        event.target.checked ? [...value, row.rowId] : value.filter((id) => id !== row.rowId),
                      )
                    }
                  />
                  <span>{row.shotNumber || '—'}</span>
                </label>
                <button
                  type="button"
                  aria-label={(zh ? '在分镜本中编辑镜头 ' : 'Edit shot in storyboard ') + (row.shotNumber || index + 1)}
                  disabled={row.missing}
                  onClick={() => afterSaved(() => context?.openSource?.(data.bookId, row.rowId))}
                >
                  ↗
                </button>
              </div>
              {columns.map((column) => {
                const cell = cells.get(row.rowId + '\0' + column.columnId),
                  text = cellText(cell)
                return (
                  <div role="cell" className="storyboard-readonly-cell" key={column.columnId}>
                    {!row.missing && cell && ['text','motion','image','audio','video'].includes(column.kind) && activeStoryboardGeneration(generations,cell.cellId) ? <span className="storyboard-cell-generation" role="status" aria-label={zh ? '正在生成' : 'Generating'}><LoaderCircle size={14} className="spin"/></span> : null}
                    {row.missing ? (
                      <span>{zh ? '源镜头缺失' : 'Source shot missing'}</span>
                    ) : cell && (cell.value.kind === 'media' || cell.value.kind === 'motion') && context?.api ? (
                      <>
                        <span className="storyboard-readonly-text" title={text}>
                          {text}
                        </span>
                        <ReadonlyMedia api={context.api} cell={cell} zh={Boolean(zh)} onLayout={measure} />
                      </>
                    ) : (
                      <span className="storyboard-readonly-text" title={text}>
                        {text}
                      </span>
                    )}
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      </div>
      <div className="storyboard-source-ports">
        {rows.map((row, index) => (
          <Handle
            key={row.rowId}
            id={storyboardShotHandle(row.rowId)}
            data-row-id={row.rowId}
            data-missing={row.missing ? 'true' : undefined}
            type="source"
            position={Position.Right}
            style={{ top: 88 + index * 80, right: 0 }}
            isConnectable={!row.missing && !document?.book.deletedAt && !context?.disabled}
            aria-label={(zh ? '镜头输出 ' : 'Shot output ') + (row.shotNumber || index + 1)}
          />
        ))}
      </div>
      <ModalSurface
        open={sorting}
        portal
        labelledBy={sortTitle}
        backdropClassName="storyboard-recipe-backdrop"
        surfaceClassName="storyboard-recipe-dialog nodrag nopan"
        onClose={() => setSorting(false)}
      >
        <h2 id={sortTitle}>{zh ? '排序' : 'Sort'}</h2>
        <SelectMenu
          ariaLabel={zh ? '镜头排序' : 'Shot order'}
          value={preferences.sort}
          onChange={(sort) =>
            updatePreferences((value) => ({ ...value, sort: sort as StoryboardViewPreferences['sort'] }))
          }
          options={[
            { value: 'manual', label: zh ? '分镜本顺序' : 'Storyboard order' },
            { value: 'shot_ascending', label: zh ? '镜号升序' : 'Shot number ascending' },
            { value: 'shot_descending', label: zh ? '镜号降序' : 'Shot number descending' },
          ]}
        />
        <div className="storyboard-readonly-sort-list">
          {columns.map((column, index) => (
            <div key={column.columnId}>
              <span>{column.title}</span>
              <button
                type="button"
                aria-label={(zh ? '上移列 ' : 'Move column up ') + column.title}
                disabled={index === 0}
                onClick={() => moveColumn(column.columnId, -1)}
              >
                ↑
              </button>
              <button
                type="button"
                aria-label={(zh ? '下移列 ' : 'Move column down ') + column.title}
                disabled={index === columns.length - 1}
                onClick={() => moveColumn(column.columnId, 1)}
              >
                ↓
              </button>
            </div>
          ))}
        </div>
        <button type="button" onClick={() => setSorting(false)}>
          {zh ? '完成' : 'Done'}
        </button>
      </ModalSurface>
      <ModalSurface
        open={connectOpen}
        portal
        labelledBy={dialogTitle}
        backdropClassName="storyboard-recipe-backdrop"
        surfaceClassName="storyboard-recipe-dialog nodrag nopan"
        onClose={() => setConnectOpen(false)}
      >
        <h2 id={dialogTitle}>{zh ? '连接到已有视频' : 'Connect to existing video'}</h2>
        <SelectMenu
          ariaLabel={zh ? '镜头' : 'Shot'}
          value={connectionRow}
          onChange={setConnectionRow}
          options={availableRows.map((row, index) => ({
            value: row.rowId,
            label: (row.shotNumber || String(index + 1)) + ' ' + row.title,
          }))}
        />
        <SelectMenu
          ariaLabel={zh ? '已有目标视频' : 'Existing video target'}
          value={target}
          onChange={setTarget}
          options={targets.map((node, index) => ({
            value: node.id,
            label: ('label' in node.data ? node.data.label : undefined) || (zh ? '视频 ' : 'Video ') + (index + 1),
          }))}
        />
        <p>
          {zh
            ? '连接使用全能参考，模型在目标视频节点选择；连接后不会自动生成。'
            : 'Connections use omni reference. Choose the model in the target video node; connecting does not generate.'}
        </p>
        <div className="storyboard-dialog-actions">
          <button
            type="button"
            disabled={!target || !connectionRow || context?.disabled}
            onClick={() =>
              afterSaved(() => {
                context?.connect(id, connectionRow, target)
                setConnectOpen(false)
              })
            }
          >
            {zh ? '连接' : 'Connect'}
          </button>
          <button type="button" onClick={() => setConnectOpen(false)}>
            {zh ? '取消' : 'Cancel'}
          </button>
        </div>
      </ModalSurface>
    </article>
  )
}
