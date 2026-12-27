// Trusted, single-use worker. Geometry has no host imports or access to files.
import { parentPort, workerData } from 'node:worker_threads'

try {
  const { bytes, source, assets, format } = workerData
  const { instance } = await WebAssembly.instantiate(bytes, {})
  const api = instance.exports
  const put = data => {
    const ptr = api.reserve(data.length)
    new Uint8Array(api.memory.buffer, ptr, data.length).set(data)
  }
  for (const [name, data] of assets) {
    put(Buffer.from(name))
    api.attach(1)
    put(data)
    api.attach(0)
  }
  put(Buffer.from(source))
  const ok = api.run(format)
  const report = Buffer.from(api.memory.buffer, api.report(), Math.min(4096, api.length())).toString()
  if (!ok) parentPort.postMessage({ error: report || '无法生成几何体' })
  else if (api.size() > 64 * 1024 * 1024) parentPort.postMessage({ error: '导出文件超过 64 MB' })
  else {
    const result = api.memory.buffer.slice(api.data(), api.data() + api.size())
    const colors = new Uint32Array(api.memory.buffer, api.colors(), api.count()).slice()
    parentPort.postMessage({ result, report, colors }, [result, colors.buffer])
  }
} catch {
  parentPort.postMessage({ error: '建模计算失败，请检查参数或降低模型复杂度。' })
}
