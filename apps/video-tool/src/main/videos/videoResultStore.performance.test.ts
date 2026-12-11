import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, mkdtemp, open, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'

import { afterEach, describe, expect, it } from 'vitest'

import { VideoResultStore } from './videoResultStore'

const enforceBudget = process.env.HOODMAGIC_ENFORCE_VIDEO_RESULT_STORE_MEMORY_BUDGET === '1'
const evidencePath = process.env.HOODMAGIC_VIDEO_RESULT_STORE_MEMORY_EVIDENCE_PATH
const mebibyte = 1024 * 1024
const warmupBytes = 8 * mebibyte
const transferBytes = 192 * mebibyte
const chunkBytes = 256 * 1024
const heapGrowthBudgetBytes = 24 * mebibyte
const rssGrowthBudgetBytes = 64 * mebibyte
const mp4Prefix = new Uint8Array([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x00, 0x00,
])

const directories: string[] = []

type MemorySnapshot = Readonly<{
  heapUsedBytes: number
  rssBytes: number
}>

type StreamStats = Readonly<{
  bytes: number
  chunks: number
  sha256: string
}>

const createForcedGc = (): (() => void) => {
  if (typeof globalThis.gc === 'function') return globalThis.gc
  setFlagsFromString('--expose-gc')
  const forcedGc = runInNewContext('gc') as () => void
  setFlagsFromString('--no-expose-gc')
  return forcedGc
}

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((left, right) => left - right)
  return sorted[Math.floor(sorted.length / 2)] ?? 0
}

const stableMemory = async (forceGc: () => void): Promise<MemorySnapshot> => {
  const samples: MemorySnapshot[] = []
  for (let index = 0; index < 5; index += 1) {
    forceGc()
    await new Promise<void>((resolve) => setImmediate(resolve))
    const usage = process.memoryUsage()
    samples.push({ heapUsedBytes: usage.heapUsed, rssBytes: usage.rss })
  }
  return {
    heapUsedBytes: median(samples.map((sample) => sample.heapUsedBytes)),
    rssBytes: median(samples.map((sample) => sample.rssBytes)),
  }
}

const createControlledVideoStream = (
  totalBytes: number,
): Readonly<{ body: ReadableStream<Uint8Array>; stats: () => StreamStats }> => {
  let emittedBytes = 0
  let emittedChunks = 0
  let digest: string | undefined
  const hash = createHash('sha256')
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (emittedBytes >= totalBytes) {
        if (!digest) digest = hash.digest('hex')
        controller.close()
        return
      }
      const length = Math.min(chunkBytes, totalBytes - emittedBytes)
      const chunk = new Uint8Array(length)
      chunk.fill((emittedChunks * 29) % 251)
      if (emittedBytes === 0) chunk.set(mp4Prefix)
      hash.update(chunk)
      emittedBytes += chunk.byteLength
      emittedChunks += 1
      controller.enqueue(chunk)
      if (emittedBytes === totalBytes) {
        digest = hash.digest('hex')
        controller.close()
      }
    },
  })
  return {
    body,
    stats: () => {
      if (!digest) throw new Error('Controlled video stream did not finish.')
      return { bytes: emittedBytes, chunks: emittedChunks, sha256: digest }
    },
  }
}

const sha256File = async (filePath: string): Promise<string> => {
  const hash = createHash('sha256')
  await new Promise<void>((resolve, reject) => {
    const input = createReadStream(filePath)
    input.on('error', reject)
    input.on('data', (chunk) => hash.update(chunk))
    input.on('end', resolve)
  })
  return hash.digest('hex')
}

const readPrefix = async (filePath: string): Promise<Uint8Array> => {
  const handle = await open(filePath, 'r')
  try {
    const bytes = new Uint8Array(mp4Prefix.byteLength)
    const { bytesRead } = await handle.read(bytes, 0, bytes.byteLength, 0)
    return bytes.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
}

const createDirectory = async (): Promise<string> => {
  const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-result-store-perf-'))
  directories.push(directory)
  return directory
}

const persistControlledVideo = async (directory: string, taskId: string, totalBytes: number) => {
  const stream = createControlledVideoStream(totalBytes)
  let lookupCalls = 0
  let fetchCalls = 0
  const store = new VideoResultStore({
    directory,
    lookup: async () => {
      lookupCalls += 1
      return [{ address: '93.184.216.34', family: 4 as const }]
    },
    fetchImpl: async () => {
      fetchCalls += 1
      return new Response(stream.body, {
        headers: {
          'content-length': String(totalBytes),
          'content-type': 'video/mp4',
        },
      })
    },
  })
  const result = await store.persist(taskId, 'https://controlled-video.invalid/local-fixture.mp4')
  return { result, stream: stream.stats(), lookupCalls, fetchCalls }
}

const writeEvidence = async (result: object): Promise<void> => {
  if (!evidencePath) return
  await mkdir(dirname(evidencePath), { recursive: true })
  await writeFile(evidencePath, `${JSON.stringify(result, null, 2)}\n`, 'utf8')
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { force: true, recursive: true })))
})

