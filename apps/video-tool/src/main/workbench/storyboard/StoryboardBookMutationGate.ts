const pending = new Map<string, Promise<void>>()

/** Book publication and permanent removal share one order before taking Canvas graph locks. */
export async function withStoryboardBookMutation<T>(bookId: string, action: () => Promise<T>): Promise<T> {
  const before=pending.get(bookId)
  let release!:()=>void
  const current=new Promise<void>(resolve=>{release=resolve})
  pending.set(bookId,current)
  await before
  try { return await action() }
  finally { release();if(pending.get(bookId)===current)pending.delete(bookId) }
}
