import { useLayoutEffect, useRef, useState } from 'react'
import type { CanvasPlanScope } from '../../../../shared/creative/canvasPlan'
import type { CreativeApi } from '../../../../shared/creative/contracts'
import { creativeBridgeError, readCreativeBridgeError } from '../../../../shared/creative/errorBridge'
import type {
  StoryboardPlanChoices,
  StoryboardShotPlanReceipt,
  StoryboardShotPlanRequest,
} from '../../../../shared/creative/storyboardPlan'
import { SelectMenu, type SelectMenuOption } from '../../components/SelectMenu'
import './StoryboardPlanPicker.css'

type Props = CanvasPlanScope & { initialReferences?:readonly string[]; api: CreativeApi; language: 'zh' | 'en'; locked: boolean; flush(): Promise<void>; onGroup?(receipt?: StoryboardShotPlanReceipt): void; onDelegated?(turnId:string):void; onFrozen?(value:boolean):void }
type Write =
  | { action: 'create'; command: StoryboardShotPlanRequest }
  | { action: 'delegate'; language:'en'|'zh'; command: StoryboardShotPlanRequest }
  | { action: 'undo'; command: StoryboardShotPlanRequest; created: StoryboardShotPlanReceipt }
const slots = [1, 2, 3]
const emptyShots = () => slots.map(() => ({ rowId: '', referenceNodeIds: [] as string[] }))
const id = (value: unknown) => typeof value === 'string' && !!value && value.trim() === value
const ids = (values: readonly string[]) =>
  Array.isArray(values) && values.every(id) && new Set(values).size === values.length
const revision = (n: number) => Number.isSafeInteger(n) && n >= 0

function choices(value: unknown, boardId: string) {
  const data = value as StoryboardPlanChoices
  if (
    data?.boardId !== boardId ||
    !revision(data.workflowRevision) ||
    !Array.isArray(data.sources) ||
    !ids(data.sources.map((s) => s.sourceNodeId)) ||
    !data.sources.every((s) => id(s.bookId) && revision(s.revision) && ids(s.rowIds) && typeof s.title === 'string') ||
    !Array.isArray(data.models) ||
    !ids(data.models.map((m) => m.id)) ||
    !data.models.every((m) => typeof m.label === 'string') ||
    !Array.isArray(data.references) ||
    !ids(data.references.map((r) => r.nodeId)) ||
    !data.references.every((r) => ['image', 'video'].includes(r.kind) && typeof r.label === 'string')
  )
    throw new Error()
  return data
}

function matches(data: StoryboardPlanChoices, write: Write) {
  const { command: c, action } = write
  const source = data.sources.find((s) => s.sourceNodeId === c.sourceNodeId)
  if (
    data.workflowRevision !== c.expectedGraphRevision + (action === 'undo' ? 1 : 0) ||
    source?.bookId !== c.bookId || source.attachSource !== c.attachSource ||
    source.revision !== c.expectedBookRevision ||
    !c.shots.every((s) => source.rowIds.includes(s.rowId))
  )
    return false
  return (
    action === 'undo' ||
    (data.models.some((m) => m.id === c.modelConfigId) &&
      c.shots.every((s) => (s.referenceNodeIds ?? []).every((ref) => data.references.some((r) => r.nodeId === ref))))
  )
}

function receiptFor(value: unknown, write: Write) {
  const r = value as StoryboardShotPlanReceipt,
    c = write.command
  const edges = c.shots.reduce((n, s) => n + 1 + (s.referenceNodeIds?.length ?? 0), 0)
  if (
    r?.operationId !== c.operationId ||
    r.boardId !== c.boardId ||
    !id(r.workflowId) ||
    !ids(r.nodeIds) ||
    r.nodeIds.length !== 3 ||
    !ids(r.edgeIds) ||
    r.edgeIds.length !== edges ||
    typeof r.current !== 'boolean' ||
    typeof r.duplicate !== 'boolean' ||
    r.graphRevision !== c.expectedGraphRevision + (write.action === 'undo' ? 2 : 1)
  )
    throw new Error()
  if (
    write.action === 'undo' &&
    (r.workflowId !== write.created.workflowId ||
      !r.nodeIds.every((n) => write.created.nodeIds.includes(n)) ||
      !r.edgeIds.every((e) => write.created.edgeIds.includes(e)))
  )
    throw new Error()
  return r
}

