import { describe, expect, it, vi } from 'vitest'
import type { StoredAudioArtifact } from './AudioArtifactTypes'
import { AudioWaveformService, peaksFromPcm } from './AudioWaveformService'

const artifact = (hash: string, durationMs = 2000) =>
  ({ contentHash: hash, metadata: { durationMs } }) as StoredAudioArtifact
describe('bounded derived audio waveform', () => {
  it('derives real normalized peaks and preserves silence', () => {
    const pcm = Buffer.alloc(4000)
    pcm.writeInt16LE(-32768, 0)
    const result = peaksFromPcm(pcm)
    expect(result.status).toBe('ready')
    if (result.status !== 'ready') throw new Error('Expected peaks')
    expect(result.duration).toBe(1)
    expect(result.peaks).toHaveLength(512)
    expect(result.peaks[0]).toBe(1)
    expect(result.peaks.slice(1).every((peak) => peak === 0)).toBe(true)
    expect(peaksFromPcm(Buffer.alloc(0))).toEqual({ status: 'unavailable' })
    expect(peaksFromPcm(Buffer.alloc(2_400_002))).toEqual({ status: 'unavailable' })
  })
  it('deduplicates content identities, limits concurrent decoding and safely falls back', async () => {
    let finish!: (value: { status: 'unavailable' }) => void
    const decode = vi.fn(
      () =>
        new Promise<{ status: 'unavailable' }>((resolve) => {
          finish = resolve
        }),
    )
    const service = new AudioWaveformService(decode)
    const first = service.get(artifact('a'))
    const same = service.get(artifact('a'))
    await Promise.resolve()
    const finishFirst = finish
    const second = service.get(artifact('b'))
    await Promise.resolve()
    expect(await service.get(artifact('c'))).toEqual({ status: 'unavailable' })
    expect(decode).toHaveBeenCalledTimes(2)
    finishFirst({ status: 'unavailable' })
    finish({ status: 'unavailable' })
    await Promise.all([first, same, second])
    await service.get(artifact('a'))
    expect(decode).toHaveBeenCalledTimes(2)
    await service.get(artifact('long', 601000))
    expect(decode).toHaveBeenCalledTimes(2)
  })
  it('contains decoder failures and exposes no paths or hashes', async () => {
    const service = new AudioWaveformService(async () => {
      throw new Error('private path')
    })
    expect(await service.get(artifact('private-hash'))).toEqual({ status: 'unavailable' })
  })
})
