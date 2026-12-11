import { useCallback, useEffect, useState } from 'react'
import type { EditProject, EditProjectIpcApi } from '../../../../shared/ipc/editProjects'
import { newestEditProject } from './editProjectOperation'

export function useEditProjectSnapshot(api: EditProjectIpcApi | undefined, id: string | undefined) {
  type Load = Readonly<{ id: string; api: EditProjectIpcApi; project?: EditProject; error?: string }>
  const [snapshot, setSnapshot] = useState<Load>()
  const [generation, setGeneration] = useState(0)
  const accept = useCallback((project: EditProject) => {
    if (!api || project.id !== id) return
    setSnapshot(previous => ({ id, api, project: newestEditProject(previous?.api === api ? previous.project : undefined, project) }))
  }, [api, id])
  useEffect(() => {
    if (!api || !id) return
    let active = true
    const unsubscribe = api.onEditProjectChanged(project => { if (active) accept(project) })
    void api.getEditProject(id).then(project => {
      if (project.id !== id) throw Error('edit_project_identity_mismatch')
      if (active) accept(project)
    }).catch(error => {
      if (active) setSnapshot(previous => (previous?.id === id && previous.api === api && previous.project) ? previous :
        { id, api, error: error instanceof Error ? error.message : String(error) })
    })
    return () => { active = false; unsubscribe() }
  }, [api, id, accept, generation])
  const current = snapshot && snapshot.api === api && snapshot.id === id ? snapshot : undefined
  return { project: current?.project, error: current?.error, accept, refresh: () => setGeneration(value => value + 1) }
}
