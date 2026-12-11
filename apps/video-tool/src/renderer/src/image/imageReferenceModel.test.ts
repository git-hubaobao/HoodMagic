import { describe, expect, it, vi } from 'vitest'

import type { StagedImageReferencePublicDto } from '@hoodmagic/image-core'

import {
  clearStagedImageReferences,
  imageReferenceClipboardFiles,
  isStagedImageReferenceExpired,
  mergeStagedImageReferences,
  releaseStagedImageReferences,
  removeStagedImageReference,
  replaceStagedImageReferences,
  stageArtifactImageReference,
  stageFileImageReferences,
  stagePickedImageReferences,
  type ImageReferenceStagingApi,
  type StagedReferenceTrayItem,
} from './imageReferenceModel'

const NOW_MS = Date.parse('2026-07-17T08:00:00.000Z')
const FUTURE = '2026-07-17T08:05:00.000Z'

const referenceFixture = (
  referenceId: string,
  overrides: Partial<StagedImageReferencePublicDto> = {},
): StagedImageReferencePublicDto => ({
  source: 'staged_file',
  referenceId,
  name: `${referenceId}.png`,
  mimeType: 'image/png',
  size: 3,
  width: 32,
  height: 24,
  expiresAt: FUTURE,
  ...overrides,
})

const apiFixture = () =>
  ({
    pickAndStageImageReferences: vi.fn<ImageReferenceStagingApi['pickAndStageImageReferences']>(async () => []),
    stageImageReferences: vi.fn<ImageReferenceStagingApi['stageImageReferences']>(async (_request) => []),
    stageImageArtifactReference: vi.fn<ImageReferenceStagingApi['stageImageArtifactReference']>(async (_request) =>
      referenceFixture('artifact-ref'),
    ),
    releaseImageReferences: vi.fn<ImageReferenceStagingApi['releaseImageReferences']>(async (_request) => undefined),
  }) satisfies ImageReferenceStagingApi

it('preserves the controlled preview through pick, paste/drop, artifact re-edit, merge and removal', async () => {
  const api = apiFixture()
  const id = '11111111-1111-4111-8111-111111111111'
  const previewUrl = `hoodmagic-image://staged-reference/${id}`
  const reference = referenceFixture(id, { previewUrl })
  api.pickAndStageImageReferences.mockResolvedValue([reference])
  api.stageImageReferences.mockResolvedValue([reference])
  api.stageImageArtifactReference.mockResolvedValue(reference)
  const picked = await stagePickedImageReferences(api)
  const pasted = await stageFileImageReferences([fileFixture('paste.png', 'image/png', [1]).file], api)
  const edited = await stageArtifactImageReference('artifact', api)
  for (const item of [...picked, ...pasted, edited]) expect(item.previewUrl).toBe(previewUrl)
  expect(mergeStagedImageReferences([], picked)[0]?.previewUrl).toBe(previewUrl)
  expect(removeStagedImageReference([...picked, referenceFixture('other')], 'other').items[0]?.previewUrl).toBe(previewUrl)
})

const fileFixture = (name: string, type: string, bytes: number[]) => {
  const buffer = Uint8Array.from(bytes).buffer
  const blob = new Blob([buffer], { type })
  const arrayBuffer = vi.fn(async () => buffer)
  const file = Object.assign(blob, {
    name,
    lastModified: 1,
    webkitRelativePath: '',
    path: `C:\\private\\${name}`,
    arrayBuffer,
  }) as File & { path: string }

  return { file, buffer, arrayBuffer }
}

it('accepts clipboard file items when the browser supplies no files collection and ignores text', () => {
  const file = fileFixture('clipboard.png', 'image/png', [1]).file
  expect(imageReferenceClipboardFiles({
    files: [] as unknown as FileList,
    items: [{ kind: 'string', getAsFile: () => null }, { kind: 'file', getAsFile: () => file }] as unknown as DataTransferItemList,
  })).toEqual([file])
})
const recursivelyCollectKeys = (value: unknown, seen = new Set<object>()): string[] => {
  if (typeof value !== 'object' || value === null || seen.has(value)) return []
  seen.add(value)

  return Object.keys(value).flatMap((key) => [
    key,
    ...recursivelyCollectKeys((value as Record<string, unknown>)[key], seen),
  ])
}

