import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { describe, expect, it } from 'vitest'

import { createWorkflowRuntimeSenderTrustPolicy } from './WorkflowRuntimeSenderTrust'

const topFrame = (url: string, overrides: Partial<{ parent: unknown; destroyed: boolean }> = {}) => ({
  url,
  parent: Object.hasOwn(overrides, 'parent') ? overrides.parent : null,
  isDestroyed: () => overrides.destroyed ?? false,
})

const eventFor = (senderFrame: ReturnType<typeof topFrame>, id = 1, mainFrame = senderFrame) => ({
  sender: { id, mainFrame },
  senderFrame,
})

describe('createWorkflowRuntimeSenderTrustPolicy', () => {
  const packagedRendererPath = resolve('C:/hoodmagic/resources/app.asar/out/renderer/index.html')
  const policy = createWorkflowRuntimeSenderTrustPolicy({
    developmentRendererUrl: 'http://127.0.0.1:5173/',
    packagedRendererPath,
    isApplicationWebContents: (sender) => sender.id === 1,
  })

  it('trusts the configured development origin and its application routes', () => {
    expect(policy(eventFor(topFrame('http://127.0.0.1:5173/')))).toBe(true)
    expect(policy(eventFor(topFrame('http://127.0.0.1:5173/workflow/one?mode=dev')))).toBe(true)
  })

  it('trusts only the exact packaged Renderer file', () => {
    expect(policy(eventFor(topFrame(pathToFileURL(packagedRendererPath).toString())))).toBe(true)
    expect(
      policy(eventFor(topFrame(pathToFileURL(resolve(packagedRendererPath, '..', 'attacker.html')).toString()))),
    ).toBe(false)
    expect(policy(eventFor(topFrame(`${pathToFileURL(packagedRendererPath)}?untrusted=1`)))).toBe(false)
    expect(policy(eventFor(topFrame(`${pathToFileURL(packagedRendererPath)}#untrusted`)))).toBe(false)
  })

  it('rejects foreign origins, subframes, non-owned senders, frame swaps, destroyed frames and malformed URLs', () => {
    expect(policy(eventFor(topFrame('http://localhost:5173/')))).toBe(false)
    expect(policy(eventFor(topFrame('https://127.0.0.1:5173/')))).toBe(false)
    expect(policy(eventFor(topFrame('http://127.0.0.1:5173/', { parent: {} })))).toBe(false)
    expect(policy(eventFor(topFrame('http://127.0.0.1:5173/'), 2))).toBe(false)
    const original = topFrame('http://127.0.0.1:5173/')
    expect(policy(eventFor(original, 1, topFrame('http://127.0.0.1:5173/')))).toBe(false)
    expect(policy(eventFor(topFrame('http://127.0.0.1:5173/', { destroyed: true })))).toBe(false)
    expect(policy(eventFor(topFrame('not a URL')))).toBe(false)
  })

  it('rejects non-HTTP development configuration at composition time', () => {
    expect(() =>
      createWorkflowRuntimeSenderTrustPolicy({
        developmentRendererUrl: 'file:///tmp/renderer.html',
        packagedRendererPath,
        isApplicationWebContents: () => true,
      }),
    ).toThrow(/HTTP or HTTPS/u)
  })
})
