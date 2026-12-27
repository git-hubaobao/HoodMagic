import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { CreateEditProjectRequest, EditProject, EditProjectIpcApi } from '../../../../shared/ipc/editProjects'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'
import { newestEditProject } from './editProjectOperation'
import { mergeDirectorySnapshot } from './videoEditingDirectoryModel'

type Read = { published: Map<string, EditProject> }
type Catalog = { api: EditProjectIpcApi; read?: Read | undefined; readStarted: boolean }
type ReadState = { loading: boolean; loaded: boolean; failed: boolean }
const initialRead: ReadState = { loading: true, loaded: false, failed: false }

function record(projects: ReadonlyMap<string, EditProject>, project: EditProject) {
  const latest = newestEditProject(projects.get(project.id), project)
  return latest === projects.get(project.id) ? projects : new Map(projects).set(project.id, latest)
}

export function useVideoEditingCatalog(api: EditProjectIpcApi, active: boolean) {
  const catalog = useRef<Catalog>(undefined)
  const [projects, setProjects] = useState<ReadonlyMap<string, EditProject>>(() => new Map())
  const [readState, setReadState] = useState(initialRead)
  const publish = useCallback((project: EditProject) => {
    const owner = catalog.current
    if (!owner || owner.api !== api) return
    const published = owner.read?.published
    if (published) published.set(project.id, newestEditProject(published.get(project.id), project))
    setProjects(previous => record(previous, project))
  }, [api])

  useLayoutEffect(() => {
    const owner = { api, readStarted: false }
    catalog.current = owner
    setProjects(new Map()); setReadState(initialRead)
    const unsubscribe = api.onEditProjectChanged(project => { if (catalog.current === owner) publish(project) })
    return () => { catalog.current = undefined; unsubscribe() }
  }, [api, publish])

  const refresh = useCallback(() => {
    const owner = catalog.current
    if (!owner || owner.api !== api) return
    owner.readStarted = true
    const read: Read = { published: new Map() }
    owner.read = read
    setReadState(previous => ({ ...previous, loading: true, failed: false }))
    const isCurrent = () => catalog.current === owner && owner.read === read
    void Promise.resolve().then(() => api.listEditProjects(true)).then(snapshot => {
      if (!isCurrent()) return
      owner.read = undefined
      setProjects(previous => mergeDirectorySnapshot(previous, snapshot, read.published))
      setReadState({ loading: false, loaded: true, failed: false })
    }, () => {
      if (!isCurrent()) return
      owner.read = undefined
      setReadState(previous => ({ ...previous, loading: false, failed: true }))
    })
  }, [api])

  useEffect(() => {
    if (active && !catalog.current?.readStarted) refresh()
  }, [active, refresh])
  return { projects, ...readState, refresh, publish }
}

type CreateOperation = { settled: Promise<void>; suppressOpen: boolean }
type CreateOwner = { api: EditProjectIpcApi; attempts: Map<string, CreateEditProjectRequest>; operation?: CreateOperation | undefined }

export function useVideoEditingCreate(api: EditProjectIpcApi, active: boolean, publish: (project: EditProject) => void, onCreated: (id: string, open: boolean) => void) {
  const id = useId()
  const ownerRef = useRef<CreateOwner>(undefined)
  const latest = useRef({ active, onCreated })
  const [creating, setCreating] = useState(false)
  const [failed, setFailed] = useState(false)
  const [retryName, setRetryName] = useState<string>()

  useLayoutEffect(() => {
    const owner: CreateOwner = { api, attempts: new Map() }
    ownerRef.current = owner
    setCreating(false); setFailed(false); setRetryName(undefined)
    const unregister = workspaceLeaveBarrier.register({ id: `edit-directory:${id}`, async prepare() {
      const operation = owner.operation
      if (!operation) return
      // Do not let a late reply open an editor over the navigation that awaited it.
      operation.suppressOpen = true
      await operation.settled
    } })
    return () => { ownerRef.current = undefined; unregister() }
  }, [api, id])

  useLayoutEffect(() => {
    latest.current = { active, onCreated }
    if (!active && ownerRef.current?.operation) ownerRef.current.operation.suppressOpen = true
  }, [active, onCreated])

  const submit = (rawName: string) => {
    const name = rawName.trim()
    const owner = ownerRef.current
    if (!owner || !latest.current.active || owner.operation || !name || name.length > 500 || /\p{Cc}/u.test(name)) return
    const request = owner.attempts.get(name) ?? { name, operationId: crypto.randomUUID() }
    owner.attempts.set(name, request)
    setFailed(false); setCreating(true); setRetryName(name)

    const settled = Promise.resolve().then(() => owner.api.createEditProject(request)).then(project => {
      if (ownerRef.current !== owner) return
      publish(project)
      owner.attempts.delete(name)
      setRetryName(undefined)
      latest.current.onCreated(project.id, latest.current.active && !operation.suppressOpen)
    }, () => {
      if (ownerRef.current === owner) setFailed(true)
    }).finally(() => {
      if (ownerRef.current === owner) {
        owner.operation = undefined
        setCreating(false)
      }
    })
    const operation = { settled, suppressOpen: false }
    owner.operation = operation
  }
  return { submit, creating, failed, retryName }
}
