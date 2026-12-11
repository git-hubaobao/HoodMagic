import { describe, expect, it } from 'vitest'
import type { CreativeRecord } from '../../shared/creative/contracts'
import { creativeContextArray, creativeContextPage } from './CreativeModelContext'

const work=(index=0):CreativeRecord=>({id:`work-${String(index).padStart(2,'0')}`,kind:'work',projectId:'project-exact',revision:17,createdAt:'2026-11-07T00:00:00.000Z',updatedAt:'2026-11-07T00:00:00.000Z',value:{id:`work-${String(index).padStart(2,'0')}`,sessionId:'session-exact',state:'succeeded',objective:'完整长正文。'.repeat(10000),dependsOn:['dependency-exact'],targetRefs:['target-exact'],readVersions:{'target-exact':4},deliveries:[{operationId:'operation-exact',state:'completed',phase:'completed',targetRefs:[{kind:'task',id:'target-exact',revision:4,workspaceItemId:'workspace-exact',unboundedBody:'MUST_NOT_REACH_MODEL'.repeat(10000)}],artifacts:[{kind:'library_entry',id:'original-exact',revision:3}],result:{body:'MUST_NOT_REACH_MODEL'.repeat(10000)}}]}})

describe('bounded model identity context',()=>{
  it('preserves exact work state, operation and delivery references while making omitted long fields explicit',()=>{
    const page=creativeContextPage('work',[work()]),record=page.items[0]!,value=record.value
    expect(record).toMatchObject({id:'work-00',projectId:'project-exact',revision:17})
    expect(value).toMatchObject({state:'succeeded',deliveryCount:1,dependsOn:['dependency-exact'],targetRefs:['target-exact'],abbreviatedFields:expect.arrayContaining(['objective','deliveries','readVersions']),fullTextTool:'project_context_read'})
    expect((value.deliveries as Record<string,unknown>[])[0]).toMatchObject({operationId:'operation-exact',state:'completed',targetRefs:[{kind:'task',id:'target-exact',revision:4,workspaceItemId:'workspace-exact'}],artifacts:[{kind:'library_entry',id:'original-exact',revision:3}]})
    expect(JSON.stringify(page)).not.toContain('MUST_NOT_REACH_MODEL')
    expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThan(7000)
  })
  it('omits over-budget identities explicitly instead of shortening them into other IDs',()=>{
    const source=work(),exactId='identity-'.repeat(200)
    const page=creativeContextPage('work',[{...source,value:{...source.value,targetRefs:[exactId]}}])
    expect(page.items[0]!.value).toMatchObject({targetRefs:[],targetRefsCount:1,abbreviatedFields:expect.arrayContaining(['targetRefs'])})
    expect(creativeContextArray(['exact-first',exactId,'exact-last'],6,100)).toEqual(['exact-first'])
  })
  it('pages large delivery-bearing work histories with explicit cursors and no missing or duplicate work IDs',()=>{
    const records=Array.from({length:27},(_,i)=>work(i)),ids:string[]=[];let afterId:string|undefined
    do{const page=creativeContextPage('work',records,{...(afterId?{afterId}:{}),limit:25});expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThan(7000);expect(page.total).toBe(27);ids.push(...page.items.map(record=>record.id));afterId=page.nextAfterId}while(afterId)
    expect(ids).toEqual(records.map(record=>record.id));expect(new Set(ids).size).toBe(27)
  })
})
