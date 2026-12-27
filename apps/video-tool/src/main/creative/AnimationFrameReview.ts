import sharp from 'sharp'
import type { AnimationApi, AnimationDocument, AnimationPreview } from '../../shared/animation/contracts'
import type { RuntimeToolReceipt } from './runtime/contracts'

type Sample = { pixels: Buffer; width: number; height: number; uniform: boolean }

// Cover the full timeline while reserving two places for authored events.
function reviewFrames(doc: AnimationDocument) {
  const {frameCount,layers,audio} = doc.content
  const last = frameCount - 1
  if (frameCount <= 9) return Array.from({length:frameCount},(_,i)=>i)
  const frames = new Set([0,.1,.28,.5,.72,.9,1].map(t=>Math.round(t*last)))
  const events = new Set<number>()
  for (const layer of layers ?? []) {
    if (!layer.visible) continue
    events.add(layer.startFrame)
    events.add(layer.endFrame)
    for (const keys of Object.values(layer.keyframes)) for (const key of keys) events.add(key.frame)
  }
  for (const track of audio ?? []) events.add(track.startFrame)
  while (frames.size < 9) {
    const sorted = [...frames].sort((a,b)=>a-b)
    let candidate = 0, widest = 0
    for (const frame of events) {
      if (frame<=0 || frame>=last || frames.has(frame)) continue
      const distance = Math.min(...sorted.map(other=>Math.abs(frame-other)))
      if (distance>widest) { candidate=frame; widest=distance }
    }
    if (!widest) {
      for (const [i,right] of sorted.entries()) {
        const left = sorted[i-1] ?? 0
        if (right-left>widest) { widest=right-left; candidate=Math.floor((left+right)/2) }
      }
    }
    frames.add(candidate)
  }
  return [...frames].sort((a,b)=>a-b)
}

function changedPercent(a: Sample, b: Sample) {
  let changed = 0
  for (let i=0;i<a.pixels.length;i+=3) {
    if (Math.abs(a.pixels[i]!-b.pixels[i]!)>12 ||
        Math.abs(a.pixels[i+1]!-b.pixels[i+1]!)>12 ||
        Math.abs(a.pixels[i+2]!-b.pixels[i+2]!)>12) changed++
  }
  return Math.round(10000*changed/(a.width*a.height))/100
}

