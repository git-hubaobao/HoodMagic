import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { BoundedRegularFileReadError, readBoundedRegularFile } from './readBoundedRegularFile'

describe('readBoundedRegularFile', () => {
  it('reads the exact regular-file bytes within the declared bound', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-bounded-read-'))
    const filePath = join(directory, 'image.png')
    await writeFile(filePath, Buffer.from([1, 2, 3, 4]))

    await expect(readBoundedRegularFile(filePath, 4)).resolves.toEqual(Buffer.from([1, 2, 3, 4]))
  })

  it('rejects a file before buffering it when its declared size exceeds the bound', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-bounded-read-'))
    const filePath = join(directory, 'image.png')
    await writeFile(filePath, Buffer.from([1, 2, 3, 4]))

    await expect(readBoundedRegularFile(filePath, 3)).rejects.toMatchObject(
      new BoundedRegularFileReadError('file_too_large'),
    )
  })
})
