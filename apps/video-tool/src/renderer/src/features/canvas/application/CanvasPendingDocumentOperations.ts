export type TrackCanvasDocumentOperation = <T>(operation: () => Promise<T>) => Promise<T>

/** Register before the operation starts so reload cannot pass its pending-write barrier.
 * The original promise remains visible to its caller; cleanup cannot swallow a rejection. */
export function trackCanvasDocumentOperation<T>(
  pending: Set<Promise<unknown>>,
  locked: boolean,
  operation: () => Promise<T>,
): Promise<T> {
  if (locked) return Promise.reject(new Error('Canvas is reloading; retry this operation after it completes.'))
  const promise = Promise.resolve().then(operation)
  pending.add(promise)
  const cleanup = () => {
    pending.delete(promise)
  }
  void promise.then(cleanup, cleanup)
  return promise
}