const expectPathlessPublicDto = (value: StagedReferenceTrayItem) => {
  expect(Object.keys(value).sort()).toEqual([
    'expiresAt',
    'height',
    'mimeType',
    'name',
    'referenceId',
    'size',
    'source',
    'width',
  ])
}

describe('image reference staging adapters', () => {
  it('calls only the picker staging method and preserves Main result order', async () => {
    const api = apiFixture()
    const staged = [referenceFixture('ref-b'), referenceFixture('ref-a')]
    api.pickAndStageImageReferences.mockResolvedValue(staged)

    await expect(stagePickedImageReferences(api)).resolves.toEqual(staged)

    expect(api.pickAndStageImageReferences).toHaveBeenCalledOnce()
    expect(api.pickAndStageImageReferences).toHaveBeenCalledWith()
    expect(api.stageImageReferences).not.toHaveBeenCalled()
    expect(api.stageImageArtifactReference).not.toHaveBeenCalled()
    expect(api.releaseImageReferences).not.toHaveBeenCalled()
  })

  it.each(['paste', 'drop'])('%s reads each File once and submits exact staging entries in order', async () => {
    const api = apiFixture()
    const first = fileFixture('first.png', 'image/png', [1, 2, 3])
    const second = fileFixture('second.webp', 'image/webp', [4, 5])
    const staged = [referenceFixture('ref-first'), referenceFixture('ref-second', { mimeType: 'image/webp' })]
    api.stageImageReferences.mockResolvedValue(staged)

    await expect(stageFileImageReferences([first.file, second.file], api)).resolves.toEqual(staged)

    expect(first.arrayBuffer).toHaveBeenCalledOnce()
    expect(second.arrayBuffer).toHaveBeenCalledOnce()
    expect(api.stageImageReferences).toHaveBeenCalledOnce()
    expect(api.stageImageReferences).toHaveBeenCalledWith({
      entries: [
        { name: 'first.png', declaredMimeType: 'image/png', bytes: first.buffer },
        { name: 'second.webp', declaredMimeType: 'image/webp', bytes: second.buffer },
      ],
    })
    const request = api.stageImageReferences.mock.calls[0]?.[0]
    expect(Object.keys(request ?? {})).toEqual(['entries'])
    expect(request?.entries.map((entry) => Object.keys(entry).sort())).toEqual([
      ['bytes', 'declaredMimeType', 'name'],
      ['bytes', 'declaredMimeType', 'name'],
    ])
    expect(JSON.stringify(request)).not.toContain('C:\\private')
  })

  it('never serializes a runtime File path sentinel or returns it in retained staging state', async () => {
    const api = apiFixture()
    const input = fileFixture('path-sentinel.png', 'image/png', [7, 8, 9])
    const mainResult = {
      ...referenceFixture('ref-pathless'),
      path: input.file.path,
      filePath: input.file.path,
      bytes: new Uint8Array([7, 8, 9]),
      dataUrl: 'data:image/png;base64,SEVMTE8=',
    } as StagedImageReferencePublicDto
    api.stageImageReferences.mockResolvedValue([mainResult])

    const result = await stageFileImageReferences([input.file], api)

    expect(JSON.stringify(api.stageImageReferences.mock.calls[0]?.[0])).not.toContain(input.file.path)
    expect(result).toHaveLength(1)
    expectPathlessPublicDto(result[0]!)
    expect(recursivelyCollectKeys(result)).not.toEqual(expect.arrayContaining(['path', 'filePath', 'bytes', 'dataUrl']))
  })

  it('propagates Main staging rejection without synthesizing a descriptor', async () => {
    const api = apiFixture()
    const input = fileFixture('untrusted-name.png', 'image/png', [1, 2, 3])
    const failure = new Error('Main rejected decoded image')
    api.stageImageReferences.mockRejectedValue(failure)

    await expect(stageFileImageReferences([input.file], api)).rejects.toBe(failure)

    expect(input.arrayBuffer).toHaveBeenCalledOnce()
    expect(api.stageImageReferences).toHaveBeenCalledOnce()
    expect(api.pickAndStageImageReferences).not.toHaveBeenCalled()
    expect(api.stageImageArtifactReference).not.toHaveBeenCalled()
  })

  it('submits exactly artifactId once and returns the Main-authored public DTO', async () => {
    const api = apiFixture()
    const staged = referenceFixture('artifact-ref')
    api.stageImageArtifactReference.mockResolvedValue(staged)

    await expect(stageArtifactImageReference('artifact-42', api)).resolves.toEqual(staged)

    expect(api.stageImageArtifactReference).toHaveBeenCalledOnce()
    expect(api.stageImageArtifactReference).toHaveBeenCalledWith({ artifactId: 'artifact-42' })
  })
})

