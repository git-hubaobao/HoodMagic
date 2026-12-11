import { useEffect, useRef, useState } from 'react'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'
import type { EditProject, EditProjectCommand, EditProjectCommandResult, EditProjectIpcApi } from '../../../../shared/ipc/editProjects'
import { applyEditProjectOperation, checkEditProjectOperation, EditProjectOutcomeUnknown, runEditProjectOperation } from './editProjectOperation'

type Edit = EditProjectCommand extends infer C ? C extends EditProjectCommand ? Omit<C, 'editProjectId' | 'operationId' | 'expectedRevision'> : never : never
const unknowns = new Map<string, string>()
const active = new Map<string, Promise<unknown>>()
const storageKey = (id: string) => `hoodmagic.edit-project.unknown:${id}`
export const readUnknownEditProjectOperation = (id: string) => {
  try { return unknowns.get(id) ?? localStorage.getItem(storageKey(id)) ?? undefined }
  catch { return unknowns.get(id) }
}
const remember = (id: string, operationId: string | undefined) => {
  if (operationId) unknowns.set(id, operationId)
  else unknowns.delete(id)
  try {
    if (operationId) localStorage.setItem(storageKey(id), operationId)
    else localStorage.removeItem(storageKey(id))
  } catch { /* The live session still retains the operation identity. */ }
}

export function useEditProjectMutations(api: EditProjectIpcApi, id: string, language: 'en' | 'zh', accept: (project: EditProject) => void) {
  const [pending, setPending] = useState(false)
  const [unknown, setUnknown] = useState(() => readUnknownEditProjectOperation(id))
  const busyOwner = useRef<Promise<unknown>>(undefined)
  useEffect(() => workspaceLeaveBarrier.register({ id: `edit-project:${id}:${crypto.randomUUID()}`, async prepare() {
    await busyOwner.current?.catch(() => undefined)
  } }), [id])
  const operate = async <T,>(action: () => Promise<T>): Promise<T> => {
    if (active.has(id)) throw Error(language === 'zh' ? '此剪辑正在保存。' : 'An edit is already being saved.')
    const promise = Promise.resolve().then(action)
    active.set(id, promise)
    busyOwner.current = promise
    setPending(true)
    try { return await promise }
    finally { active.delete(id); busyOwner.current = undefined; setPending(false) }
  }
  const persist = async (perform: (identity: { editProjectId: string; operationId: string }) => Promise<EditProject | undefined>) => {
    const earlier = readUnknownEditProjectOperation(id)
    if (earlier) { setUnknown(earlier); throw new EditProjectOutcomeUnknown({ editProjectId: id, operationId: earlier }, language) }
    const operationId = crypto.randomUUID()
    const identity = { editProjectId: id, operationId }
    await operate(async () => {
      // Persist the readback identity before invoking Main, including across window/process loss.
      remember(id, operationId)
      try {
        const project = await perform(identity)
        if (project) accept(project)
        remember(id, undefined); setUnknown(undefined)
      } catch (error) {
        if (error instanceof EditProjectOutcomeUnknown) setUnknown(operationId)
        else { remember(id, undefined); void api.getEditProject(id).then(accept).catch(() => undefined) }
        throw error
      }
    })
  }
  const apply = (expectedRevision: number, edit: Edit) => persist(identity => applyEditProjectOperation(api, { ...edit, ...identity, expectedRevision }, language))
  const asset = (expectedRevision: number, request: (input: { editProjectId: string; operationId: string; expectedRevision: number }) => Promise<EditProjectCommandResult | undefined>) =>
    persist(identity => runEditProjectOperation(api, identity, () => request({ ...identity, expectedRevision }), language))
  const check = () => operate(async () => {
    const operationId = readUnknownEditProjectOperation(id)
    if (!operationId) return true
    const project = await checkEditProjectOperation(api, { editProjectId: id, operationId })
    if (!project) return false
    accept(project); remember(id, undefined); setUnknown(undefined)
    return true
  })
  return { apply, asset, check, pending, unknown }
}
