import { expect, it } from 'vitest'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { exportDestination } from './exportDestination'

it('suggests an existing export directory only after an accepted native selection', async () => {
  const root = resolve('../../tmp')
  await mkdir(root, { recursive: true })
  const directory = await mkdtemp(join(root, 'export-directory-'))
  const folder = join(directory, 'renders')
  try {
    await mkdir(folder)
    const seen: unknown[] = []
    let remember = true
    const choose = exportDestination(directory, async () => remember, async options => {
      seen.push(options.defaultPath)
      return { canceled: seen.length !== 2, filePath: join(folder, 'first.mp4') }
    })
    const next = () => choose({ defaultPath:'clip.mp4' })
    await next()
    await next()
    await next()
    remember = false
    await next()
    remember = true
    await rm(folder, { recursive:true })
    await next()
    expect(seen).toEqual(['clip.mp4','clip.mp4',join(folder,'clip.mp4'),'clip.mp4','clip.mp4'])
  } finally { await rm(directory, { recursive:true, force:true }) }
})
