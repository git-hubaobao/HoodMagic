import { describe, expect, it, vi } from 'vitest'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'
import type { WorkbenchLibraryService } from '../library/WorkbenchLibraryService'
import type { VideoToolData } from '@hoodmagic/storage'
import type { ProviderConfigurationV5RuntimeCatalogPublicDto } from '../../media/mediaConfigurationV5Service'
import { WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
const upload = vi.hoisted(()=>vi.fn())
vi.mock('../../videos/videoOperationSourceTransport',()=>({uploadManagedMedia:upload}))
vi.mock('../../features/generation/GenerationCatalogCapabilityResolver',()=>({resolveGenerationCatalogCapabilityForIdentity:()=>({acceptedInputMediaKinds:['image']})}))
import { createStoryboardCanvasReferenceTransport } from './StoryboardCanvasReferenceTransport'
const sha256='a'.repeat(64), contentId=sha256+'.png'
const request={snapshotId:'snapshot',bookId:'book',rowId:'row',contentId,sha256,workflowId:'workflow',nodeId:'node',modelConfigId:'model'}
function fixture() {
  const record={bookId:'book',rowId:'row',contentIds:[contentId],snapshot:{canvasOwner:{workflowId:'workflow',nodeId:'node',modelConfigId:'model'},compiled:{references:[{original:{contentId,sha256,mediaKind:'image',sizeBytes:12}}]}}}
  const managed=vi.fn(async()=>({filePath:'C:/isolated/original.png',content:{sha256,contentKind:'image',sizeBytes:12}}))
  upload.mockReset();upload.mockResolvedValue({url:'https://mock.invalid/accepted',contentHash:sha256,facts:{sizeBytes:12}})
  const resolver=createStoryboardCanvasReferenceTransport({
    store:{workbench:vi.fn(async()=>record)} as unknown as WorkbenchStorePort,
    library:{managed:{resolve:managed}} as unknown as WorkbenchLibraryService,
    storage:{uploadFile:vi.fn()},readData:async()=>({} as VideoToolData),
    catalog:async()=>({mediaModelConfigs:[{id:'model',mediaKind:'video',providerConnectionId:'connection',adapterId:'test',upstreamModel:'test'}],providerConnections:[{id:'connection',providerProfileId:'profile'}]} as unknown as ProviderConfigurationV5RuntimeCatalogPublicDto)
  })
  return {resolver,record,managed}
}
describe('Storyboard execution-only transport authority',()=>{
  it.each([
    ['video_reference_original_unreadable', new WorkbenchInputError('content_missing', 'Private managed content identity')],
    ['video_reference_source_changed', new WorkbenchInputError('content_integrity_failed', 'Private original path')],
    ...['ENOENT', 'EACCES', 'EPERM', 'ENOTDIR', 'EISDIR'].map(code => ['video_reference_original_unreadable', Object.assign(new Error('C:/private/original.png'), { code })] as const),
  ] as const)('closes a known local original failure as %s before any upload', async (code, failure) => {
    const f = fixture()
    f.managed.mockRejectedValueOnce(failure)
    const result = await f.resolver(request).then(value => ({ value }), error => ({ error }))
    expect(result).toMatchObject({ error: { code } })
    expect(JSON.stringify(result)).not.toMatch(/Private|private|C:/u)
    expect(upload).not.toHaveBeenCalled()
  })
  it('preserves unknown failures and a cancellation observed during local original resolution', async () => {
    const f = fixture(), unknown = new Error('Unexpected implementation failure')
    f.managed.mockRejectedValueOnce(unknown)
    await expect(f.resolver(request)).rejects.toBe(unknown)
    const abort = new AbortController(), reason = new Error('Explicit cancellation')
    f.managed.mockImplementationOnce(async () => {
      abort.abort(reason)
      throw Object.assign(new Error('C:/private/original.png'), { code: 'ENOENT' })
    })
    await expect(f.resolver({ ...request, signal: abort.signal })).rejects.toBe(reason)
    expect(upload).not.toHaveBeenCalled()
  })
  it('rejects owner, snapshot and hash substitution before resolving or uploading originals',async()=>{
    const f=fixture()
    await expect(f.resolver({...request,nodeId:'foreign'})).rejects.toMatchObject({code:'storyboard_owner_invalid'})
    await expect(f.resolver({...request,sha256:'b'.repeat(64)})).rejects.toMatchObject({code:'storyboard_reference_missing'})
    expect(f.managed).not.toHaveBeenCalled();expect(upload).not.toHaveBeenCalled()
  })
  it('transports only the exact authorized original and verifies the returned digest',async()=>{
    const f=fixture()
    expect(await f.resolver(request)).toMatchObject({mediaKind:'image',contentIdentity:'sha256:'+sha256})
    expect(upload).toHaveBeenCalledTimes(1)
    upload.mockResolvedValueOnce({contentHash:'b'.repeat(64),facts:{sizeBytes:12}})
    await expect(f.resolver(request)).rejects.toMatchObject({code:'storyboard_reference_missing'})
  })
  it('aborted execution performs no reads or uploads',async()=>{
    const f=fixture()
    await expect(f.resolver({...request,signal:AbortSignal.abort()})).rejects.toThrow()
    expect(f.managed).not.toHaveBeenCalled();expect(upload).not.toHaveBeenCalled()
  })
  it('transports frozen extra Canvas originals under the same exact snapshot authority',async()=>{
    const f=fixture(),original=f.record.snapshot.compiled.references[0]!.original
    Object.assign(f.record.snapshot,{canvasReferences:[{role:'reference_image',original}]})
    f.record.snapshot.compiled.references=[]
    expect(await f.resolver(request)).toMatchObject({mediaKind:'image',contentIdentity:'sha256:'+sha256})
    expect(upload).toHaveBeenCalledTimes(1)
    f.record.contentIds=[]
    await expect(f.resolver(request)).rejects.toMatchObject({code:'storyboard_owner_invalid'})
    expect(upload).toHaveBeenCalledTimes(1)
  })
})
