import { creativeErrorMessage } from './creativeErrorMessage'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { CreativeRecord, CreativeRequest } from '../../../../shared/creative/contracts'
import type { VideoToolApi } from '../../../../shared/video'
import { SelectMenu } from '../../components/SelectMenu'
import { FormSelect } from '../../components/FormSelect'
import './creative-project-panel.css'

export type CreativeEditableObjectKind = 'animation' | 'storyboard_book' | 'director_scene'
type ObjectLinkApi = Pick<VideoToolApi, 'creative' | 'animation' | 'listStoryboardBooks' | 'listDirectorScenes'>
export type CreativeObjectChoice = Readonly<{ kind: CreativeEditableObjectKind; id: string; title: string; revision: number; linked: boolean; relation: 'owned' | 'reference'; access: 'write' | 'read' }>
type LinkRequest = Extract<CreativeRequest, { type: 'linkObject' }>

/** Catalogs use their native DTOs: cursor-paged animation, offset-paged books, and
 * cursor-paged Director scenes. The snapshot provides existing ownership. */
export async function loadCreativeObjectChoices(api: ObjectLinkApi, projectId: string): Promise<readonly CreativeObjectChoice[]> {
  const animations = async () => {
    const items = [], seen = new Set<string>(); let cursor: string | undefined
    for (;;) {
      const page = await api.animation.listCatalog({ trash: false, limit: 100, ...(cursor ? { cursor } : {}) })
      items.push(...page.items.filter(animation => !animation.deletedAt))
      if (!page.nextCursor) return items
      if (seen.has(page.nextCursor)) throw new Error('creative_animation_catalog_incomplete')
      seen.add(page.nextCursor); cursor = page.nextCursor
    }
  }
  const books = async () => {
    const items = []; let offset = 0
    for (;;) {
      const page = await api.listStoryboardBooks({ offset, limit: 100 })
      items.push(...page.items.filter(book => !book.deletedAt)); offset += page.items.length
      if (offset >= page.total) return items
      if (!page.items.length) throw new Error('creative_storyboard_catalog_incomplete')
    }
  }
  const scenes = async () => {
    const items = [], seen = new Set<string>(); let cursor: string | undefined
    for (;;) {
      const page = await api.listDirectorScenes({ limit: 100, ...(cursor ? { cursor } : {}) })
      items.push(...page.items.filter(scene => !scene.deletedAt))
      if (!page.nextCursor) return items
      if (seen.has(page.nextCursor)) throw new Error('creative_director_catalog_incomplete')
      seen.add(page.nextCursor); cursor = page.nextCursor
    }
  }
  const [animation, storyboard, director, response] = await Promise.all([animations(), books(), scenes(), api.creative({ type: 'snapshot' })])
  if (!response.snapshot) throw new Error('creative_link_snapshot_missing')
  const links = response.snapshot.links
  const choice = (kind: CreativeEditableObjectKind, id: string, title: string, revision: number): CreativeObjectChoice => {
    const existing = links.find(link => link.projectId === projectId && link.value.objectKind === kind && link.value.objectId === id)
    // The Main endpoint decides authority again at write time. These are only
    // current catalog facts; the accepted link is read back before confirming.
    const reference = existing ? existing.value.relation === 'reference' : links.some(link => link.projectId !== projectId && link.value.objectId === id)
    return { kind, id, title, revision, linked: !!existing, relation: reference ? 'reference' : 'owned', access: existing ? existing.value.access === 'write' ? 'write' : 'read' : reference ? 'read' : 'write' }
  }
  return [...animation.map(item => choice('animation', item.id, item.title, item.revision)), ...storyboard.map(item => choice('storyboard_book', item.bookId, item.title, item.revision)), ...director.map(item => choice('director_scene', item.id, item.title, item.revision))]
}

/** One human intention retains its operation ID across lost acknowledgements.
 * Once acknowledged, a failed snapshot refresh retries only the read. */
