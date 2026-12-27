import { Files, LayoutTemplate, Plus, X } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { ModalSurface } from '../../../components/ModalSurface'
import { WorkbenchTemplatesView } from '../../templates/WorkbenchTemplatesView'
import type { CanvasSurfaceProps } from '../canvasSurfaceTypes'
import './canvas-start-actions.css'

export function CanvasStartActions({ language, api, disabled, onAdd, onImport, onPublished, onOpenCanvas }: {
  language: 'zh' | 'en'
  api: CanvasSurfaceProps['api']
  disabled: boolean
  onAdd(trigger: HTMLButtonElement): void
  onImport(): void
  onPublished: CanvasSurfaceProps['onProjectPublished']
  onOpenCanvas: CanvasSurfaceProps['onOpenCanvas']
}) {
  const t = (zh: string, en: string) => language === 'zh' ? zh : en
  const [templates, setTemplates] = useState(false)
  const opener = useRef<HTMLButtonElement>(null)
  const title = useId()
  return <>
    <div className="canvas-start-actions nodrag nopan nowheel" role="group" aria-label={t('空白画板','Empty canvas')}>
      <button type="button" className="primary-button" disabled={disabled} onClick={event => onAdd(event.currentTarget)}>
        <Plus size={16}/>{t('添加节点','Add node')}
      </button>
      <button type="button" className="secondary-button" disabled={disabled} onClick={onImport}>
        <Files size={16}/>{t('从素材库导入','Import from library')}
      </button>
      {onOpenCanvas && <button ref={opener} type="button" className="secondary-button" disabled={disabled} onClick={()=>setTemplates(true)}>
        <LayoutTemplate size={16}/>{t('使用模板','Use template')}
      </button>}
    </div>
    {templates && onOpenCanvas && <ModalSurface open portal labelledBy={title} openerRef={opener}
      backdropClassName="modal-backdrop" surfaceClassName="canvas-start-templates" onClose={()=>setTemplates(false)}>
      <header><h2 id={title}>{t('使用模板','Use template')}</h2>
        <button className="ghost-button" type="button" aria-label={t('关闭','Close')} onClick={()=>setTemplates(false)}><X size={16}/></button>
      </header>
      <WorkbenchTemplatesView api={api} language={language} {...(onPublished ? { onPublished } : {})}
        onOpenCanvas={async id => { await onOpenCanvas(id); setTemplates(false) }}/>
    </ModalSurface>}
  </>
}
