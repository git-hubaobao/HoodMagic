import { useEffect, useRef, useState } from 'react'
import type { AnimationApi, AnimationDocument, AnimationRender, AnimationVersion } from '../../../../shared/animation/contracts'
import { parseManagedContentLocator } from '../../../../shared/workbench/managedContentLocator'

type Props = {
  api: AnimationApi
  document: AnimationDocument
  versions: readonly AnimationVersion[]
  renders: readonly AnimationRender[]
  language: 'zh' | 'en'
  restore: (sourceRevision: number) => Promise<void>
  busy: boolean
  setBusy: (busy: boolean) => void
}

export function AnimationHistory({api,document,versions,renders,language,restore,busy,setBusy}: Props) {
  const t = (zh: string,en: string) => language === 'zh' ? zh : en
  const [selected,setSelected] = useState<number>()
  const [saved,setSaved] = useState<string>()
  const [failure,setFailure] = useState<string>()
  const gate = useRef(false)
  const version = versions.find(item => item.revision === selected)
  const result = renders.find(item => item.animationId === document.id && item.sourceRevision === selected &&
    item.state === 'succeeded' && item.previewUrl && parseManagedContentLocator(item.previewUrl))
  const perform = async (source: AnimationVersion, copy: boolean) => {
    if (gate.current || source.animationId !== document.id) return
    gate.current = true
    setBusy(true)
    let created: AnimationDocument | undefined
    try {
      if (!copy) return await restore(source.revision)
      const title = source.content.title.slice(0, 164) + t(' 副本', ' copy')
      created = await api.create({operationId: crypto.randomUUID(), title, template: 'blank'})
      if (!created.id || created.id === document.id) throw new Error('Animation copy identity mismatch')
      const savedCopy = await api.save({operationId: crypto.randomUUID(), animationId: created.id,
        expectedRevision: created.revision, content: {...source.content, title}})
      if (savedCopy.id !== created.id) throw new Error('Animation copy receipt mismatch')
      setSaved(savedCopy.content.title)
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      setFailure((created ? t('已创建副本，内容尚未确认。请在目录核对。','Copy created. Check its contents in the catalog.') :
        t('操作尚未确认，请核对动画目录和版本。','Unconfirmed. Check the catalog and version history.')) + ' ' + detail)
    } finally {
      gate.current = false
      setBusy(false)
    }
  }
  return <>
    {versions.map(item => <div key={item.revision}>
      <button type="button" disabled={busy} aria-pressed={selected === item.revision}
        onClick={()=>setSelected(item.revision)}>
        {new Date(item.createdAt).toLocaleString(language)} · {item.revision === document.revision ? t('当前版本','Current') : t('查看','Preview')}
      </button>
    </div>)}
    {version && <section className="animation-history-preview">
      <h3>{version.content.title}</h3>
      <p>{version.content.width} × {version.content.height} · {(version.content.frameCount/version.content.fps).toFixed(2)} s · {version.content.fps} fps</p>
      {result?.previewUrl ? result.format === 'mp4'
        ? <video controls playsInline preload="metadata" key={result.id} src={result.previewUrl} aria-label={version.content.title}/>
        : <img src={result.previewUrl} alt={version.content.title}/>
        : <HistoryFrame key={document.id + '/' + version.revision + '/' + document.revision} api={api} current={document} version={version} t={t} />}
      <ul>{version.content.layers.map(layer => <li key={layer.id}>{layer.name}{layer.kind==='text' && ' · ' + layer.text}</li>)}</ul>
      <footer>
        <button type="button" disabled={busy || !!failure || !!saved} onClick={()=>void perform(version,true)}>{t('另存为副本','Save as copy')}</button>
        <button type="button" disabled={busy || !!failure || version.revision===document.revision} onClick={()=>void perform(version,false)}>{t('恢复为新版本','Restore as new revision')}</button>
      </footer>
    </section>}
    {saved && <p role="status">{t('已另存为 ','Saved as ')}{saved}</p>}
    {failure && <p role="alert">{failure}</p>}
  </>
}

function HistoryFrame({api,current,version,t}: {
  api: AnimationApi; current: AnimationDocument; version: AnimationVersion; t: (zh:string,en:string)=>string
}) {
  const [frame, seek] = useState(0)
  const [url, show] = useState<string>()
  const [error, fail] = useState(false)
  const [retry, reload] = useState(0)
  useEffect(() => {
    let live = true
    const timer = setTimeout(async () => {
      try {
        const result = await api.preview({animationId: current.id, expectedRevision: current.revision, sourceRevision: version.revision, frame})
        if (result.animationId !== current.id || result.revision !== version.revision || result.frame !== frame) throw new Error()
        if (live) show(result.dataUrl)
      } catch { if (live) fail(true) }
    }, 140)
    return () => { live = false; clearTimeout(timer) }
  }, [api,current.id,current.revision,version.revision,frame,retry])
  return <div className="animation-history-frame">
    {url ? <img src={url} alt={version.content.title + ' · ' + (frame+1)} /> :
      error ? <button type="button" onClick={()=>{fail(false); reload(retry+1)}}>{t('无法预览此帧，重试','Frame unavailable, retry')}</button> :
      <span role="status">{t('正在读取历史帧…','Loading frame…')}</span>}
    <label>{t('只读预览','Read-only preview')} · {frame+1} / {version.content.frameCount}
      <input type="range" min={0} max={version.content.frameCount-1} value={frame} onChange={e=>{ show(undefined); fail(false); seek(e.currentTarget.valueAsNumber) }}/>
    </label>
  </div>
}
