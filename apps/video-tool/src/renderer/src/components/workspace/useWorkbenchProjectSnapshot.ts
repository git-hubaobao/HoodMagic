import { useCallback, useEffect, useRef, useState } from 'react'
import type { CreativeApi } from '../../../../shared/creative/contracts'
import { createWorkbenchProjectSnapshotReader, type WorkbenchProjectSnapshotRead } from './workbenchProjectSnapshotReader'

/** Refresh on native navigation as well as polling, without publishing a late read over a newer one. */
export function useWorkbenchProjectSnapshot(api: CreativeApi | undefined, contextKey: string) {
  const request = useRef(createWorkbenchProjectSnapshotReader())
  const [read, setRead] = useState<WorkbenchProjectSnapshotRead>()
  const load = useCallback(async (poll = false) => {
    if (!api?.creative) return
    await request.current.read(contextKey, async () => {
      const response = await api.creative({ type: 'snapshot' })
      if (!response.snapshot) throw new Error('Project snapshot unavailable')
      return response.snapshot
    }, setRead, poll)
  }, [api, contextKey])
  const refresh = useCallback(() => load(), [load])
  useEffect(() => {
    void load()
    const timer = setInterval(() => void load(true), 2000)
    return () => { request.current.invalidate(); clearInterval(timer) }
  }, [load])
  return {
    snapshot: read?.snapshot,
    state: read?.contextKey !== contextKey ? 'loading' as const : read.failed ? 'error' as const : 'ready' as const,
    refresh,
  }
}
