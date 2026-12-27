export type AnimationMedia = Readonly<{ id: string; mimeType: string; bytes: Uint8Array }>

// This origin exists only in the disposable, network-disabled session.
export const animationPageUrl = 'https://animation.invalid/'

export function animationWindowMedia(assets: readonly AnimationMedia[]) {
  const media = new Map<string, AnimationMedia>()
  const sources = assets.map((asset, index) => {
    const dataUrl = animationPageUrl + 'original/' + index
    media.set(dataUrl, asset)
    return { id: asset.id, mimeType: asset.mimeType, dataUrl }
  })
  return {
    sources,
    allows: (url: string) => url === animationPageUrl || media.has(url) || url.startsWith('data:'),
    release: () => media.clear(),
    serve(request: Request) {
      const asset = media.get(request.url)
      if (!asset || request.method !== 'GET') return new Response(null, { status: 403 })
      const bytes = asset.bytes, size = bytes.byteLength
      const range = request.headers.get('range')
      const match = range?.match(/^bytes=(\d+)-(\d*)$/u)
      const start = match ? Number(match[1]) : 0
      const end = match?.[2] ? Math.min(size - 1, Number(match[2])) : size - 1
      if ((range !== null && !match) || start > end || start >= size)
        return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + size } })
      // Stream small chunks on demand. A seek never copies the entire movie.
      let cursor = start
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          const next = Math.min(cursor + 256 * 1024, end + 1)
          controller.enqueue(new Uint8Array(bytes.subarray(cursor, next)))
          cursor = next
          if (cursor > end) controller.close()
        },
      })
      return new Response(body, { status: match ? 206 : 200, headers: {
        'Content-Type': asset.mimeType, 'Content-Length': String(end - start + 1),
        'Accept-Ranges': 'bytes', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store',
        ...(match ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}),
      } })
    },
  }
}
