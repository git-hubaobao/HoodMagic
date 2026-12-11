import { describe, expect, it } from 'vitest'
import { editVideoAnnotationInlineSelection } from './videoAnnotationInlineSelection'

const entries = [
  { id: 'stable-a', description: '第一帧\n继续', image: 'image-a', objects: ['rectangle'] },
  { id: 'stable-b', description: '第二帧', image: 'image-b', objects: ['text'] },
  { id: 'stable-c', description: '第三帧', image: 'image-c', objects: ['arrow'] },
]
const options = {
  entryId: (entry: (typeof entries)[number]) => entry.id,
  description: (entry: (typeof entries)[number]) => entry.description,
  withDescription: (entry: (typeof entries)[number], description: string) => ({ ...entry, description }),
}

describe('stable-entry inline selection transactions', () => {
  it('clears description text without deleting its frame or objects', () => {
    const result = editVideoAnnotationInlineSelection(
      entries,
      [{ entryId: 'stable-a', tag: false, from: 0, to: 999 }],
      options,
    )
    expect(result.entries).toEqual([{ ...entries[0], description: '' }, entries[1], entries[2]])
    expect(result.caret).toEqual({ entryId: 'stable-a', offset: 0 })
  })

  it('deletes explicitly selected tags with their complete description and image', () => {
    const result = editVideoAnnotationInlineSelection(
      entries,
      [
        { entryId: 'stable-a', tag: true, from: 0, to: 999 },
        { entryId: 'stable-b', tag: true, from: 0, to: 1 },
      ],
      options,
    )
    expect(result.entries).toEqual([entries[2]])
    expect(entries[0]?.image).toBe('image-a')
    expect(entries[1]?.objects).toEqual(['text'])
  })

  it('keeps unselected tags while applying partial cross-entry text selection', () => {
    const result = editVideoAnnotationInlineSelection(
      entries,
      [
        { entryId: 'stable-a', tag: false, from: 2, to: 999 },
        { entryId: 'stable-b', tag: true, from: 0, to: 1 },
      ],
      options,
    )
    expect(result.entries).toEqual([{ ...entries[0], description: '第一' }, entries[2]])
  })

  it('pastes plaintext into a real description without creating timestamp-shaped identities', () => {
    const text = '00:03 视频帧标注 <b>文本</b>\r\n第三行'
    const result = editVideoAnnotationInlineSelection(
      entries,
      [{ entryId: 'stable-b', tag: false, from: 1, to: 2 }],
      options,
      text,
    )
    expect(result.entries.map((entry) => entry.id)).toEqual(['stable-a', 'stable-b', 'stable-c'])
    expect(result.entries[1]?.description).toBe(`第${text.replace('\r\n', '\n')}帧`)
    expect(result.entries[1]?.image).toBe('image-b')
  })

  it('ignores unknown IDs rather than deriving a frame from display text', () => {
    expect(
      editVideoAnnotationInlineSelection(entries, [{ entryId: '00:03', tag: true, from: 0, to: 3 }], options).entries,
    ).toEqual(entries)
  })

  it('returns one array preserving the entire preimage for an owner atomic undo', () => {
    const preimage = structuredClone(entries)
    const result = editVideoAnnotationInlineSelection(
      entries,
      entries.map((entry) => ({ entryId: entry.id, tag: true, from: 0, to: entry.description.length })),
      options,
    )
    expect(result.entries).toEqual([])
    expect(entries).toEqual(preimage)
    expect(preimage.map((entry) => [entry.id, entry.image, entry.description, entry.objects])).toEqual(
      entries.map((entry) => [entry.id, entry.image, entry.description, entry.objects]),
    )
  })
})
