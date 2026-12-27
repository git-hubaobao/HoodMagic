import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rename, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, it, vi } from 'vitest'
import { writeProjectContainer } from './ProjectContainerWriter'

vi.mock('node:fs/promises', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs/promises')>()
  return { ...fs, rename: vi.fn(fs.rename) }
})
// Run the Windows policy on every platform, including CI.
vi.mock('../../persistence/atomicJson', async importOriginal => {
  const { retryAtomicJsonRename } = await importOriginal<typeof import('../../persistence/atomicJson')>()
  return { retryAtomicJsonRename: (...[from, to, options]: Parameters<typeof retryAtomicJsonRename>) =>
    retryAtomicJsonRename(from, to, { ...options, isWindows: true, sleep: async () => {} }) }
})

it('retries Windows folder EPERM and EBUSY, but never replaces a competing destination or retries forever', async () => {
  const parent = resolve('../../tmp/agent-a'); await mkdir(parent, { recursive: true })
  const root = await mkdtemp(join(parent, 'retry-')), bytes = Buffer.from('{}')
  const request = { format: 'folder' as const, protectedDataDirectory: join(root, 'profile'), destination: join(root, 'Source project'),
    entries: [{ path: 'manifest.json', sizeBytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), source: { kind: 'bytes' as const, bytes } }] }
  const move = vi.mocked(rename)
  move.mockRejectedValueOnce({ code: 'EPERM' }).mockRejectedValueOnce({ code: 'EBUSY' })
  await writeProjectContainer(request)
  expect(move).toHaveBeenCalledTimes(3)
  expect(await readFile(join(request.destination, 'manifest.json'), 'utf8')).toBe('{}')
  const destination = join(root, 'competing')
  move.mockClear().mockImplementationOnce(async () => {
    await mkdir(destination); await writeFile(join(destination, 'user.txt'), 'preserve me')
    throw Object.assign(new Error('busy'), { code: 'EBUSY' })
  })
  await expect(writeProjectContainer({ ...request, destination })).rejects.toMatchObject({ code: 'export_target_changed' })
  expect(move).toHaveBeenCalledOnce()
  expect(await readFile(join(destination, 'user.txt'), 'utf8')).toBe('preserve me')
  move.mockClear().mockRejectedValue({ code: 'EPERM' })
  await expect(writeProjectContainer({ ...request, destination: join(root, 'locked') })).rejects.toMatchObject({ code: 'EPERM' })
  expect(move).toHaveBeenCalledTimes(8)
  expect((await readdir(root)).filter(path => path.endsWith('.part'))).toEqual([])
})