export function StoryboardPlanPicker(props: Props) {
  const { projectId, sessionId, boardId, selectionRevision } = props
  return <Picker key={JSON.stringify([projectId, sessionId, boardId, selectionRevision])} {...props} />
}

function Picker({ api, projectId, sessionId, boardId, selectionRevision, language, locked, flush, onGroup, initialReferences, onDelegated, onFrozen }: Props) {
  const zh = language === 'zh'
  const scope = { type: 'storyboardPlan' as const, projectId, sessionId, boardId, selectionRevision }
  const [list, setList] = useState<StoryboardPlanChoices>()
  const [sourceId, setSource] = useState('')
  const [model, setModel] = useState('')
  const [shots, setShots] = useState(emptyShots)
  const [undo, setUndo] = useState<Extract<Write, { action: 'undo' }>>()
  const [pending, setPending] = useState<Write>()
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const active = useRef(false),
    epoch = useRef(0)
  // biome-ignore lint/correctness/useExhaustiveDependencies: A takeover or bridge change during flush/list revokes the dispatch.
  useLayoutEffect(() => {
    return () => {
      epoch.current++
    }
  }, [locked, api])
  useLayoutEffect(()=>{
    onFrozen?.(busy || !!pending)
    return ()=>onFrozen?.(false)
  },[onFrozen,busy,pending])
  const disabled = busy || locked
  const source = list?.sources.find((s) => s.sourceNodeId === sourceId)
  const ready = source && model && ids(shots.map((s) => s.rowId))
  const stale = zh
    ? '画板、分镜本或可用选项已变化，请重新读取。'
    : 'Board, storyboard or choices changed. Read the board again.'
  function reset(data?: StoryboardPlanChoices) {
    setList(data)
    setSource('')
    setModel('')
    setShots(emptyShots())
  }
  async function run(write?: Write) {
    if (locked || active.current) return
    active.current = true
    const ticket = epoch.current
    setBusy(true)
    setError('')
    setMessage('')
    let sent = false
    try {
      await flush()
      if (ticket !== epoch.current) return
      // Never rebase a user's picks onto a newer graph or book. Reconciliation
      // skips this check: the original write may already have advanced the graph.
      if (!pending) {
        const response = await api.creative({ ...scope, action: 'list' })
        if (ticket !== epoch.current) return
        if (response.error) throw creativeBridgeError(response.error)
        const latest = choices(response.result, boardId)
        if (!write) {
          reset(latest)
          if (undo && !matches(latest, undo)) {
            setUndo(undefined)
            setError(stale)
          }
          return
        }
        if (!matches(latest, write)) {
          reset()
          setUndo(undefined)
          setError(stale)
          return
        }
      }
      if (!write) return
      sent = true
      setPending(write)
      if (write.action === 'delegate') {
        const response = await api.creative({ ...scope, action:'delegate', command:write.command, language:write.language })
        if (response.error) throw creativeBridgeError(response.error)
        if (ticket !== epoch.current) return
        const result = response.result as {accepted?:boolean;turnId?:string}
        if (!result?.accepted || !id(result.turnId)) throw new Error()
        setPending(undefined)
        reset()
        setUndo(undefined)
        onGroup?.(undefined)
        onDelegated?.(result.turnId!)
        setMessage(zh ? '已提交给创作助手。请在下方查看画板工作；尚未提交生成。' : 'Sent to the assistant. Check the worker below. No generation submitted.')
        return
      }
      const response = await api.creative({ ...scope, action: write.action, command: write.command })
      if (response.error) throw creativeBridgeError(response.error)
      const receipt = receiptFor(response.result, write)
      if (ticket !== epoch.current) return
      setPending(undefined)
      reset()
      setUndo(undefined)
      onGroup?.(receipt.current && write.action === 'create' ? receipt : undefined)
      if (!receipt.current) {
        setError(stale)
        return
      }
      if (write.action === 'create') {
        setUndo({ action: 'undo', command: write.command, created: receipt })
        setMessage(
          zh
            ? `已新建 3 个视频节点（画板 v${receipt.graphRevision}），未提交生成。`
            : `Created 3 video nodes (board v${receipt.graphRevision}). No generation submitted.`,
        )
      } else setMessage(zh ? '已撤销本组三镜。' : 'Undid this group of three shots.')
    } catch (cause) {
      const detail = readCreativeBridgeError(cause)
      if (detail && detail.action !== 'review_operation') {
        if (sent) {
          setPending(undefined)
          setUndo(undefined)
        }
        reset()
        setError(zh ? detail.messageZh : detail.messageEn)
      } else if (sent || pending) {
        setError(zh ? '结果未确认。只可核对原操作。' : 'Result unknown. Reconcile the original operation only.')
      } else {
        reset()
        setError(
          zh
            ? '无法核对本板分镜，请检查保存状态后重读。'
            : 'Could not verify the board. Check saved changes and read again.',
        )
      }
    } finally {
      active.current = false
      setBusy(false)
    }
  }
  function create(action:'create'|'delegate') {
    if (!list || !source || !ready || (action==='create' && source.attachSource)) return
    const command = {
        operationId: crypto.randomUUID(),
        boardId,
        sourceNodeId: sourceId,
        bookId: source.bookId,
        ...(source.attachSource ? {attachSource:true as const} : {}),
        expectedGraphRevision: list.workflowRevision,
        expectedBookRevision: source.revision,
        modelConfigId: model,
        shots,
    }
    void run(action === 'delegate' ? {action, language, command} : {action, command})
  }
  const field = (label: string, value: string, options: SelectMenuOption[], change: (v: string) => void) => (
    <div className="storyboard-plan-field">
      <span>{label}</span>
      <SelectMenu
        menuSize="compact"
        value={value}
        ariaLabel={label}
        options={options}
        onChange={change}
        disabled={disabled || !options.some((o) => !o.disabled)}
        displayValue={value ? undefined : zh ? '请选择' : 'Choose'}
      />
    </div>
  )
  return (
    <details className="storyboard-plan-picker">
      <summary>{zh ? '分镜本选三镜' : 'Three shots from a storyboard'}</summary>
      <div className="storyboard-plan-body" aria-busy={busy}>
        <small>
          {zh
            ? '按镜头顺序选择不同的 3 行。只新建视频节点，不提交生成。'
            : 'Choose 3 different rows in shot order. This adds video nodes without starting generation.'}
        </small>
        {pending ? (
          <button type="button" className="ghost-button" disabled={disabled} onClick={() => void run(pending)}>
            {zh ? '核对同一操作' : 'Reconcile original operation'}
          </button>
        ) : (
          <>
            <button type="button" className="ghost-button" disabled={disabled} onClick={() => void run()}>
              {zh ? '读取本板分镜' : 'Read board storyboards'}
            </button>
            {undo && (
              <button type="button" className="ghost-button" disabled={disabled} onClick={() => void run(undo)}>
                {zh ? '撤销本组三镜' : 'Undo these three shots'}
              </button>
            )}
            {list && (
              <>
                {list.sources.length === 0 ? (
                  <small>{zh ? '请先将分镜本挂入本板。' : 'Attach a storyboard to this board first.'}</small>
                ) : (
                  field(
                    zh ? '分镜本' : 'Storyboard',
                    sourceId,
                    list.sources.map((s, i) => ({
                      value: s.sourceNodeId,
                      label: `${i + 1}. ${s.attachSource ? (zh?'挂入原作 · ':'Attach original · ') : ''}${s.title} · v${s.revision} · ${s.rowIds.length} ${zh ? '行' : 'rows'}`,
                    })),
                    (value) => {
                      if (value !== sourceId) {
                        setSource(value)
                        setShots(emptyShots())
                      }
                    },
                  )
                )}
                {source && source.rowIds.length < 3 && (
                  <small>
                    {zh
                      ? '本节点不足 3 行，请补充行或更换分镜本。'
                      : 'This source has fewer than 3 rows. Add rows or choose another storyboard.'}
                  </small>
                )}
                {!list.models.length ? (
                  <small>
                    {zh ? '请先配置支持参考生成的视频模型。' : 'Configure a reference-capable video model first.'}
                  </small>
                ) : (
                  field(
                    zh ? '视频模型' : 'Video model',
                    model,
                    list.models.map((m) => ({ value: m.id, label: m.label || m.id })),
                    setModel,
                  )
                )}
                {source &&
                  source.rowIds.length >= 3 &&
                  shots.map((shot, i) => {
                    const label = zh ? `镜头 ${i + 1}` : `Shot ${i + 1}`
                    const refs = shot.referenceNodeIds
                    const update = (next: typeof shot) => setShots((prev) => prev.map((s, j) => (j === i ? next : s)))
                    return (
                      <div className="storyboard-plan-shot" key={slots[i]}>
                        {field(
                          label,
                          shot.rowId,
                          source.rowIds.map((rowId, index) => {
                            const used = shots.some((s, j) => i !== j && s.rowId === rowId)
                            return {
                              value: rowId,
                              label: `${zh ? `第 ${index + 1} 行` : `Row ${index + 1}`} · ${rowId}`,
                              disabled: used,
                              disabledReason: used ? (zh ? '已用于其他镜头' : 'Used by another shot') : undefined,
                            }
                          }),
                          (rowId) => {
                            if (rowId !== shot.rowId) {
                              const seed=initialReferences?.[i]
                              update({ rowId, referenceNodeIds:seed && list.references.some(r=>r.nodeId===seed && r.kind==='image')?[seed]:[] })
                            }
                          },
                        )}
                        {shot.rowId && !!list.references.length && (
                          <ShotReferences
                            key={shot.rowId}
                            label={label}
                            zh={zh}
                            disabled={disabled}
                            items={list.references}
                            selected={refs}
                            onChange={(referenceNodeIds) => update({ ...shot, referenceNodeIds })}
                          />
                        )}
                      </div>
                    )
                  })}
                {source?.attachSource && <small>{zh?'委派将同时挂入所选原作，仅绑定这三行。撤销不会删除原作。':'Delegation will also attach the original for these three rows. Undo keeps the original.'}</small>}
                <button type="button" className="primary-button" disabled={disabled || !ready || source?.attachSource} onClick={()=>create('create')}>
                  {zh ? '新建三镜节点' : 'Create three shot nodes'}
                </button>
                <button type="button" disabled={disabled || !ready} onClick={()=>create('delegate')}>
                  {zh ? '交给创作助手规划并绑定（调用文本模型）' : 'Plan and bind via assistant (uses text model)'}
                </button>
              </>
            )}
          </>
        )}
        {busy && <output>{zh ? '正在核对画板…' : 'Checking board…'}</output>}
        {error && <small role="alert">{error}</small>}
        {message && <output>{message}</output>}
      </div>
    </details>
  )
}

function ShotReferences({
  label,
  zh,
  disabled,
  items,
  selected,
  onChange,
}: {
  label: string
  zh: boolean
  disabled: boolean
  items: StoryboardPlanChoices['references']
  selected: readonly string[]
  onChange(ids: string[]): void
}) {
  const image = zh ? '图片' : 'Image'
  const director = zh ? '已采用的导演台视频' : 'Adopted Director video'
  return (
    <details>
      <summary>{zh ? `参考素材（已选 ${selected.length}）` : `References (${selected.length} selected)`}</summary>
      <fieldset aria-label={label} disabled={disabled}>
        {items.map(({ nodeId, kind, label }) => {
          const checked = selected.includes(nodeId)
          return (
            <label key={nodeId}>
              <input
                type="checkbox"
                checked={checked}
                disabled={disabled || (!checked && selected.length >= 40)}
                onChange={() => onChange(checked ? selected.filter((v) => v !== nodeId) : [...selected, nodeId])}
              />
              <span>
                {kind === 'image' ? image : director} · {label || nodeId}
              </span>
            </label>
          )
        })}
      </fieldset>
    </details>
  )
}