export class CreativeObjectLinker {
  private readonly requests = new Map<string, { input: LinkRequest; linkId?: string }>()
  private readonly active = new Map<string, Promise<CreativeRecord>>()
  constructor(private readonly api: Pick<ObjectLinkApi, 'creative'>, private readonly projectId: string, private readonly operationId: () => string = () => crypto.randomUUID()) {}
  link(kind: CreativeEditableObjectKind, objectId: string): Promise<CreativeRecord> {
    const key = `${kind}:${objectId}`, active = this.active.get(key)
    if (active) return active
    const work = this.perform(key, kind, objectId).finally(() => this.active.delete(key))
    this.active.set(key, work); return work
  }
  private async perform(key: string, kind: CreativeEditableObjectKind, objectId: string): Promise<CreativeRecord> {
    if (!['animation', 'storyboard_book', 'director_scene'].includes(kind) || !objectId) throw new Error('creative_link_selection_invalid')
    const pending: { input: LinkRequest; linkId?: string } = this.requests.get(key) ?? { input: { type: 'linkObject', operationId: this.operationId(), projectId: this.projectId, objectKind: kind, objectId } }
    this.requests.set(key, pending)
    if (!pending.linkId) {
      const response = await this.api.creative(pending.input), receipt = response.result as { linkId?: unknown } | undefined
      if (!receipt || typeof receipt.linkId !== 'string' || !receipt.linkId) throw new Error('creative_link_receipt_invalid')
      pending.linkId = receipt.linkId
    }
    const response = await this.api.creative({ type: 'snapshot', projectId: this.projectId })
    const link = response.snapshot?.links.find(link => link.id === pending.linkId)
    if (!link || link.projectId !== this.projectId || link.value.objectKind !== kind || link.value.objectId !== objectId || !['owned', 'reference'].includes(String(link.value.relation)) || !['write', 'read'].includes(String(link.value.access)) || link.value.relation === 'reference' && link.value.access !== 'read') throw new Error('creative_link_snapshot_mismatch')
    return link
  }
}

