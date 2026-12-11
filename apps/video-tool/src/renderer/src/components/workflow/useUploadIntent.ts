import { type RefObject, useEffect, useRef } from 'react'

export type UploadIntent = Readonly<{ context: string; epoch: number; sequence: number }>

/** Context transitions invalidate even A -> B -> A; a new command cancels the old file-dialog intent. */
export function useUploadIntent(context: string) {
  const live = useRef({ context, epoch: 0, sequence: 0, active: true })
  if (live.current.context !== context) {
    live.current = { ...live.current, context, epoch: live.current.epoch + 1, sequence: live.current.sequence + 1 }
  }
  useEffect(() => {
    live.current.active = true
    return () => {
      live.current.active = false
      live.current.epoch += 1
    }
  }, [])
  return {
    capture: (): UploadIntent => ({ ...live.current, sequence: ++live.current.sequence }),
    invalidate: () => {
      live.current.sequence += 1
    },
    isCurrent: (intent: UploadIntent): boolean =>
      live.current.active &&
      intent.context === live.current.context &&
      intent.epoch === live.current.epoch &&
      intent.sequence === live.current.sequence,
  }
}

/** React's input typings do not expose the native file-dialog cancel event. */
export function useFileDialogCancel(inputRef: RefObject<HTMLInputElement | null>, onCancel: () => void) {
  const callback = useRef(onCancel)
  callback.current = onCancel
  useEffect(() => {
    const input = inputRef.current
    const cancel = () => callback.current()
    input?.addEventListener('cancel', cancel)
    return () => input?.removeEventListener('cancel', cancel)
  })
}