async function sample(preview: AnimationPreview, size: number): Promise<Sample> {
  if (!/^data:image\/(png|jpeg|webp);base64,/u.test(preview.dataUrl)) throw Error()
  const image = Buffer.from(preview.dataUrl.slice(preview.dataUrl.indexOf(',') + 1), 'base64')
  const { data, info } = await sharp(image, { limitInputPixels: 36_000_000 })
    .resize(size, size, { fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' }).toColourspace('srgb').raw().toBuffer({ resolveWithObject: true })
  const uniform = !data.some((value, i) => Math.abs(value - data[i % 3]!) > 3)
  return { pixels: data, width: info.width, height: info.height, uniform }
}

async function sheet(samples: Sample[]) {
  const { width, height } = samples[0]!
  const columns = Math.ceil(Math.sqrt(samples.length))
  const rows = Math.ceil(samples.length / columns)
  const bytes = await sharp({ create: { width: columns * (width + 2) - 2, height: rows * (height + 2) - 2, channels: 3, background: '#909090' } })
    .composite(samples.map(({ pixels }, i) => ({
      input: pixels, raw: { width, height, channels: 3 as const },
      left: (i % columns) * (width + 2), top: Math.floor(i / columns) * (height + 2),
    }))).jpeg({ quality: 83 }).toBuffer()
  return 'data:image/jpeg;base64,' + bytes.toString('base64')
}

// Only augment the active agent reply. A preview failure after the write must
// never change its journal receipt, spur a duplicate write or invalidate undo.
export async function reviewAnimationFrames(
  api: Pick<AnimationApi, 'preview' | 'get'>, receipt: RuntimeToolReceipt, signal: AbortSignal,
): Promise<RuntimeToolReceipt> {
  const single = receipt.tool === 'animation_preview' ? receipt.result as AnimationPreview : undefined
  const doc = receipt.result as AnimationDocument
  const animationId = single?.animationId ?? doc?.id, revision = doc?.revision
  const last = single ? single.frame : (doc?.content?.frameCount ?? 0) - 1
  if (receipt.state !== 'completed' || !animationId || !Number.isSafeInteger(revision) || !Number.isSafeInteger(last) || last < 0) return receipt
  const frames = single ? [last] : reviewFrames(doc)
  const samples: Sample[] = []
  let sourceHash: string | undefined
  const failed = (code: string, hint: string) => ({ ...receipt,
    animationReview: { animationId, revision, status: 'unverified', code, hint, frame: frames[samples.length] },
  })
  try {
    for (const frame of frames) {
      signal.throwIfAborted()
      const preview = single ?? await api.preview({ animationId, expectedRevision: revision, frame })
      sourceHash ??= preview.sourceHash
      if (!sourceHash || sourceHash !== preview.sourceHash || preview.revision !== revision ||
          preview.animationId !== animationId || preview.frame !== frame) return failed('preview_mismatch', 'Stop and check the latest revision.')
      const pixels = await sample(preview, single ? 960 : 416)
      const first = samples[0]
      if (first && (pixels.width !== first.width || pixels.height !== first.height)) return failed('preview_size_changed', 'Check the composition dimensions.')
      samples.push(pixels)
    }
    const animationContactSheet = await sheet(samples)
    signal.throwIfAborted()
    const current = await api.get(animationId)
    if (current.id !== animationId || current.revision !== revision) return failed('revision_changed', 'Stop. Preserve the newer edit.')
    const uniformFrames = frames.filter((_, i) => samples[i]!.uniform)
    const distinctFrames = samples.filter((s, i) => samples.findIndex(other => s.pixels.equals(other.pixels)) === i).length
    const changes = samples.slice(1).map((sample,i)=>({
      from:frames[i]!, to:frames[i+1]!, changedPercent:changedPercent(samples[i]!,sample),
    }))
    const interiorFlat = uniformFrames.filter(f=>f>0 && f<last)
    const quiet = changes.filter(pair=>pair.changedPercent<0.1)
    const isolatedJump = changes.filter(pair=>pair.changedPercent>75)
    const hints = new Set<number>()
    const warnings = [
      ...(uniformFrames.length === frames.length ? ['All sampled frames are flat colors. Check visibility, timing and framing.'] : []),
      ...(frames.length > 1 && distinctFrames === 1 ? ['No visible change between samples. Check frame-based motion if intended.'] : []),
    ]
    if (interiorFlat.length && uniformFrames.length<frames.length) {
      warnings.push('Flat interior samples. Inspect visibility around these frames unless the fade or cut is intentional.')
      const frame=interiorFlat[0]!
      hints.add(frame-1)
      hints.add(frame+1)
    }
    if (changes.length && quiet.length===changes.length && distinctFrames>1)
      warnings.push('Minimal sampled change. Check action scale and timing against the brief.')
    if (quiet.length && changes.length>=4 && quiet.length>=changes.length/2 && quiet.length<changes.length) {
      warnings.push('Repeated similar poses. Check the longest quiet interval for an intended hold or a stalled action.')
      const gap=quiet.reduce((a,b)=>a.to-a.from>=b.to-b.from?a:b)
      hints.add(Math.floor((gap.from+gap.to)/2))
    }
    if (isolatedJump.length===1 && changes.length>=4 && quiet.length>=changes.length/2) {
      warnings.push('Large change among similar poses. Inspect the transition for an intentional cut or abrupt jump.')
      const gap=isolatedJump[0]!
      hints.add(Math.floor((gap.from+gap.to)/2))
    }
    if (distinctFrames===1 && changes.length) hints.add(Math.floor((frames[1]!+frames[0]!)/2))
    const suggestedFrames=[...hints].filter(frame=>!frames.includes(frame)).slice(0,3)
    return { ...receipt, animationContactSheet, animationReview: {
      animationId, revision, sourceHash, frames, distinctFrames, uniformFrames, changes, suggestedFrames, warnings,
      fps:current.content.fps, frameCount:current.content.frameCount,
      review: 'Check the intended focal point, text readability, cropping, pose and contact, continuity and ending. Use animation_preview on critical unsampled frames. Correct confirmed defects and recheck the saved revision. Intentional holds and cuts are valid.',
      status: warnings.length ? 'check' : 'sampled',
      scope: 'Samples in reading order. Pixel change between samples does not measure speed or prove motion. Sampling cannot establish full playback, audio, visual quality or export success.',
    } }
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code
    if (signal.aborted) return failed('cancelled', 'Stop.')
    if (typeof code === 'string' && /revision|conflict|target_changed/u.test(code)) return failed('revision_changed', 'Stop. Preserve the newer edit.')
    if (typeof code === 'string' && /asset|original/u.test(code)) return failed('asset_unavailable', 'Check managed asset references. Preserve originals and report missing files.')
    return failed(typeof code === 'string' && /^animation_[a-z_]{1,64}$/u.test(code) ? code : 'preview_failed',
      'Check scene imports, component props, frame bounds and asset IDs. Correct confirmed code defects only.')
  }
}