export function CreativeProjectObjectLinks({ api, projectId, language, onLinked }: Readonly<{ api: VideoToolApi; projectId: string; language: 'zh' | 'en'; onLinked: () => Promise<void> }>) {
  const c = (zh: string, en: string) => language === 'zh' ? zh : en
  const fieldId = useId()
  const [choices, setChoices] = useState<readonly CreativeObjectChoice[]>([]), [kind, setKind] = useState<CreativeEditableObjectKind>('animation'), [selected, setSelected] = useState('')
  const [loading, setLoading] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(''), [linked, setLinked] = useState<CreativeRecord>(), [refreshNeeded, setRefreshNeeded] = useState(false)
  const epoch = useRef(0), linker = useMemo(() => new CreativeObjectLinker(api, projectId), [api, projectId])
  const reload = useCallback(async () => {
    const scope = epoch.current; setLoading(true)
    try { const values = await loadCreativeObjectChoices(api, projectId); if (scope === epoch.current) setChoices(values) }
    catch (failure) { if (scope === epoch.current) setError(creativeErrorMessage(failure,language)); throw failure }
    finally { if (scope === epoch.current) setLoading(false) }
  }, [api, projectId])
  useEffect(() => {
    epoch.current++; setSelected(''); setChoices([]); setLinked(undefined); setError(''); setRefreshNeeded(false); setBusy(false)
    void reload().catch(() => {})
    return () => { epoch.current++ }
  }, [reload])
  const permission = (value: { relation?: unknown; access?: unknown }) => value.relation === 'reference' || value.access !== 'write' ? c('其他项目作品 · 只读引用', 'Other project work · read-only reference') : c('本项目作品 · 可编辑', 'Project work · editable')
  const selection = choices.find(item => item.kind === kind && item.id === selected)
  const submit = async () => {
    if (!selection || busy || loading || selection.linked || refreshNeeded) return
    const scope = epoch.current; setBusy(true); setError('')
    try {
      const receipt = await linker.link(kind, selected)
      if (scope !== epoch.current) return
      setLinked(receipt); setRefreshNeeded(true)
      await onLinked(); if (scope !== epoch.current) return
      await reload(); if (scope === epoch.current) setRefreshNeeded(false)
    } catch (failure) { if (scope === epoch.current) setError(creativeErrorMessage(failure,language)) }
    finally { if (scope === epoch.current) setBusy(false) }
  }
  return <section className="creative-project-object-links creative-project-panel-section" aria-label={c('关联已有作品', 'Link existing work')}>
    <h3 className="creative-project-panel-heading">{c('关联已有作品', 'Link existing work')}</h3>
    <div className="field creative-project-panel-field">
      <label htmlFor={`${fieldId}-kind`}>{c('作品类型', 'Work type')}</label>
      <FormSelect id={`${fieldId}-kind`} aria-label={c('作品类型', 'Work type')} value={kind} disabled={busy || refreshNeeded} onChange={event => { setKind(event.target.value as CreativeEditableObjectKind); setSelected(''); setLinked(undefined) }}>
        <option value="animation">{c('动画', 'Animation')}</option>
        <option value="storyboard_book">{c('分镜本', 'Storyboard')}</option>
        <option value="director_scene">{c('导演台场景', 'Director scene')}</option>
      </FormSelect>
    </div>
    <div className="field creative-project-panel-field">
      <label htmlFor={`${fieldId}-work`}>{c('选择已有作品', 'Choose existing work')}</label>
      <SelectMenu id={`${fieldId}-work`} menuSize="compact" ariaLabel={c('选择已有作品', 'Choose existing work')} ariaDescribedBy={selection ? `${fieldId}-access` : undefined} searchLabel={c('搜索作品', 'Search work')} value={selected} displayValue={selection ? `${selection.title} · r${selection.revision}` : loading ? c('正在读取作品…', 'Loading work…') : c('选择一个作品', 'Choose a work')} disabled={loading || busy || refreshNeeded} onChange={value => { setSelected(value); setLinked(undefined); setError('') }} options={choices.filter(item => item.kind === kind).map(item => ({ value: item.id, label: `${item.title} · r${item.revision}`, menuLabel: `${item.title} · r${item.revision} · ${permission(item)}${item.linked ? c(' · 已关联', ' · Linked') : ''}` }))} />
      {selection ? <small id={`${fieldId}-access`} className="creative-project-panel-meta" role={linked ? 'status' : undefined} data-link-id={linked?.id} data-relation={linked?.value.relation ?? selection.relation} data-access={linked?.value.access ?? selection.access}>{selection.linked || linked ? `${c('已关联', 'Linked')} · ` : ''}{permission(linked?.value ?? selection)}</small> : null}
    </div>
    <div className="creative-project-panel-actions">
      <button type="button" className="primary-button compact-primary" aria-busy={busy} disabled={busy || loading || !selection || selection.linked || refreshNeeded} onClick={() => { void submit() }}>{busy ? c('正在关联…', 'Linking…') : c('关联到项目', 'Link to project')}</button>
      <button type="button" className="ghost-button" disabled={loading || busy} onClick={() => { setError(''); void reload().catch(() => {}) }}>{c('重新读取作品', 'Refresh work')}</button>
    </div>
    {refreshNeeded ? <button type="button" className="secondary-button" disabled={busy} onClick={() => { const scope = epoch.current; setBusy(true); setError(''); void onLinked().then(reload).then(() => { if (scope === epoch.current) setRefreshNeeded(false) }).catch(failure => { if (scope === epoch.current) setError(creativeErrorMessage(failure,language)) }).finally(() => { if (scope === epoch.current) setBusy(false) }) }}>{c('已关联，重新读取项目', 'Linked; refresh project')}</button> : null}
    {error ? <p className="creative-project-panel-error" role="alert">{error}</p> : null}
  </section>
}
