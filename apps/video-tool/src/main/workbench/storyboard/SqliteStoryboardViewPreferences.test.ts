import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { migrateGenerationDatabase } from '../../features/generation/sqlite/SqliteGenerationSchema'
import { SqliteStoryboardDocuments } from './SqliteStoryboardDocuments'
import type { StoryboardViewPreferences } from '../../../shared/workbench/storyboardContracts'

const databases: DatabaseSync[] = []
afterEach(() => { for (const db of databases.splice(0)) db.close() })
function fixture() {
  const db = new DatabaseSync(':memory:')
  databases.push(db)
  db.exec('PRAGMA foreign_keys=ON')
  const now = '2026-10-17T00:00:00Z'
  // Apply the complete current schema, including document purge receipts. No user store is opened.
  migrateGenerationDatabase(db, now)
  const book = db.prepare('INSERT INTO storyboard_books(id,title,defaults_json,global_context,created_at,updated_at) VALUES(?,?,?,?,?,?)')
  book.run('a', 'Book A', '{"configuration":{}}', '', now, now)
  book.run('b', 'Book B', '{"configuration":{}}', '', now, now)
  db.prepare('INSERT INTO storyboard_columns(id,book_id,kind,binding_json,title,options_json,generation_defaults_json,order_key) VALUES(?,?,?,?,?,?,?,?)').run('column-a','a','text','{"kind":"record_only"}','Text','[]','{"prompt":"","parameters":{},"contextSelections":[],"mediaSelections":[]}',0)
  const row = db.prepare('INSERT INTO storyboard_rows(id,book_id,order_key,shot_number,title,deleted_at) VALUES(?,?,?,?,?,?)')
  row.run('row-a','a',0,'1','',null)
  row.run('deleted-a','a',1,'2','',now)
  row.run('row-b','b',0,'1','',null)
  return new SqliteStoryboardDocuments(db, () => now)
}
const initial: StoryboardViewPreferences = { columns:[{columnId:'column-a',width:240,hidden:false}],rowHeight:'compact',search:'needle',sort:'shot_descending' }

describe('Main storyboard dimensions and ownership', () => {
  it('preserves existing dimensions when old clients omit rowHeights; an explicit empty map resets only heights', () => {
    const documents = fixture()
    documents.savePreferences({bookId:'a',hostId:'storyboard-main',preferences:{...initial,rowHeights:{'row-a':126,'deleted-a':1600}}})
    documents.savePreferences({bookId:'a',hostId:'storyboard-main',preferences:{...initial,columns:[{columnId:'column-a',width:478,hidden:true}]}})
    expect(documents.preferences({bookId:'a',hostId:'storyboard-main'})).toEqual({...initial,columns:[{columnId:'column-a',width:478,hidden:true}],rowHeights:{'row-a':126,'deleted-a':1600}})
    const current=documents.preferences({bookId:'a',hostId:'storyboard-main'})
    documents.savePreferences({bookId:'a',hostId:'storyboard-main',preferences:{...current,rowHeights:{}}})
    expect(documents.preferences({bookId:'a',hostId:'storyboard-main'})).toEqual({...current,rowHeights:{}})
  })
  it('rejects another book, unknown IDs, invalid heights and widths before replacing saved preferences', () => {
    const documents=fixture()
    documents.savePreferences({bookId:'a',hostId:'canvas:w:n',preferences:{...initial,rowHeights:{'row-a':48}}})
    const before=documents.preferences({bookId:'a',hostId:'canvas:w:n'})
    for(const rowHeights of [{'row-b':66},{unknown:66},{'row-a':47},{'row-a':1601},{'row-a':60.5},{'row-a':Number.NaN}]) {
      expect(()=>documents.savePreferences({bookId:'a',hostId:'canvas:w:n',preferences:{...initial,rowHeights}})).toThrow()
      expect(documents.preferences({bookId:'a',hostId:'canvas:w:n'})).toEqual(before)
    }
    for(const width of [63,1001,64.5])expect(()=>documents.savePreferences({bookId:'a',hostId:'canvas:w:n',preferences:{...initial,columns:[{columnId:'column-a',width,hidden:false}]}})).toThrow()
  })
  it('stores main and two Canvas host layouts separately', () => {
    const documents=fixture()
    for(const [index,hostId] of ['storyboard-main','canvas:w:first','canvas:w:second'].entries())documents.savePreferences({bookId:'a',hostId,preferences:{...initial,rowHeights:{'row-a':66+index*30}}})
    expect(documents.preferences({bookId:'a',hostId:'storyboard-main'}).rowHeights).toEqual({'row-a':66})
    expect(documents.preferences({bookId:'a',hostId:'canvas:w:first'}).rowHeights).toEqual({'row-a':96})
    expect(documents.preferences({bookId:'a',hostId:'canvas:w:second'}).rowHeights).toEqual({'row-a':126})
  })
})
