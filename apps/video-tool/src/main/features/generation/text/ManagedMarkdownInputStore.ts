import { createHash, randomUUID } from 'node:crypto'
import { lstat } from 'node:fs/promises'
import { link, mkdir, open, readFile, unlink } from 'node:fs/promises'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { textGenerationInputLimits } from '@hoodmagic/video-core'

const INPUT_ID = /^[a-f0-9]{64}$/u

const hasAsciiControlCharacter = (value: string): boolean =>
  [...value].some((character) => (character.codePointAt(0) ?? Number.POSITIVE_INFINITY) <= 0x1f)

export type ManagedMarkdownInputDescriptor = Readonly<{
  kind: 'markdown'
  inputId: string
  contentHash: string
  contentIdentity: string
  name: string
  sizeBytes: number
  characterCount: number
}>

export class ManagedMarkdownInputStoreError extends Error {
  constructor(
    readonly code:
      | 'managed_markdown_input_invalid'
      | 'managed_markdown_input_missing'
      | 'managed_markdown_input_tampered',
    options?: ErrorOptions,
  ) {
    super(code, options)
    this.name = 'ManagedMarkdownInputStoreError'
  }
}

const contained = (root: string, candidate: string): boolean => {
  const path = relative(root, candidate)
  return path === '' || (!isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`))
}

const validInputId = (value: unknown): string => {
  if (typeof value !== 'string' || !INPUT_ID.test(value)) {
    throw new ManagedMarkdownInputStoreError('managed_markdown_input_invalid')
  }
  return value
}

const decode = (bytes: Uint8Array): string => {
  if (bytes.byteLength < 1 || bytes.byteLength > textGenerationInputLimits.maxMarkdownBytes) {
    throw new ManagedMarkdownInputStoreError('managed_markdown_input_invalid')
  }
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    if (!text.length || text.length > textGenerationInputLimits.maxMarkdownCharacters) {
      throw new ManagedMarkdownInputStoreError('managed_markdown_input_invalid')
    }
    return text
  } catch (error) {
    throw error instanceof ManagedMarkdownInputStoreError
      ? error
      : new ManagedMarkdownInputStoreError('managed_markdown_input_invalid', { cause: error })
  }
}

const displayName = (value: string): string => {
  const name = basename(value.trim())
  if (!name || name.length > 500 || hasAsciiControlCharacter(name) || !/\.md$/iu.test(name)) {
    throw new ManagedMarkdownInputStoreError('managed_markdown_input_invalid')
  }
  return name
}

const descriptorFor = (
  inputId: string,
  name: string,
  text: string,
  sizeBytes: number,
): ManagedMarkdownInputDescriptor =>
  Object.freeze({
    kind: 'markdown',
    inputId,
    contentHash: inputId,
    contentIdentity: `sha256:${inputId}`,
    name,
    sizeBytes,
    characterCount: text.length,
  })

export class ManagedMarkdownInputStore {
  readonly directory: string

  constructor(dataDirectory: string) {
    this.directory = resolve(dataDirectory, 'generation-v2', 'markdown-inputs')
  }

  async put(bytes: Uint8Array, name: string): Promise<ManagedMarkdownInputDescriptor> {
    const text = decode(bytes)
    const safeName = displayName(name)
    const inputId = createHash('sha256').update(bytes).digest('hex')
    const descriptor = descriptorFor(inputId, safeName, text, bytes.byteLength)
    await mkdir(this.directory, { recursive: true })
    const target = this.pathFor(inputId)
    try {
      await this.read(descriptor)
      return descriptor
    } catch (error) {
      if (!(error instanceof ManagedMarkdownInputStoreError) || error.code !== 'managed_markdown_input_missing')
        throw error
    }
    const temporary = join(this.directory, `.${inputId}.${randomUUID()}.tmp`)
    try {
      const handle = await open(temporary, 'wx', 0o600)
      await handle.writeFile(bytes)
      await handle.sync()
      await handle.close()
      await link(temporary, target).catch(async (error: NodeJS.ErrnoException) => {
        if (error.code !== 'EEXIST') throw error
      })
      await this.read(descriptor)
      return descriptor
    } catch (error) {
      throw error instanceof ManagedMarkdownInputStoreError
        ? error
        : new ManagedMarkdownInputStoreError('managed_markdown_input_tampered', { cause: error })
    } finally {
      await unlink(temporary).catch(() => undefined)
    }
  }

  async read(descriptor: ManagedMarkdownInputDescriptor): Promise<string> {
    const inputId = validInputId(descriptor.inputId)
    if (
      descriptor.kind !== 'markdown' ||
      descriptor.contentHash !== inputId ||
      descriptor.contentIdentity !== `sha256:${inputId}` ||
      displayName(descriptor.name) !== descriptor.name ||
      !Number.isSafeInteger(descriptor.sizeBytes) ||
      descriptor.sizeBytes < 1 ||
      descriptor.sizeBytes > textGenerationInputLimits.maxMarkdownBytes ||
      !Number.isSafeInteger(descriptor.characterCount) ||
      descriptor.characterCount < 1 ||
      descriptor.characterCount > textGenerationInputLimits.maxMarkdownCharacters
    ) {
      throw new ManagedMarkdownInputStoreError('managed_markdown_input_invalid')
    }
    const path = this.pathFor(inputId)
    let bytes: Uint8Array
    try {
      const stats = await lstat(path)
      if (!stats.isFile() || stats.isSymbolicLink() || stats.size !== descriptor.sizeBytes) {
        throw new ManagedMarkdownInputStoreError('managed_markdown_input_tampered')
      }
      bytes = await readFile(path)
    } catch (error) {
      if (error instanceof ManagedMarkdownInputStoreError) throw error
      const code = (error as NodeJS.ErrnoException).code
      throw new ManagedMarkdownInputStoreError(
        code === 'ENOENT' ? 'managed_markdown_input_missing' : 'managed_markdown_input_tampered',
        { cause: error },
      )
    }
    const text = decode(bytes)
    if (text.length !== descriptor.characterCount || createHash('sha256').update(bytes).digest('hex') !== inputId) {
      throw new ManagedMarkdownInputStoreError('managed_markdown_input_tampered')
    }
    return text
  }

  private pathFor(inputId: string): string {
    const path = resolve(this.directory, `${validInputId(inputId)}.md`)
    if (!contained(this.directory, path) || basename(path) !== `${inputId}.md`) {
      throw new ManagedMarkdownInputStoreError('managed_markdown_input_invalid')
    }
    return path
  }
}
