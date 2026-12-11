import { spawn } from 'node:child_process'
import { toNamespacedPath } from 'node:path'
import { bundledVideoTranscoder } from './videoPreviewProxy'

/** Native file-only ffmpeg extraction shared by the human annotation editor and media observation. */
export function extractNativeVideoFrame(file: string, timestamp: number, transcoder = bundledVideoTranscoder()): Promise<{ bytes: Buffer; timestamp: number }> {
    return new Promise((resolve, reject) => {
      const child = spawn(
        transcoder,
        [
          '-nostdin',
          '-hide_banner',
          '-loglevel',
          'info',
          '-protocol_whitelist',
          'file',
          '-i',
          toNamespacedPath(file),
          '-vf',
          `select=gte(t\\,${timestamp.toFixed(6)}),showinfo`,
          '-frames:v',
          '1',
          '-vsync',
          '0',
          '-f',
          'image2pipe',
          '-vcodec',
          'png',
          'pipe:1',
        ],
        { windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] },
      )
      const buffers: Buffer[] = []
      let count = 0,
        stderr = ''
      const timeout = setTimeout(() => {
        child.kill()
        reject(new Error('视频抽帧超时，请重试。'))
      }, 60000)
      child.stdout.on('data', (buffer: Buffer) => {
        count += buffer.length
        if (count > 64 * 1024 * 1024) {
          child.kill()
          reject(new Error('视频帧过大。'))
        } else buffers.push(buffer)
      })
      child.stderr.on('data', (buffer: Buffer) => {
        if (stderr.length < 200000) stderr += buffer.toString()
      })
      child.once('error', () => {
        clearTimeout(timeout)
        reject(new Error('视频抽帧失败。'))
      })
      child.once('close', (code) => {
        clearTimeout(timeout)
        const time = Number(/\bn:\s*0\s+pts:\s*\S+\s+pts_time:([\d.e+-]+)/u.exec(stderr)?.[1])
        if (code !== 0 || !count || !Number.isFinite(time)) return reject(new Error('无法读取该时间点的视频帧。'))
        resolve({ bytes: Buffer.concat(buffers), timestamp: time })
      })
    })
  }