describe('image reference tray model', () => {
  it('merges exact stable IDs by first occurrence in current then incoming order', () => {
    const currentFirst = referenceFixture('ref-b', { name: 'current-b.png' })
    const currentDuplicate = referenceFixture('ref-b', { name: 'duplicate-b.png' })
    const currentA = referenceFixture('ref-a')
    const incomingDuplicate = referenceFixture('ref-a', { name: 'incoming-a.png' })
    const incomingC = referenceFixture('ref-c')

    const result = mergeStagedImageReferences(
      [currentFirst, currentDuplicate, currentA],
      [incomingDuplicate, incomingC, referenceFixture('ref-c', { name: 'duplicate-c.png' })],
    )

    expect(result).toEqual([currentFirst, currentA, incomingC])
    expect(result.map(({ referenceId }) => referenceId)).toEqual(['ref-b', 'ref-a', 'ref-c'])
  })

  it.each([
    ['valid', FUTURE, false],
    ['malformed', 'not-a-date', true],
    ['stale', '2026-07-17T07:59:59.999Z', true],
    ['exact boundary', '2026-07-17T08:00:00.000Z', true],
  ] as const)('classifies %s expiresAt deterministically', (_case, expiresAt, expired) => {
    const item = referenceFixture('ref-1', { expiresAt })

    expect(isStagedImageReferenceExpired(item, NOW_MS)).toBe(expired)
    expect(item.expiresAt).toBe(expiresAt)
  })

  it('defaults expiry classification to Date.now', () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW_MS)

    expect(isStagedImageReferenceExpired(referenceFixture('future'))).toBe(false)
    expect(
      isStagedImageReferenceExpired(
        referenceFixture('boundary', {
          expiresAt: '2026-07-17T08:00:00.000Z',
        }),
      ),
    ).toBe(true)

    vi.useRealTimers()
  })

  it('removes every exact matching ID and emits one ordered release ID', () => {
    const current = [
      referenceFixture('ref-a'),
      referenceFixture('ref-b'),
      referenceFixture('ref-a', { name: 'duplicate-a.png' }),
    ]

    expect(removeStagedImageReference(current, 'ref-a')).toEqual({
      items: [current[1]],
      releaseReferenceIds: ['ref-a'],
    })
  })

  it('returns a fresh unchanged-value tray and no release ID for an absent removal', () => {
    const current = [referenceFixture('ref-a')]
    const result = removeStagedImageReference(current, 'ref-missing')

    expect(result).toEqual({ items: current, releaseReferenceIds: [] })
    expect(result.items).not.toBe(current)
  })

  it('replaces with deduplicated order and releases unique unretained current IDs in old order', () => {
    const current = [
      referenceFixture('ref-b'),
      referenceFixture('ref-a'),
      referenceFixture('ref-b', { name: 'duplicate-b.png' }),
      referenceFixture('ref-c'),
    ]
    const replacementA = referenceFixture('ref-a', { name: 'replacement-a.png' })
    const replacementD = referenceFixture('ref-d')

    expect(
      replaceStagedImageReferences(current, [
        replacementA,
        replacementA,
        replacementD,
        referenceFixture('ref-d', { name: 'duplicate-d.png' }),
      ]),
    ).toEqual({
      items: [replacementA, replacementD],
      releaseReferenceIds: ['ref-b', 'ref-c'],
    })
  })

  it('clears the tray and releases every unique current ID once in current order', () => {
    const current = [
      referenceFixture('ref-b'),
      referenceFixture('ref-a'),
      referenceFixture('ref-b', { name: 'duplicate-b.png' }),
    ]

    expect(clearStagedImageReferences(current)).toEqual({
      items: [],
      releaseReferenceIds: ['ref-b', 'ref-a'],
    })
  })

  it('deduplicates non-empty release IDs and makes one exact bridge call', async () => {
    const api = apiFixture()

    await releaseStagedImageReferences(['', 'ref-b', 'ref-a', 'ref-b', ''], api)

    expect(api.releaseImageReferences).toHaveBeenCalledOnce()
    expect(api.releaseImageReferences).toHaveBeenCalledWith({
      referenceIds: ['ref-b', 'ref-a'],
    })
  })

  it('does not call the bridge when there are no non-empty release IDs', async () => {
    const api = apiFixture()

    await releaseStagedImageReferences(['', ''], api)

    expect(api.releaseImageReferences).not.toHaveBeenCalled()
  })

  it('leaves all input arrays and descriptors unchanged across tray operations', () => {
    const current = [referenceFixture('ref-a'), referenceFixture('ref-b')]
    const incoming = [referenceFixture('ref-b'), referenceFixture('ref-c')]
    const beforeCurrent = JSON.stringify(current)
    const beforeIncoming = JSON.stringify(incoming)

    mergeStagedImageReferences(current, incoming)
    removeStagedImageReference(current, 'ref-a')
    replaceStagedImageReferences(current, incoming)
    clearStagedImageReferences(current)

    expect(JSON.stringify(current)).toBe(beforeCurrent)
    expect(JSON.stringify(incoming)).toBe(beforeIncoming)
  })

  it('retains only pathless public DTO fields across staging and tray mutations', async () => {
    const sentinel = 'SENTINEL_MUST_NOT_BE_RETAINED'
    const unsafe = {
      ...referenceFixture('ref-unsafe'),
      file: fileFixture('secret.png', 'image/png', [1]).file,
      path: `C:\\private\\${sentinel}`,
      filePath: `/private/${sentinel}`,
      bytes: new Uint8Array([1]),
      buffer: new ArrayBuffer(2),
      blob: new Blob([sentinel]),
      base64: sentinel,
      dataUrl: `data:image/png;base64,${sentinel}`,
      apiKey: sentinel,
      authorization: `Bearer ${sentinel}`,
      credentialId: sentinel,
      providerPayload: { endpoint: sentinel },
    } as StagedImageReferencePublicDto
    const api = apiFixture()
    api.pickAndStageImageReferences.mockResolvedValue([unsafe])

    const staged = await stagePickedImageReferences(api)
    const merged = mergeStagedImageReferences([], staged)
    const replaced = replaceStagedImageReferences([], merged)
    const absentRemoval = removeStagedImageReference(replaced.items, 'missing')

    for (const item of [...staged, ...merged, ...replaced.items, ...absentRemoval.items]) {
      expectPathlessPublicDto(item)
    }
    const retained = { staged, merged, replaced, absentRemoval }
    expect(recursivelyCollectKeys(retained)).not.toEqual(
      expect.arrayContaining([
        'file',
        'path',
        'filePath',
        'bytes',
        'buffer',
        'blob',
        'base64',
        'dataUrl',
        'apiKey',
        'authorization',
        'credentialId',
        'providerPayload',
        'endpoint',
      ]),
    )
    expect(JSON.stringify(retained)).not.toContain(sentinel)
  })
})

it('keeps a Main-retained Chat reference usable without rewriting its expired timestamp', () => {
  const reference = {...referenceFixture('retained'),expiresAt:'2000-01-01T00:00:00.000Z',retention:'chat_draft' as const}
  expect(isStagedImageReferenceExpired(reference,Date.parse('2026-09-22T00:00:00.000Z'))).toBe(false)
})