describe('VideoResultStore streaming memory budget', () => {
  it.skipIf(!enforceBudget)(
    '@perf streams a controlled 192 MiB video without retaining its body in heap or RSS',
    async () => {
      const forceGc = createForcedGc()
      const warmupDirectory = await createDirectory()
      const measuredDirectory = await createDirectory()

      const warmup = await persistControlledVideo(warmupDirectory, 'warmup-video', warmupBytes)
      expect(warmup.stream.bytes).toBe(warmupBytes)
      await rm(warmupDirectory, { force: true, recursive: true })
      directories.splice(directories.indexOf(warmupDirectory), 1)

      const baselineMemory = await stableMemory(forceGc)
      const measured = await persistControlledVideo(measuredDirectory, 'streaming-video', transferBytes)
      const [fileInfo, fileHash, filePrefix, directoryEntries] = await Promise.all([
        stat(measured.result.filePath),
        sha256File(measured.result.filePath),
        readPrefix(measured.result.filePath),
        readdir(measuredDirectory),
      ])
      const finalMemory = await stableMemory(forceGc)
      const heapGrowthBytes = Math.max(0, finalMemory.heapUsedBytes - baselineMemory.heapUsedBytes)
      const rssGrowthBytes = Math.max(0, finalMemory.rssBytes - baselineMemory.rssBytes)
      const result = {
        format: 'hoodmagic-video-result-store-streaming-memory-budget-v1',
        measuredAt: new Date().toISOString(),
        transport: {
          kind: 'in-process-readable-stream',
          externalNetworkRequests: 0,
          fetchCalls: measured.fetchCalls,
          lookupCalls: measured.lookupCalls,
        },
        fixture: {
          transferBytes,
          chunkBytes,
          chunks: measured.stream.chunks,
          warmupBytes,
        },
        output: {
          fileBytes: fileInfo.size,
          fileName: 'streaming-video.mp4',
          sha256: fileHash,
          streamSha256: measured.stream.sha256,
          prefix: [...filePrefix],
          temporaryFileCount: directoryEntries.filter((entry) => entry.endsWith('.tmp')).length,
        },
        memory: {
          baseline: baselineMemory,
          final: finalMemory,
          heapGrowthBytes,
          rssGrowthBytes,
          heapGrowthTransferRatio: heapGrowthBytes / transferBytes,
          rssGrowthTransferRatio: rssGrowthBytes / transferBytes,
        },
        budgets: {
          heapGrowthBytes: heapGrowthBudgetBytes,
          rssGrowthBytes: rssGrowthBudgetBytes,
        },
        passed: false,
      }
      const passed =
        measured.fetchCalls === 1 &&
        measured.lookupCalls === 1 &&
        measured.stream.bytes === transferBytes &&
        fileInfo.size === transferBytes &&
        fileHash === measured.stream.sha256 &&
        Buffer.from(filePrefix).equals(Buffer.from(mp4Prefix)) &&
        result.output.temporaryFileCount === 0 &&
        heapGrowthBytes <= heapGrowthBudgetBytes &&
        rssGrowthBytes <= rssGrowthBudgetBytes
      const evidence = { ...result, passed }
      await writeEvidence(evidence)

      expect(evidence.transport).toEqual({
        kind: 'in-process-readable-stream',
        externalNetworkRequests: 0,
        fetchCalls: 1,
        lookupCalls: 1,
      })
      expect(evidence.output.fileBytes).toBe(transferBytes)
      expect(evidence.output.sha256).toBe(evidence.output.streamSha256)
      expect(evidence.output.prefix).toEqual([...mp4Prefix])
      expect(evidence.output.temporaryFileCount).toBe(0)
      expect(evidence.memory.heapGrowthBytes).toBeLessThanOrEqual(heapGrowthBudgetBytes)
      expect(evidence.memory.rssGrowthBytes).toBeLessThanOrEqual(rssGrowthBudgetBytes)
    },
  )
})
