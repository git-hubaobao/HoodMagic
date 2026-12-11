export const CANVAS_PERSISTENCE_LEAVE_TIMEOUT_MS = 5_000

export class CanvasPersistenceWaitExpiredError extends Error {
  constructor() {
    super('Canvas save is still pending. The original save command remains in flight.')
    this.name = 'CanvasPersistenceWaitExpiredError'
  }
}

/** Bound only the leave wait. The underlying save keeps its identity and may finish later. */
export async function waitForCanvasPersistence<T>(
  operation: (assertWaiting: () => void) => Promise<T>,
): Promise<T> {
  let expired = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const assertWaiting = () => {
    if (expired) throw new CanvasPersistenceWaitExpiredError()
  }
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      expired = true
      reject(new CanvasPersistenceWaitExpiredError())
    }, CANVAS_PERSISTENCE_LEAVE_TIMEOUT_MS)
  })
  try {
    return await Promise.race([operation(assertWaiting), deadline])
  } finally {
    clearTimeout(timer)
  }
}
