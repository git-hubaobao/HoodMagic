import { open } from 'node:fs/promises'

export class BoundedRegularFileReadError extends Error {
  constructor(readonly code: 'file_changed' | 'file_too_large' | 'file_unreadable') {
    super(code)
    this.name = 'BoundedRegularFileReadError'
  }
}

/**
 * Reads a regular file through a fixed-size descriptor-backed buffer. A size
 * change while reading is rejected instead of allowing an unbounded read.
 */
export const readBoundedRegularFile = async (filePath: string, maxBytes: number): Promise<Buffer> => {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) {
    throw new BoundedRegularFileReadError('file_unreadable')
  }

  let handle: Awaited<ReturnType<typeof open>> | undefined
  try {
    handle = await open(filePath, 'r')
    const before = await handle.stat()
    if (!before.isFile()) throw new BoundedRegularFileReadError('file_unreadable')
    if (!Number.isSafeInteger(before.size) || before.size < 0 || before.size > maxBytes) {
      throw new BoundedRegularFileReadError('file_too_large')
    }

    const bytes = Buffer.allocUnsafe(before.size)
    let offset = 0
    while (offset < bytes.byteLength) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.byteLength - offset, offset)
      if (bytesRead === 0) throw new BoundedRegularFileReadError('file_changed')
      offset += bytesRead
    }

    const after = await handle.stat()
    if (after.size !== before.size) throw new BoundedRegularFileReadError('file_changed')
    return bytes
  } catch (error) {
    if (error instanceof BoundedRegularFileReadError) throw error
    throw new BoundedRegularFileReadError('file_unreadable')
  } finally {
    await handle?.close().catch(() => undefined)
  }
}
