import type { InterfaceLanguage } from '@hoodmagic/storage'
import { useId, useRef, useState, type RefObject } from 'react'
import type { CreativeProject, CreativeTask } from '../../../../shared/creative/contracts'
import { ModalSurface } from '../ModalSurface'
import { SelectMenu } from '../SelectMenu'
import type { WorkspaceProjectContext } from './WorkspaceSidebarContracts'

export type WorkspaceProjectMoveRequest = Readonly<{
  id: string
  title: string
  projectId: string | undefined
  revision: number
}>

const independent = 'independent'
const destinationKey = (projectId?: string) => projectId ? `project:${projectId}` : independent

export function WorkspaceProjectMoveDialog({ language, request, context, membership, projects, openerRef, onClose, onMoved }: Readonly<{
  language: InterfaceLanguage
  request: WorkspaceProjectMoveRequest
  context: WorkspaceProjectContext
  membership: CreativeTask | null | undefined
  projects: readonly CreativeProject[]
  openerRef: RefObject<HTMLElement | null>
  onClose(): void
  onMoved(projectId?: string): void
}>) {
  const zh = language === 'zh'
  const titleId = useId()
  const initial = destinationKey(request.projectId)
  const [value, setValue] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submitting = useRef(false)
  const destination = projects.find(project => destinationKey(project.id) === value)
  const current = context.snapshot?.projects.find(project => project.id === request.projectId)
  const changed = membership === null || (membership?.revision ?? 0) !== request.revision || membership?.projectId !== request.projectId
  const canSubmit = context.state === 'ready' && !changed && !busy && value !== initial && (value === independent || !!destination)
  const close = () => { if (!submitting.current) onClose() }
  const independentLabel = zh ? '独立任务（无项目）' : 'Independent task (no project)'

  return <ModalSurface open portal labelledBy={titleId} openerRef={openerRef} onClose={close}
    backdropClassName="dialog-backdrop text-input-dialog-backdrop" surfaceClassName="text-input-dialog workspace-project-move">
    <form aria-busy={busy} onSubmit={async event => {
      event.preventDefault()
      if (!canSubmit || submitting.current) return
      submitting.current = true
      setBusy(true)
      setError('')
      try {
        await context.onMove(request.id, request.revision, destination?.id)
        onMoved(destination?.id)
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : String(failure))
        setBusy(false)
      } finally { submitting.current = false }
    }}>
      <header><h2 id={titleId}>{zh ? '更改项目归属' : 'Change project membership'}</h2></header>
      <p className="workspace-project-move-summary">{request.title}</p>
      <div className="field">
        <span>{zh ? '移至项目' : 'Move to project'}</span>
        <SelectMenu ariaLabel={zh ? '目标项目' : 'Destination project'} disabled={busy || changed || context.state !== 'ready'}
          value={value} onChange={next => { setValue(next); setError('') }}
          options={[
            { value: independent, label: independentLabel },
            ...projects.map(project => ({ value: destinationKey(project.id), label: project.value.title })),
            ...(request.projectId && !projects.some(project => project.id === request.projectId) ? [{
              value: initial, label: current?.value.title ?? (zh ? '所属项目不可用' : 'Parent project unavailable'), disabled: true,
            }] : []),
          ]} />
      </div>
      {changed ? <p role="alert">{zh ? '任务归属已变化，请关闭后重新打开。' : 'Task membership changed. Close and reopen to continue.'}</p> : null}
      {context.state === 'error' ? <p role="alert">{zh ? '项目读取失败，请关闭后在侧栏重试。' : 'Could not read projects. Close and retry from the sidebar.'}</p> : null}
      {error ? <p className="text-input-dialog-error" role="alert">{error}</p> : null}
      <footer>
        <button className="secondary-button" type="button" disabled={busy} onClick={close}>{zh ? '取消' : 'Cancel'}</button>
        <button className="primary-button" type="submit" disabled={!canSubmit}>{zh ? '确认更改' : 'Confirm change'}</button>
      </footer>
    </form>
  </ModalSurface>
}
