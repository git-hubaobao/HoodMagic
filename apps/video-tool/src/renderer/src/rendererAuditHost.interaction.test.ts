import { EventEmitter } from 'node:events'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { runInNewContext } from 'node:vm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runElectronRendererAudit } from '../../test-support/runElectronRendererAudit'

const main = readFileSync(new URL('../../test-support/electronRendererAuditMain.cjs', import.meta.url), 'utf8')
const FRAME_DEADLINE_MS = 8000
type AuditHandler = (event: unknown, token: string, value: unknown) => Promise<unknown>

// Execute the actual test-only Main. Its renderer RAF queue is deliberately
// paused; advancing the Main clock must reject, never manufacture a frame.
async function host(graphics: 'software' | 'warp' | 'warp-offscreen' = 'warp') {
  const token = '00000000-0000-4000-8000-000000000000'
  const output = path.resolve('output/renderer-audits/host-deadline')
  const config = { token, profile: path.resolve('tmp/renderer-tests/host-deadline/profile'), output,
    url: 'http://127.0.0.1:12345/__owned-audit', width: 1264, height: 781, zoom: 1, graphics }
  const handlers = new Map<string, AuditHandler>()
  const frames: (() => void)[] = []
  const presentations: ((image: unknown, dirtyRect: unknown) => void)[] = []
  const state = { visible: false, focused: false, contentsFocused: false, destroyed: false }
  const image = { isEmpty: () => false, toPNG: () => Buffer.from('owned-image'), getSize: () => ({ width: 1264, height: 781 }) }
  const write = vi.fn()
  const contents = Object.assign(new EventEmitter(), {
    mainFrame: {}, session: { webRequest: { onBeforeRequest: vi.fn() } },
    setZoomFactor: vi.fn(), setWindowOpenHandler: vi.fn(), sendInputEvent: vi.fn(), invalidate: vi.fn(),
    focus: () => { state.contentsFocused = true }, isFocused: () => state.contentsFocused,
    isDestroyed: () => state.destroyed, capturePage: vi.fn(async () => image),
    beginFrameSubscription: vi.fn((callback: (image: unknown, dirtyRect: unknown) => void) => { presentations.push(callback) }),
    endFrameSubscription: vi.fn(),
    executeJavaScript: vi.fn(async (source: string) => runInNewContext(source, {
      requestAnimationFrame: (callback: () => void) => { frames.push(callback); return frames.length },
    })),
  })
  let loaded!: () => void, failed!: (error: Error) => void
  const loading = new Promise<void>((resolve, reject) => { loaded = resolve; failed = reject })
  const app = { setPath: vi.fn(), commandLine: { appendSwitch: vi.fn() }, disableHardwareAcceleration: vi.fn(),
    whenReady: async () => {}, on: vi.fn(), quit: vi.fn(), exit: vi.fn(() => failed(new Error('Owned Main failed before loading.'))) }
  class BrowserWindow {
    webContents = contents
    isDestroyed() { return state.destroyed }
    isVisible() { return state.visible }
    isFocused() { return state.focused }
    isMinimized() { return false }
    focus() { state.focused = true }
    showInactive() { state.visible = true }
    setContentSize = vi.fn()
    async loadURL() { loaded() }
    destroy() { state.destroyed = true }
  }
  runInNewContext(main, {
    require: (id: string) => {
      if (id === 'electron') return { app, BrowserWindow, ipcMain: { on: vi.fn(), handle: (name: string, handler: AuditHandler) => { handlers.set(name, handler) } },
        protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() } }
      if (id === 'node:fs') return { readFileSync: () => JSON.stringify(config), readdirSync: () => [], writeFileSync: write }
      if (id === 'node:path') return path
      if (id === 'sharp') return () => ({ png: () => ({ toBuffer: async () => Buffer.from('fixture') }) })
      throw new Error(`Unexpected owned Main dependency: ${id}`)
    },
    process: { platform: 'win32', argv: ['electron', 'owned-audit.cjs', 'configuration.json'], on: vi.fn() },
    __dirname: path.resolve('apps/video-tool/src/test-support'), Buffer, console, URL, Date, setTimeout, clearTimeout, setImmediate,
  })
  await loading
  expect(write).not.toHaveBeenCalled()
  const invoke = (name: string, value: unknown) => {
    const handler = handlers.get(`hoodmagic-test:${name}`)
    if (!handler) throw new Error(`Missing audit handler: ${name}`)
    return handler({ sender: contents, senderFrame: contents.mainFrame }, token, value)
  }
  const drainFrames = () => { while (frames.length) frames.shift()?.() }
  const present = (index = presentations.length - 1, nextImage: unknown = image) => presentations[index]?.(nextImage, { x: 0, y: 0, width: 1264, height: 781 })
  return { invoke, frames, drainFrames, contents, write, output, image, app, presentations, present }
}

