import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AudioResultReceiptStore, type AudioReceiptCipher } from './AudioResultReceiptStore'
const roots: string[] = []
const key = randomBytes(32)
const cipher: AudioReceiptCipher = {
  isEncryptionAvailable: () => true,
  encryptString: value => { const iv=randomBytes(12); const c=createCipheriv('aes-256-gcm',key,iv); const body=Buffer.concat([c.update(value,'utf8'),c.final()]); return Buffer.concat([iv,c.getAuthTag(),body]) },
  decryptString: value => { const c=createDecipheriv('aes-256-gcm',key,value.subarray(0,12)); c.setAuthTag(value.subarray(12,28)); return Buffer.concat([c.update(value.subarray(28)),c.final()]).toString('utf8') },
}
const now = Date.now()
const receipt = () => ({ runId: 'run-1', receivedAt: new Date(now).toISOString(), result: {
  mode: 'remote_audio' as const, url: 'https://fixture.oss-cn-beijing.aliyuncs.com/audio?signature=test-private',
  format: 'mp3' as const, subtitleAvailable: false, expiresAt: now+60_000,
} })
afterEach(async () => { await Promise.all(roots.splice(0).map(root=>rm(root,{recursive:true,force:true}))) })
const fixture = async () => { const root=await mkdtemp(join(resolve(process.cwd(),'../../tmp'),'audio-receipt-')); roots.push(root);return root }
describe('Main-private audio result custody', () => {
  it('encrypts signed locators in SQLite and reads after restart without leaking plaintext', async () => {
    const root=await fixture(); const store=new AudioResultReceiptStore(root,{cipher,now:()=>now})
    store.put(receipt()); store.put({...receipt(), result:{...receipt().result,url:'https://ignored.invalid'}})
    expect(new AudioResultReceiptStore(root,{cipher,now:()=>now}).get('run-1')).toEqual(receipt())
    expect((await readFile(join(root,'audio-result-receipts.sqlite'))).toString()).not.toContain('test-private')
  })
  it('fails closed without OS encryption rather than writing plaintext locators', async () => {
    const root=await fixture(); expect(()=>new AudioResultReceiptStore(root).put(receipt())).toThrow('audio_result_receipt_unavailable')
  })
  it('replaces downloaded bytes durably, allowing saving after the old URL expired', async () => {
    const root=await fixture();const store=new AudioResultReceiptStore(root,{cipher,now:()=>now})
    store.put(receipt()); const result={mode:'immediate' as const,audio:new Uint8Array([1,2,3]),format:'mp3' as const,contentType:'audio/mpeg',subtitleAvailable:false}
    store.replaceResult('run-1',result)
    expect(new AudioResultReceiptStore(root,{now:()=>now+120_000}).get('run-1')?.result).toEqual(result)
    store.complete('run-1'); expect(store.get('run-1')).toBeUndefined()
  })
  it('erases expired locators while retaining expiry classification, and prunes finite retention', async () => {
    const root=await fixture();new AudioResultReceiptStore(root,{cipher,now:()=>now}).put(receipt())
    const expired=new AudioResultReceiptStore(root,{cipher,now:()=>now+120_000})
    expect(expired.get('run-1')?.result).toMatchObject({mode:'remote_audio',url:'',expiresAt:now+60_000})
    const old=new AudioResultReceiptStore(root,{cipher,now:()=>now+8*24*60*60*1000});old.prune();expect(old.get('run-1')).toBeUndefined()
  })
})
