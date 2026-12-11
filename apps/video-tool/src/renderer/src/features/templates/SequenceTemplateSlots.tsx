import { useEffect, useRef, useState } from 'react'
import type { TemplateRequiredSlot, CanvasSequenceSlotBinding } from '../../../../shared/workbench/templates'
import type { WorkbenchLibraryApi, LibraryPage } from '../../../../shared/workbench/libraryContracts'
import { FormSelect } from '../../components/FormSelect'

export type SequenceTemplateLibrary = Pick<WorkbenchLibraryApi, 'listWorkbenchLibrary' | 'prepareWorkbenchLibraryAsset'>

export function SequenceTemplateSlots({ library, language, slots, onReady }: Readonly<{
  library: SequenceTemplateLibrary
  language: 'zh' | 'en'
  slots: readonly TemplateRequiredSlot[]
  onReady(bindings: readonly CanvasSequenceSlotBinding[]): void
}>) {
  const [items, setItems] = useState<LibraryPage['items']>([])
  const [selected, setSelected] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [binding, setBinding] = useState(false)
  const [error, setError] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const generation = useRef(0)
  const zh = language === 'zh'
  const categories = ['video', 'image', 'audio'] as const
  const categoryKey = categories.filter(category => slots.some(slot => (slot.mediaKind ?? 'video') === category)).join(',')
  const supportsSlot = (item: LibraryPage['items'][number], slot: TemplateRequiredSlot) => item.entry.contentKind === (slot.mediaKind ?? 'video')

  useEffect(() => {
    const id = ++generation.current
    setLoading(true)
    setError(false)
    const load = async () => {
      const byPlacement = new Map<string, LibraryPage['items'][number]>()
      for (const category of categoryKey.split(',') as ('video' | 'image' | 'audio')[]) {
        const cursors = new Set<string>()
        let cursor: string | undefined
        do {
          const page = await library.listWorkbenchLibrary({ scope: { kind: 'local' }, category, recursive: true, limit: 100,
            ...(cursor ? { cursor } : {}) })
          if (generation.current !== id) return
          for (const item of page.items) if (item.placement.scope.kind === 'local' && !item.placement.deletedAt &&
            item.entry.contentKind === category && item.entry.availability === 'available') byPlacement.set(item.placement.id, item)
          cursor = page.nextCursor
          if (cursor && cursors.has(cursor)) throw new Error('Repeated media catalog cursor')
          if (cursor) cursors.add(cursor)
        } while (cursor)
      }
      setItems([...byPlacement.values()])
    }
    void load().catch(() => { if (generation.current === id) setError(true) }).finally(() => {
      if (generation.current === id) setLoading(false)
    })
    return () => { generation.current++ }
  }, [library, refresh, categoryKey])

  const ready = slots.every(slot => items.some(item => supportsSlot(item, slot) && selected[slot.id] === item.placement.id))
  const submit = async () => {
    if (!ready || binding) return
    const id = generation.current
    setBinding(true)
    setError(false)
    try {
      const prepared = new Map<string, string>()
      const bindings: CanvasSequenceSlotBinding[] = []
      for (const slot of slots) {
        if (generation.current !== id) return
        const item = items.find(item => supportsSlot(item, slot) && selected[slot.id] === item.placement.id)!
        let assetId = prepared.get(item.placement.id)
        if (!assetId) {
          const asset = await library.prepareWorkbenchLibraryAsset({ entryId: item.entry.id, placementId: item.placement.id,
            expectedEntryRevision: item.entry.revision, expectedPlacementRevision: item.placement.revision })
          assetId = asset.id
          prepared.set(item.placement.id, assetId)
        }
        bindings.push({ slotId: slot.id, assetId })
      }
      if (generation.current === id) onReady(bindings)
    } catch { if (generation.current === id) setError(true) }
    finally { if (generation.current === id) setBinding(false) }
  }

  return <div className="template-sequence-slots">
    {slots.map((slot, index) => {
      const kind = slot.mediaKind ?? 'video'
      const number = slots.slice(0, index + 1).filter(item => (item.mediaKind ?? 'video') === kind).length
      const label = zh ? `${kind === 'image' ? '图片' : kind === 'audio' ? '音频' : '视频'} ${number}` : slot.label
      return <div className="field" key={slot.id}>
        <span>{label}</span>
        <FormSelect aria-label={label} disabled={loading || binding} value={selected[slot.id] ?? ''}
          onChange={event => { const value = event.currentTarget.value; setSelected(previous => ({ ...previous, [slot.id]: value })) }}>
          <option value="">{zh ? '选择本地素材' : 'Select local media'}</option>
          {items.filter(item => supportsSlot(item, slot)).map(item => <option key={item.placement.id} value={item.placement.id}>{item.entry.title}</option>)}
        </FormSelect>
      </div>
    })}
    {loading && <p className="template-help" role="status">{zh ? '正在读取本地素材…' : 'Loading local media…'}</p>}
    {!loading && !error && !items.length && <p className="template-help">{zh ? '请先在素材库导入本地素材。' : 'Import local media in the library first.'}</p>}
    {error && <p className="template-error" role="alert">{zh ? '无法读取或准备本地素材。' : 'Could not read or prepare local media.'}
      <button className="secondary-button" type="button" onClick={() => setRefresh(value => value + 1)}>{zh ? '刷新' : 'Refresh'}</button>
    </p>}
    <button type="button" className="primary-button" disabled={!ready || loading || binding} onClick={() => void submit()}>
      <span className="action-label">{binding ? (zh ? '正在核对素材…' : 'Checking originals…') : (zh ? '绑定并新建画板' : 'Bind and create Canvas')}</span>
    </button>
  </div>
}
