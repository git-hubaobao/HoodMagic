import { useCallback, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react'

/**
 * Revision advances at the user action, not in an effect after rendering. Thus an
 * IPC acknowledgement in the same event-loop turn cannot erase a queued edit.
 * The synchronous value also makes multiple functional updates in one turn safe.
 */
export function useRevisionedDraftState<T>(
  initial: T | (() => T),
  revision: RefObject<number>,
): [T, Dispatch<SetStateAction<T>>] {
  const [value, commit] = useState(initial)
  const latest = useRef(value)
  const update = useCallback((action: SetStateAction<T>): void => {
    const next = typeof action === 'function' ? (action as (current: T) => T)(latest.current) : action
    if (Object.is(next, latest.current)) return
    latest.current = next
    revision.current += 1
    commit(next)
  }, [revision])
  return [value, update]
}
