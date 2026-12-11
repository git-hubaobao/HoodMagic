import { isVideoAnnotationDescription, type VideoAnnotationMaterialProjection } from '@hoodmagic/video-core'

type Entry = { value: string; saved: string; composing: boolean; finishComposition?: (() => void) | undefined }

/** One ordered writer per owner. Display labels never participate in entry identity or persistence. */
export function createVideoAnnotationDescriptionController(
  write: (entryId: string, description: string) => Promise<void>,
  changed: () => void,
) {
  const entries = new Map<string, Entry>()
  let pending: Promise<void> | undefined
  let error: unknown
  const dirty = () => [...entries.values()].some((entry) => entry.value !== entry.saved || entry.composing)
  const controller = {
    sync(materials: readonly VideoAnnotationMaterialProjection[]) {
      for (const material of materials) {
        const entry = entries.get(material.entryId)
        if (!entry)
          entries.set(material.entryId, { value: material.description, saved: material.description, composing: false })
        else if (!pending && !entry.composing && entry.value === entry.saved) {
          entry.value = material.description
          entry.saved = material.description
        }
      }
      for (const [id, entry] of entries)
        if (!materials.some((material) => material.entryId === id) && entry.value === entry.saved && !pending)
          entries.delete(id)
    },
    value(id: string) {
      return entries.get(id)?.value ?? ''
    },
    edit(id: string, value: string) {
      const entry = entries.get(id)
      if (!entry) return
      entry.value = value
      error = undefined
      changed()
    },
    compose(id: string, active: boolean) {
      const entry = entries.get(id)
      if (!entry) return
      entry.composing = active
      if (!active) {
        entry.finishComposition?.()
        entry.finishComposition = undefined
      }
      changed()
    },
    get pending() {
      return Boolean(pending) || dirty()
    },
    get error() {
      return error
    },
    flush(): Promise<void> {
      if (pending) return pending
      pending = Promise.resolve()
        .then(async () => {
          for (;;) {
            const composing = [...entries.values()].find((entry) => entry.composing)
            if (composing) {
              await new Promise<void>((resolve) => {
                composing.finishComposition = resolve
              })
              continue
            }
            const pair = [...entries].find(([, entry]) => entry.value !== entry.saved)
            if (!pair) break
            const [id, entry] = pair
            const value = entry.value
            if (!isVideoAnnotationDescription(value)) throw Error('invalid_description')
            await write(id, value)
            entry.saved = value
            changed()
          }
          error = undefined
        })
        .catch((failure: unknown) => {
          error = failure
          throw failure
        })
        .finally(() => {
          pending = undefined
          changed()
        })
      changed()
      return pending
    },
    forget(id: string) {
      entries.delete(id)
      changed()
    },
  }
  return controller
}
