import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import type { CreativeCommit } from '../../shared/creative/contracts'
import { openGenerationDatabase } from '../features/generation/sqlite/SqliteGenerationSchema'
import { creativeFingerprint, SqliteCreativeStore } from './CreativeStore'

const SAMPLE_COUNT = 40
const MESSAGE_COUNT = 1000
const projectId = 'sqlite-bench-project'
const sessionId = 'sqlite-bench-session'
const makeStats = (values: readonly number[]) => {
  const sorted = [...values].sort((a,b)=>a-b)
  return { samples:sorted.length, p50:sorted[Math.ceil(sorted.length*.5)-1], p95:sorted[Math.ceil(sorted.length*.95)-1], max:sorted.at(-1) }
}

/**
 * Explicit opt-in only. Never accepts a database path. Reuses real migration
 * setup, transaction mode and statement implementation with an owned fixture.
 */
describe.runIf(process.env.HOODMAGIC_MEASURE_CREATIVE_SQLITE === '1')('isolated Creative SQLite transaction benchmark',()=>{
  it.each([{bodyRepeats:12,label:'short messages'},{bodyRepeats:311,label:'approximate 1.39 MB Electron fixture'}])('separates writes and reads with $label',async({bodyRepeats,label})=>{
    expect(process.platform).toBe('win32')
    const root=resolve(process.cwd(),'../..')
    const tmp=join(root,'tmp','creative-workbench-performance')
    await mkdir(tmp,{recursive:true})
    const fresh=await mkdtemp(join(tmp,'sqlite-'))
    const database=join(fresh,'fixture.sqlite')
    const output=join(root,'output','creative-workbench-performance')
    await mkdir(output,{recursive:true})
    const db=new DatabaseSync(database)
    const now=()=>new Date().toISOString()
    const messages=Array.from({length:MESSAGE_COUNT},(_,n)=>({ id:'message-'+n, turnId:'turn-'+Math.floor(n/2), role:n%2?'assistant':'user', text:'Offline synthetic creative history line '+n+' · '.repeat(bodyRepeats), createdAt:'2026-11-21T00:00:00.000Z' }))
    const session={title:'SQLite benchmark',role:'primary',workspaceId:'sqlite-bench-workspace',messages,draft:''}
    const writes={small:[] as number[],history:[] as number[]}, rawCommits={small:[] as number[],history:[] as number[]}, reads:number[]=[], reopened:number[]=[]
    let journalMode: object | undefined, synchronous: object | undefined
    try {
      openGenerationDatabase(db)
      journalMode=db.prepare('PRAGMA journal_mode').get()
      synchronous=db.prepare('PRAGMA synchronous').get()
      const store=new SqliteCreativeStore(db,now)
      const commit=(input:CreativeCommit)=>{
        const begin=performance.now()
        db.exec('BEGIN IMMEDIATE')
        try{
          store.commit(input)
          const beforeCommit=performance.now()
          db.exec('COMMIT')
          const end=performance.now()
          return { transactionMs:end-begin, commitOnlyMs:end-beforeCommit }
        }catch(error){
          db.exec('ROLLBACK')
          throw error
        }
      }
      const seed:CreativeCommit={operationId:'fixture-seed',fingerprint:creativeFingerprint('fixture-seed'),mutations:[
        {kind:'project',id:projectId,expectedRevision:0,value:{title:'SQLite benchmark',creationMode:'mixed',lifecycle:'active'}},
        {kind:'session',id:sessionId,projectId,expectedRevision:0,value:session},
      ],result:{ok:true}}
      commit(seed)
      for(let i=1;i<=SAMPLE_COUNT;i++){
        const smallOperationId='small-'+i, historyOperationId='history-'+i
        const small=commit({operationId:smallOperationId,fingerprint:creativeFingerprint(smallOperationId),
          mutations:[{kind:'operation',id:'sqlite-bench-work',projectId,expectedRevision:i-1,value:{phase:'completed',sessionId,ordinal:i}}],
          event:{projectId,sessionId,type:'benchmark_fixture',data:{ordinal:i}},result:{ordinal:i}})
        writes.small.push(small.transactionMs);rawCommits.small.push(small.commitOnlyMs)
        const patch={...session,draft:'Synthetic draft '+i}
        const large=commit({operationId:historyOperationId,fingerprint:creativeFingerprint(historyOperationId),
          mutations:[{kind:'session',id:sessionId,projectId,expectedRevision:i,value:patch}],
          event:{projectId,sessionId,type:'conversation_projection',data:{ordinal:i}},result:{ordinal:i}})
        writes.history.push(large.transactionMs);rawCommits.history.push(large.commitOnlyMs)
        const begin=performance.now(), read=store.get({kind:'session',id:sessionId})
        reads.push(performance.now()-begin)
        expect(read).toMatchObject({revision:i+1,value:{draft:patch.draft}})
      }
      const last=store.get({kind:'session',id:sessionId})
      expect(last?.value.messages).toHaveLength(MESSAGE_COUNT)
      expect(store.events({projectId,sessionId})).toHaveLength(2*SAMPLE_COUNT)
      expect(store.receipt({operationId:'history-'+SAMPLE_COUNT})).toEqual({result:{ordinal:SAMPLE_COUNT}})
    }finally {db.close()}
    const reopenedSampleCount=10
    let storedBytes=0
    for(let i=0;i<reopenedSampleCount;i++){
      const begin=performance.now(), next=new DatabaseSync(database,{readOnly:true})
      try{
        const store=new SqliteCreativeStore(next,now), read=store.get({kind:'session',id:sessionId})
        reopened.push(performance.now()-begin)
        expect(read?.revision).toBe(SAMPLE_COUNT+1)
        expect(read?.value.messages).toHaveLength(MESSAGE_COUNT)
        storedBytes=Number(next.prepare('SELECT length(CAST(value_json AS BLOB)) AS bytes FROM creative_session WHERE id=?').get(sessionId)?.bytes)
      }finally {next.close()}
    }
    const report={status:'Passed', fixture:{label, messages:MESSAGE_COUNT, storedSessionJsonBytes:storedBytes},
      writeTransactionMs:{small:makeStats(writes.small), fullHistory:makeStats(writes.history)},
      sqlCommitOnlyMs:{small:makeStats(rawCommits.small), fullHistory:makeStats(rawCommits.history)},
      readWarmMs:makeStats(reads), openReadOnlyAndReadMs:makeStats(reopened), journalMode,synchronous,
      boundary:'Synthetic temporary Windows database; production migration setup and SqliteCreativeStore statements under BEGIN IMMEDIATE/COMMIT. No IPC, concurrent load, provider or user database. SQLite handle reopened, OS caches not flushed; not cold Electron launch. Payload/persistence timing includes receipt and event storage.'}
    const filename=join(output,basename(fresh)+'.json')
    await writeFile(filename,JSON.stringify(report,null,2),'utf8')
    console.log(JSON.stringify({filename,...report}))
  },30000)
})
