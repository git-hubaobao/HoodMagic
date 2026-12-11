import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import type { StoredTextContent, TextContentStore } from './TextMaterializer'

const validBlobId = (value: string): string => {
  if (!/^[a-f0-9]{64}$/u.test(value)) throw new Error('Text content hash is invalid.')
  return value
}

export class FileTextContentStore implements TextContentStore {
  readonly directory: string

  constructor(dataDirectory: string) {
    this.directory = resolve(dataDirectory, 'generation-v2', 'text-content')
  }

  async putText(input: Readonly<{ runId: string; sha256: string; text: string }>): Promise<StoredTextContent> {
    const blobId = validBlobId(input.sha256)
    const path = this.pathFor(blobId)
    await mkdir(this.directory, { recursive: true })
    if (existsSync(path)) {
      await this.assertContent(path, input.text, blobId)
      return this.result(blobId)
    }
    const temporaryPath = join(this.directory, `.${blobId}.${randomUUID()}.tmp`)
    await writeFile(temporaryPath, input.text, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
    try {
      await rename(temporaryPath, path)
    } catch (error) {
      if (!existsSync(path)) throw error
      await unlink(temporaryPath)
      await this.assertContent(path, input.text, blobId)
    }
    return this.result(blobId)
  }

  getText(blobId: string): Promise<string> {
    return readFile(this.pathFor(validBlobId(blobId)), 'utf8')
  }

  private pathFor(blobId: string): string {
    return join(this.directory, `${blobId}.txt`)
  }

  private result(blobId: string): StoredTextContent {
    return Object.freeze({ blobId, controlledUrl: `hoodmagic-text://content/${blobId}` })
  }

  private async assertContent(path: string, expected: string, blobId: string): Promise<void> {
    const actual = await readFile(path, 'utf8')
    const actualHash = createHash('sha256').update(actual, 'utf8').digest('hex')
    if (actualHash !== blobId || actual !== expected) throw new Error('Stored text content conflicts with its hash.')
  }
}
