import { useState } from 'react'
import { ArrowDown, ArrowUp, Code2, Copy, Eye, EyeOff, Film, Image, Layers, Music, Plus, Search, Shapes, Trash2, Type } from 'lucide-react'
import type { AnimationContent, AnimationLayer } from '../../../../shared/animation/contracts'
import { REMOTION_TITLE } from '../../../../shared/animation/model'

export const assetTransfer = 'application/x-hoodmagic-animation-asset'
const icons = { text:Type, shape:Shapes, code:Code2, image:Image, video:Film }

type Props = {
  content: AnimationContent
  selected: string | undefined
  language: 'zh' | 'en'
  onSelect: (id: string | undefined) => void
  onEdit: (change: (value: AnimationContent) => AnimationContent) => void
  onAdd: (kind: AnimationLayer['kind']) => void
  onAsset: (id: string) => void
  onSample: () => void
  children: React.ReactNode
}
export function AnimationLayers({content,selected,language,onSelect,onEdit,onAdd,onAsset,onSample,children}: Props) {
  const t = (zh:string,en:string) => language==='zh'? zh : en
  const [filter,setFilter] = useState('')
  const {layers,assets} = content
  const active = layers.find(item=>item.id===selected)
  const full = layers.length>=128
  const index = active ? layers.indexOf(active) : -1
  const swap = (offset:number) => onEdit(value=>{
    const items=[...value.layers]
    items.splice(index+offset,0,...items.splice(index,1))
    return {...value,layers:items}
  })
  const copy = () => {
    if (!active || full) return
    const id=crypto.randomUUID()
    onEdit(value=>{
      const items=[...value.layers]
      items.splice(index+1,0,{...active,id,name:active.name.slice(0,174)+t(' 副本',' copy')})
      return {...value,layers:items}
    })
    setFilter(''); onSelect(id)
  }
  const name = (layer:AnimationLayer) => language==='zh' && ['Accent','Title','Code'].includes(layer.name)
    ? ({Title:'标题',Accent:'装饰',Code:'代码'} as Record<string,string>)[layer.name]! : layer.name
  const match=(text:string)=>text.toLowerCase().includes(filter.trim().toLowerCase())
  const action=(zh:string,en:string)=>({title:t(zh,en),'aria-label':t(zh,en)})
  const canSearch=layers.length+assets.length>4 || !!filter
  const filtered = [...layers].reverse().filter(l=>match(name(l)))
  const media = assets.filter(a=>match(a.name))
  return <>
    <div className="animation-section-heading"><Layers size={16}/><h2>{t('图层与素材','Layers and assets')}</h2></div>
    <div className="animation-create-tools">
      {(['text','shape','code'] as const).map(kind=>{
        const Icon=icons[kind]
        const label={text:t('文字','Text'),shape:t('形状','Shape'),code:t('代码','Code')}[kind]
        return <button key={kind} type="button" aria-label={label+' +'} disabled={full || (kind==='code' && content.source===REMOTION_TITLE)}
          onClick={()=>{setFilter('');onAdd(kind)}}><Icon size={17}/>{label}</button>
      })}
    </div>
    {canSearch && <label className="animation-filter"><Search size={14}/><input type="search" value={filter} onChange={e=>setFilter(e.target.value)}
      placeholder={t('搜索图层或素材','Search layers or assets')} aria-label={t('搜索图层或素材','Search layers or assets')}/></label>}
    {!!layers.length && <>
      <div className="animation-layer-actions">
        <span>{t('图层','Layers')} {layers.length}</span>
        <button type="button" {...action('向上移动图层','Move layer up')} disabled={!active || index===layers.length-1} onClick={()=>swap(1)}><ArrowUp size={14}/></button>
        <button type="button" {...action('向下移动图层','Move layer down')} disabled={index<1} onClick={()=>swap(-1)}><ArrowDown size={14}/></button>
        <button type="button" {...action('复制图层','Duplicate layer')} disabled={!active || full || active.kind==='code'} onClick={copy}><Copy size={14}/></button>
        <button type="button" {...action('删除图层','Delete layer')} disabled={!active} onClick={()=>{onEdit(value=>({...value,layers:value.layers.filter(item=>item.id!==selected)}));onSelect(undefined)}}><Trash2 size={14}/></button>
      </div>
      <div className="animation-layer-list">{filtered.map(item=>{
        const Icon=icons[item.kind], Visible=item.visible?Eye:EyeOff
        return <div className="animation-layer-row" key={item.id} data-selected={item.id===selected}>
          <button type="button" aria-pressed={item.id===selected} title={name(item)} onClick={()=>onSelect(item.id===selected?undefined:item.id)}><Icon size={15}/><span>{name(item)}</span></button>
          <button type="button" {...action(item.visible?'隐藏图层':'显示图层',item.visible?'Hide layer':'Show layer')} onClick={()=>onEdit(value=>({...value,layers:value.layers.map(l=>l.id===item.id?{...l,visible:!l.visible}:l)}))}><Visible size={15}/></button>
        </div>
      })}</div>
    </>}
    <div className="animation-import-tools">{children}</div>
    <div className="animation-assets">{media.map(asset=>{
      const audio=asset.mimeType.startsWith('audio/'), Icon=audio?Music:asset.mimeType.startsWith('video/')?Film:Image
      const disabled=audio?content.audio.length>=32:full
      return <button key={asset.id} type="button" draggable={!disabled} disabled={disabled} title={asset.name}
        aria-label={audio?t('添加音轨','Add soundtrack'):t('添加素材图层','Add asset layer')+': '+asset.name}
        onDragStart={e=>{e.dataTransfer.effectAllowed='copy';e.dataTransfer.setData(assetTransfer,asset.id)}}
        onClick={()=>onAsset(asset.id)}><Icon size={15}/><span>{asset.name}</span><Plus size={14}/></button>
    })}</div>
    {filter && !media.length && !filtered.length && <p className="animation-muted">{t('没有匹配项','No matches')}</p>}
    {!content.source.trim() && !layers.length && <button type="button" className="animation-example" onClick={onSample}><Code2 size={14}/>{t('Remotion 示例 · 小鸭子','Remotion sample · Duck')}</button>}
  </>
}