describe('owned audit Main frame deadlines', () => {
  afterEach(() => { vi.useRealTimers() })
  it.each([
    ['viewport', { width: 980, height: 640, zoom: 1 }, 'viewport:frames'],
    ['input', { type: 'mouseMove', x: 12, y: 12 }, 'input:mouseMove:frames'],
    ['input', { type: 'mouseDown', x: 12, y: 12, button: 'left' }, 'input:mouseDown:frames'],
    ['input', { type: 'mouseWheel', x: 12, y: 12, deltaY: 20 }, 'input:mouseWheel:frames'],
    ['input', { type: 'keyDown', keyCode: 'Escape' }, 'input:keyDown:frames'],
    ['capture', 'failure', 'capture:failure:frames'],
  ])('rejects paused RAF for %s (%s) without reporting a successful frame', async (method, input, stage) => {
    vi.useFakeTimers()
    const f = await host()
    const outcome = { status: 'pending', error: '' }
    void f.invoke(String(method), input).then(() => { outcome.status = 'resolved' }, (error: unknown) => {
      outcome.status = 'rejected'; outcome.error = String(error)
    })
    await vi.advanceTimersByTimeAsync(FRAME_DEADLINE_MS - 1)
    expect(outcome.status).toBe('pending')
    await vi.advanceTimersByTimeAsync(1)
    expect(outcome.status).toBe('rejected')
    expect(outcome.error).toContain(`stage=${stage}`)
    expect(outcome.error).toMatch(/nativeVisible=true.*nativeFocused=(?:true|false).*webContentsFocused=(?:true|false)/u)
    expect(f.write).not.toHaveBeenCalled()
    expect(f.contents.capturePage).not.toHaveBeenCalled()
    f.drainFrames()
    await vi.advanceTimersByTimeAsync(0)
    expect(outcome.status).toBe('rejected')
    expect(f.write).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })
  it.each(['warp', 'software'] as const)('includes frame draining in the entire capture deadline and releases listeners (%s)', async graphics => {
    vi.useFakeTimers()
    const f = await host(graphics)
    f.contents.capturePage.mockImplementation(async () => new Promise<never>(() => {}))
    const outcome = { status: 'pending', error: '' }
    void f.invoke('capture', 'baseline').then(() => { outcome.status = 'resolved' }, (error: unknown) => {
      outcome.status = 'rejected'; outcome.error = String(error)
    })
    await vi.advanceTimersByTimeAsync(6000)
    f.drainFrames()
    await vi.advanceTimersByTimeAsync(0)
    if (graphics === 'software') expect(f.contents.listenerCount('paint')).toBe(1)
    else {
      expect(f.contents.capturePage).not.toHaveBeenCalled()
      f.present()
      await vi.advanceTimersByTimeAsync(0)
      expect(f.contents.capturePage).toHaveBeenCalledTimes(1)
    }
    await vi.advanceTimersByTimeAsync(1999)
    expect(outcome.status).toBe('pending')
    await vi.advanceTimersByTimeAsync(1)
    expect(outcome.status).toBe('rejected')
    expect(outcome.error).toContain(`stage=capture:baseline:${graphics === 'warp' ? 'capturePage' : 'paint'}`)
    expect(f.write).not.toHaveBeenCalled()
    expect(f.contents.listenerCount('paint')).toBe(0)
    f.contents.emit('paint', {}, {}, f.image)
    expect(f.write).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })
  it.each(['warp', 'software'] as const)('still captures genuine ready frames and clears the deadline (%s)', async graphics => {
    vi.useFakeTimers()
    const f = await host(graphics), pending = f.invoke('capture', 'ready')
    await vi.advanceTimersByTimeAsync(0)
    f.drainFrames()
    await vi.advanceTimersByTimeAsync(0)
    if (graphics === 'software') f.contents.emit('paint', {}, {}, f.image)
    else f.present()
    expect(await pending).toEqual({ name: 'ready.png', width: 1264, height: 781 })
    expect(f.write).toHaveBeenCalledWith(path.join(f.output, 'ready.png'), Buffer.from('owned-image'), { flag: 'wx' })
    expect(f.contents.listenerCount('paint')).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })
  it('requires a post-RAF presentation within the original viewport deadline and ignores empty frames', async () => {
    vi.useFakeTimers()
    const f = await host(), outcome = { status: 'pending', error: '' }
    void f.invoke('viewport', { width: 980, height: 640, zoom: 1 }).then(
      () => { outcome.status = 'resolved' },
      error => { outcome.status = 'rejected'; outcome.error = String(error) },
    )
    expect(f.contents.beginFrameSubscription).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(6000)
    f.drainFrames()
    await vi.advanceTimersByTimeAsync(0)
    expect(f.contents.beginFrameSubscription).toHaveBeenCalledTimes(1)
    expect(f.contents.invalidate).toHaveBeenCalledTimes(1)
    f.present(0, { isEmpty: () => true })
    await vi.advanceTimersByTimeAsync(1999)
    expect(outcome.status).toBe('pending')
    await vi.advanceTimersByTimeAsync(1)
    expect(outcome.status).toBe('rejected')
    expect(outcome.error).toContain('stage=viewport:presentation')
    expect(f.contents.endFrameSubscription).toHaveBeenCalledTimes(1)
    f.present(0)
    await vi.advanceTimersByTimeAsync(0)
    expect(outcome.status).toBe('rejected')
    expect(f.write).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })
  it('does not send the first native pointer until a genuine presentation arrives', async () => {
    vi.useFakeTimers()
    const f = await host(), input = { type: 'mouseDown', x: 12, y: 12, button: 'right' }
    const pending = f.invoke('input', input)
    await vi.advanceTimersByTimeAsync(0)
    f.drainFrames()
    await vi.advanceTimersByTimeAsync(0)
    expect(f.contents.sendInputEvent).not.toHaveBeenCalled()
    f.present()
    await vi.advanceTimersByTimeAsync(0)
    expect(f.contents.sendInputEvent).toHaveBeenCalledWith({ ...input, clickCount: 1 })
    f.drainFrames()
    await pending
    expect(f.contents.endFrameSubscription).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })
  it('keeps a shared presentation subscription alive when only one concurrent caller expires', async () => {
    vi.useFakeTimers()
    const f = await host(), viewport = { status: 'pending' }
    void f.invoke('viewport', { width: 980, height: 640, zoom: 1 }).then(
      () => { viewport.status = 'resolved' }, () => { viewport.status = 'rejected' },
    )
    await vi.advanceTimersByTimeAsync(0)
    f.drainFrames()
    await vi.advanceTimersByTimeAsync(1000)
    const capture = f.invoke('capture', 'concurrent')
    await vi.advanceTimersByTimeAsync(0)
    f.drainFrames()
    await vi.advanceTimersByTimeAsync(0)
    expect(f.contents.beginFrameSubscription).toHaveBeenCalledTimes(1)
    expect(f.contents.invalidate).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(7000)
    expect(viewport.status).toBe('rejected')
    expect(f.contents.endFrameSubscription).not.toHaveBeenCalled()
    f.present()
    expect(await capture).toEqual({ name: 'concurrent.png', width: 1264, height: 781 })
    expect(f.contents.endFrameSubscription).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })
  it('never lets a callback from an ended subscription release a later caller', async () => {
    vi.useFakeTimers()
    const f = await host(), first = f.invoke('viewport', { width: 980, height: 640, zoom: 1 })
    const rejected = expect(first).rejects.toThrow('stage=viewport:presentation')
    await vi.advanceTimersByTimeAsync(0)
    f.drainFrames()
    await vi.advanceTimersByTimeAsync(FRAME_DEADLINE_MS)
    await rejected
    const outcome = { status: 'pending' }
    const second = f.invoke('viewport', { width: 980, height: 640, zoom: 1 }).then(() => { outcome.status = 'resolved' })
    await vi.advanceTimersByTimeAsync(0)
    f.drainFrames()
    await vi.advanceTimersByTimeAsync(0)
    expect(f.contents.beginFrameSubscription).toHaveBeenCalledTimes(2)
    f.present(0)
    await vi.advanceTimersByTimeAsync(0)
    expect(outcome.status).toBe('pending')
    f.present(1)
    await second
    expect(outcome.status).toBe('resolved')
    expect(f.contents.endFrameSubscription).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
  })
  it.each(['beginFrameSubscription', 'invalidate'] as const)('preserves presentation failures and cleans up (%s)', async method => {
    vi.useFakeTimers()
    const f = await host(), original = new Error('original-presentation-error')
    f.contents[method].mockImplementationOnce(() => { throw original })
    f.contents.endFrameSubscription.mockImplementationOnce(() => { throw new Error('cleanup-error') })
    const pending = f.invoke('viewport', { width: 980, height: 640, zoom: 1 })
    const rejected = expect(pending).rejects.toBe(original)
    await vi.advanceTimersByTimeAsync(0)
    f.drainFrames()
    await vi.advanceTimersByTimeAsync(0)
    await rejected
    expect(f.contents.endFrameSubscription).toHaveBeenCalledTimes(1)
    expect(f.write).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each(['software', 'warp-offscreen'] as const)('waits for genuine first offscreen input paint even after viewport (%s)', async graphics => {
    vi.useFakeTimers()
    const f = await host(graphics), input = { type: 'mouseDown', x: 12, y: 12, button: 'left' }
    const viewport = f.invoke('viewport', { width: 980, height: 640, zoom: 1 })
    await vi.advanceTimersByTimeAsync(0)
    f.drainFrames()
    await viewport
    const pending = f.invoke('input', input)
    await vi.advanceTimersByTimeAsync(0)
    f.drainFrames()
    await vi.advanceTimersByTimeAsync(0)
    expect(f.contents.sendInputEvent).not.toHaveBeenCalled()
    expect(f.contents.listenerCount('paint')).toBe(1)
    expect(f.contents.beginFrameSubscription).not.toHaveBeenCalled()
    f.contents.emit('paint', {}, {}, { isEmpty: () => true })
    await vi.advanceTimersByTimeAsync(0)
    expect(f.contents.sendInputEvent).not.toHaveBeenCalled()
    f.contents.emit('paint', {}, {}, f.image)
    await vi.advanceTimersByTimeAsync(0)
    expect(f.contents.sendInputEvent).toHaveBeenCalledWith({ ...input, clickCount: 1 })
    f.drainFrames()
    await pending
    expect(f.contents.listenerCount('paint')).toBe(0)
    const up = f.invoke('input', { ...input, type: 'mouseUp' })
    await vi.advanceTimersByTimeAsync(0)
    expect(f.contents.listenerCount('paint')).toBe(0)
    f.drainFrames()
    await up
    expect(f.contents.sendInputEvent).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
  })
  it.each(['software', 'warp-offscreen'] as const)('bounds first offscreen paint by the original 8s and ignores late receipts (%s)', async graphics => {
    vi.useFakeTimers()
    const f = await host(graphics), outcome = { status: 'pending', error: '' }
    void f.invoke('input', { type: 'mouseMove', x: 12, y: 12 }).then(
      () => { outcome.status = 'resolved' },
      error => { outcome.status = 'rejected'; outcome.error = String(error) },
    )
    await vi.advanceTimersByTimeAsync(6000)
    f.drainFrames()
    await vi.advanceTimersByTimeAsync(0)
    const expired = f.contents.listeners('paint')[0]!
    f.contents.emit('paint', {}, {}, { isEmpty: () => true })
    await vi.advanceTimersByTimeAsync(1999)
    expect(outcome.status).toBe('pending')
    await vi.advanceTimersByTimeAsync(1)
    expect(outcome.status).toBe('rejected')
    expect(outcome.error).toContain('stage=input:mouseMove:presentation')
    expect(f.contents.sendInputEvent).not.toHaveBeenCalled()
    expect(f.contents.listenerCount('paint')).toBe(0)
    const pending = f.invoke('input', { type: 'mouseMove', x: 12, y: 12 })
    await vi.advanceTimersByTimeAsync(0)
    f.drainFrames()
    await vi.advanceTimersByTimeAsync(0)
    expired({}, {}, f.image)
    await vi.advanceTimersByTimeAsync(0)
    expect(f.contents.sendInputEvent).not.toHaveBeenCalled()
    f.contents.emit('paint', {}, {}, f.image)
    await vi.advanceTimersByTimeAsync(0)
    f.drainFrames()
    await pending
    expect(f.contents.sendInputEvent).toHaveBeenCalledTimes(1)
    expect(f.contents.listenerCount('paint')).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })
  it.each(['software', 'warp-offscreen'] as const)('cleans only the expired offscreen input listener while another caller waits (%s)', async graphics => {
    vi.useFakeTimers()
    const f = await host(graphics), first = { status: 'pending' }
    void f.invoke('input', { type: 'mouseMove', x: 12, y: 12 }).then(
      () => { first.status = 'resolved' }, () => { first.status = 'rejected' },
    )
    await vi.advanceTimersByTimeAsync(0)
    f.drainFrames()
    await vi.advanceTimersByTimeAsync(1000)
    const second = f.invoke('input', { type: 'mouseMove', x: 24, y: 24 })
    await vi.advanceTimersByTimeAsync(0)
    f.drainFrames()
    await vi.advanceTimersByTimeAsync(0)
    expect(f.contents.listenerCount('paint')).toBe(2)
    await vi.advanceTimersByTimeAsync(7000)
    expect(first.status).toBe('rejected')
    expect(f.contents.listenerCount('paint')).toBe(1)
    expect(f.contents.sendInputEvent).not.toHaveBeenCalled()
    f.contents.emit('paint', {}, {}, f.image)
    await vi.advanceTimersByTimeAsync(0)
    f.drainFrames()
    await second
    expect(f.contents.sendInputEvent).toHaveBeenCalledTimes(1)
    expect(f.contents.sendInputEvent).toHaveBeenCalledWith({ type: 'mouseMove', x: 24, y: 24 })
    expect(f.contents.listenerCount('paint')).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })
  it.each(['software', 'warp-offscreen'] as const)('preserves first offscreen invalidation errors and releases its listener (%s)', async graphics => {
    vi.useFakeTimers()
    const f = await host(graphics), original = new Error('original-offscreen-invalidation-error')
    f.contents.invalidate.mockImplementationOnce(() => { throw original })
    const pending = f.invoke('input', { type: 'mouseMove', x: 12, y: 12 })
    const rejected = expect(pending).rejects.toBe(original)
    await vi.advanceTimersByTimeAsync(0)
    f.drainFrames()
    await vi.advanceTimersByTimeAsync(0)
    await rejected
    expect(f.contents.sendInputEvent).not.toHaveBeenCalled()
    expect(f.contents.listenerCount('paint')).toBe(0)
    expect(f.write).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('preserves an original capture failure and still accepts its failure report', async () => {
    vi.useFakeTimers()
    const f = await host(), original = new Error('original-native-capture-error')
    f.contents.capturePage.mockRejectedValueOnce(original)
    const pending = f.invoke('capture', 'failure')
    const rejected = expect(pending).rejects.toBe(original)
    await vi.advanceTimersByTimeAsync(0)
    f.drainFrames()
    await vi.advanceTimersByTimeAsync(0)
    f.present()
    await vi.advanceTimersByTimeAsync(0)
    await rejected
    expect(f.write).not.toHaveBeenCalled()
    expect(await f.invoke('report', { ok: false, error: original.message })).toBe(true)
    expect(f.write).toHaveBeenCalledWith(path.join(f.output, 'result.json'), expect.stringContaining(original.message), { flag: 'wx' })
    expect(f.app.exit).not.toHaveBeenCalled()
  })
})

// A visible but inactive WARP window needs compositor/hit-test readiness, not
// merely RAF or document.hasFocus(). Pixel validation catches a blank capture
// even if a future host regression still resolves a non-empty NativeImage.
const presentedModule = `
import {auditBridge,assertAudit as check,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
document.body.style.cssText='margin:0;background:#121212';
const target=document.createElement('button');target.id='presentation-target';target.textContent='Native target';
target.style.cssText='position:fixed;left:20px;top:20px;width:100px;height:50px;border:0;background:rgb(20,180,90);color:#000;transition:none';
document.body.append(target);
let clicks=0,contexts=0;
target.addEventListener('click',event=>{check(event.isTrusted,'Click was not native');clicks++});
target.addEventListener('contextmenu',event=>{event.preventDefault();check(event.isTrusted,'Context menu was not native');contexts++});
const pointer=async(button,zoom)=>{const box=target.getBoundingClientRect();for(const type of ['mouseDown','mouseUp'])await auditBridge().input({type,button,x:(box.x+box.width/2)*zoom,y:(box.y+box.height/2)*zoom})};
runRendererAudit(async()=>{
 await pointer('left',1);
 check(clicks===1,'First native click was lost before any viewport request');
 for(const zoom of [1,1.25,1.5]){
  await auditBridge().viewport({width:640,height:480,zoom});
  await pointer('left',zoom);await pointer('right',zoom);
 }
 check(clicks===4&&contexts===3,'Native input was lost after viewport/zoom');
 await auditBridge().capture('presentation-ready');
 return{clicks,contexts};
});
`

describe('owned Electron host presented input regression', () => {
  it.each(['warp', 'software', 'warp-offscreen'] as const)('delivers the first trusted click, resizes/zooms, and captures actual pixels (%s)', async graphics => {
    const { result, directory } = await runElectronRendererAudit<{ clicks: number; contexts: number }>({
      label: `audit-host-presented-input-${graphics}`, module: presentedModule, graphics, width: 640, height: 480,
    })
    expect(result).toEqual({ clicks: 4, contexts: 3 })
    const projectRoot = path.resolve(import.meta.dirname, '../../../../..')
    const evidence = path.join(projectRoot, directory)
    const events = readFileSync(path.join(evidence, 'diagnostic.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line) as {
      event: string; details: { presentationSequence?: number; trusted?: boolean; type?: string; target?: { id?: string } }
    })
    const received = events.filter(event => event.event === 'input:received' && event.details.trusted)
    expect(received.filter(event => event.details.type === 'click')).toHaveLength(4)
    expect(received.filter(event => event.details.type === 'contextmenu')).toHaveLength(3)
    expect(received.every(event => event.details.target?.id === 'presentation-target' && Number(event.details.presentationSequence) > 0)).toBe(true)
    const sharp = (await import('sharp')).default
    const pixel = await sharp(path.join(evidence, 'presentation-ready.png')).extract({ left: 40, top: 40, width: 1, height: 1 }).removeAlpha().raw().toBuffer()
    expect([...pixel]).toEqual([20, 180, 90])
  }, 30_000)
})

// No product App/Main is imported. One hidden test-owned Electron page pauses
// actual window.requestAnimationFrame while Main's wall clock continues.
const pausedModule = `
import {auditBridge} from '/src/test-support/rendererAuditClient.ts';
const check=(condition,message)=>{if(!condition)throw new Error(message)},bridge=auditBridge();
let requestedFrames=0;
window.requestAnimationFrame=()=>{requestedFrames++;return requestedFrames};
const rejection=async(stage,operation)=>{
 let timer;
 try{
  const error=await Promise.race([operation().then(()=>{throw new Error('Paused RAF unexpectedly resolved: '+stage)},error=>String(error)),
   new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Main deadline did not reject: '+stage)),12000)})]);
  check(error.includes('stage='+stage),'Wrong readiness stage: '+error);
  check(/nativeVisible=(true|false)/.test(error)&&/nativeFocused=(true|false)/.test(error)&&/webContentsFocused=(true|false)/.test(error),'Missing native readiness state: '+error);
  return{stage,error};
 }finally{clearTimeout(timer)}
};
const original=new Error('original-scenario-failure-before-capture');
const retainFailure=async()=>{
 try{throw original}catch(error){
  const capture=await rejection('capture:failure:frames',()=>bridge.capture('failure'));
  check(error===original,'Failure capture replaced the original scenario error');
  return{originalFailure:error.message,capture};
 }
};
Promise.all([
 rejection('viewport:frames',()=>bridge.viewport({width:980,height:640,zoom:1})),
 rejection('input:mouseMove:frames',()=>bridge.input({type:'mouseMove',x:12,y:12})),
 rejection('input:mouseWheel:frames',()=>bridge.input({type:'mouseWheel',x:12,y:12,deltaY:20})),
 rejection('input:keyDown:frames',()=>bridge.input({type:'keyDown',keyCode:'Escape'})),
 retainFailure(),
]).then(async results=>{
 check(requestedFrames>0,'No actual renderer frames were requested');
 await bridge.report({ok:true,result:{pausedFrames:true,requestedFrames,rejectedStages:results.slice(0,4).map(item=>item.stage),readinessErrors:results.slice(0,4).map(item=>item.error),originalFailure:results[4].originalFailure,captureRejected:true,captureError:results[4].capture.error}});
}).catch(error=>bridge.report({ok:false,error:String(error.stack||error)}));
`

describe('owned Electron host paused-RAF regression', () => {
  it('rejects viewport/input/capture and reports without swallowing the original error or writing a false screenshot', async () => {
    const { result, directory } = await runElectronRendererAudit<{
      pausedFrames: boolean; requestedFrames: number; rejectedStages: string[]; readinessErrors: string[]
      originalFailure: string; captureRejected: boolean; captureError: string
    }>({ label: 'audit-host-paused-raf', module: pausedModule, graphics: 'warp-offscreen', timeoutMs: 25_000 })
    expect(result).toMatchObject({ pausedFrames: true, captureRejected: true, originalFailure: 'original-scenario-failure-before-capture',
      rejectedStages: ['viewport:frames', 'input:mouseMove:frames', 'input:mouseWheel:frames', 'input:keyDown:frames'] })
    expect(result.requestedFrames).toBeGreaterThan(0)
    expect(result.readinessErrors).toHaveLength(4)
    expect(result.captureError).toContain('stage=capture:failure:frames')
    const projectRoot = path.resolve(import.meta.dirname, '../../../../..')
    expect(readdirSync(path.join(projectRoot, directory)).filter(file => file.endsWith('.png'))).toEqual([])
  }, 35_000)
})
