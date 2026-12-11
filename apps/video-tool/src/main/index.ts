import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { protocol } from 'electron'
import { startHoodMagicMainProcess } from './bootstrap/MainProcessComposition'

export { createImageRuntimeLifecycle, recoverImageRuntime } from './images/ImageRuntimeLifecycle'
export { createBeforeQuitHandler } from './workflows/WorkflowRuntimeMainComposition'

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'hoodmagic-image',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
  },
  {
    scheme: 'hoodmagic-workbench',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
  },
  {
    scheme: 'hoodmagic-media',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
  },
])

startHoodMagicMainProcess(dirname(fileURLToPath(import.meta.url)))
