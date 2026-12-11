import { useId, type RefObject } from 'react'
import { X } from 'lucide-react'
import type { WorkbenchTemplateOperation } from '../../../../shared/workbench/templates'
import { ModalSurface } from '../../components/ModalSurface'
import { templateCopy } from './templateUi'

export function TemplateOperationsDialog({ operations, language, openerRef, onSelect, onClose }: Readonly<{
  operations: readonly WorkbenchTemplateOperation[]; language: 'zh' | 'en'; openerRef?: RefObject<HTMLElement | null>
  onSelect(operation: WorkbenchTemplateOperation): void; onClose(): void
}>) {
  const c = templateCopy(language), titleId = useId()
  return <ModalSurface open portal labelledBy={titleId} {...(openerRef ? { openerRef } : {})} onClose={onClose} backdropClassName="template-modal-backdrop" surfaceClassName="template-transfer-dialog">
    <header className="template-dialog-header"><h2 id={titleId}>{c.transfers}</h2><button className="icon-button" type="button" aria-label={c.close} onClick={onClose}><X size={18} /></button></header>
    <div className="template-transfer-body"><div className="template-operations">{operations.length ? operations.map((operation) => <article key={operation.operationId} className="template-operation" data-template-operation={operation.operationId}><div><strong>{operation.title}</strong><small>{operation.running ? c.preparing : operation.state === 'completed' ? c.completed : operation.state === 'cancelled' ? c.cancelled : c.interrupted} · {new Date(operation.updatedAt).toLocaleString(language === 'zh' ? 'zh-CN' : 'en-US')}</small></div><button className="secondary-button" type="button" onClick={() => onSelect(operation)}>{c.resume}</button></article>) : <p className="template-help">{c.noTransfers}</p>}</div></div>
  </ModalSurface>
}
