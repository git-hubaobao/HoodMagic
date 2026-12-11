import { useEffect, useId, useRef, useState } from 'react'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'
import { directorCode, directorRequest } from './directorUi'

/** A mounted explicit action keeps its original request until Main acknowledges
 * it. Leaving cannot silently turn a transport timeout into a fresh mutation. */
export function useDirectorMutation<Request, Result>(execute: (request: Request) => Promise<Result>, rejectedCodes: readonly string[] = []) {
  const id = useId(), [busy, setBusy] = useState(false), [pending, setPending] = useState(false), [error, setError] = useState<string>()
  const lifecycle = useRef({ live: true }), request = useRef<{ value: Request } | undefined>(undefined)
  const active = useRef<Promise<Result> | undefined>(undefined)
  const latest = useRef({ execute, rejectedCodes }); latest.current = { execute, rejectedCodes }
  useEffect(() => {
    lifecycle.current.live = true
    const unregister = workspaceLeaveBarrier.register({ id: `director-action-${id}`, prepare: async () => {
      if (active.current) await active.current
      if (request.current) throw Object.assign(new Error('The captured action is not yet acknowledged.'), { code: 'director_acknowledgement_timeout' })
    } })
    return () => { lifecycle.current.live = false; unregister() }
  }, [id])
  const run = (capture: () => Request): Promise<Result> => {
    if (active.current) return active.current
    try { request.current ??= { value: capture() } } catch (failure) { setError(directorCode(failure)); return Promise.reject(failure) }
    const captured = request.current
    setBusy(true); setPending(true); setError(undefined)
    const task = directorRequest(Promise.resolve().then(() => latest.current.execute(captured.value))).then((result) => {
      if (request.current === captured) request.current = undefined
      if (lifecycle.current.live) setPending(false)
      return result
    }).catch((failure) => {
      const code = directorCode(failure)
      if (latest.current.rejectedCodes.includes(code) && request.current === captured) request.current = undefined
      if (lifecycle.current.live) { setError(code); setPending(!!request.current) }
      throw failure
    }).finally(() => { if (active.current === task) active.current = undefined; if (lifecycle.current.live) setBusy(false) })
    active.current = task; return task
  }
  return { run, busy, pending, error, clearError: () => setError(undefined), canClose: () => !active.current && !request.current }
}
