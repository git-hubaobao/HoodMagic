import type { DatabaseSync } from 'node:sqlite'
import { STORYBOARD_COLUMN_CATEGORIES, STORYBOARD_COLUMN_CATEGORY_LABELS, storyboardColumnCategory, storyboardColumnDefinition, type StoryboardColumnCategory } from '../../../shared/workbench/storyboardColumnCategories'
import type { StoryboardDiagnostic, StoryboardViewPreferences } from '../../../shared/workbench/storyboardContracts'
import { emptyStoryboardDraft } from '../../../shared/workbench/storyboardDefaults'
import { storyboardCreativeView, storyboardFixedColumns } from '../../../shared/workbench/storyboardLayout'
import { columnFromRow, sbId, sbJson, sbParse, type Row } from './SqliteStoryboardRecords'

const originalTitles: Partial<Record<StoryboardColumnCategory, readonly string[]>> = {
  storyboard_visual_prompt: ['画面描述'], storyboard_visual_reference: ['分镜画面', '分镜图'],
  subject_reference: ['画面主体', '主体图'], sound_description: ['声音描述'],
}

/** Safe both on standalone opens and inside a larger import transaction. Never rewrite a historical slot or version. */
export function ensureStoryboardFixedColumns(db: DatabaseSync, bookId: string): StoryboardDiagnostic | undefined {
  const read = () => (db.prepare('SELECT * FROM storyboard_columns WHERE book_id=? AND deleted_at IS NULL ORDER BY order_key,id').all(bookId) as Row[]).map(columnFromRow)
  const columns = read()
  const fixed = storyboardFixedColumns(columns)
  const present = new Set(fixed.map(storyboardColumnCategory))
  const missing = STORYBOARD_COLUMN_CATEGORIES.filter(category => !present.has(category))
  const renames = fixed.flatMap(column => {
    const category = storyboardColumnCategory(column)!
    return column.revision === 1 && originalTitles[category]?.includes(column.title)
      ? [{ columnId: column.columnId, title: STORYBOARD_COLUMN_CATEGORY_LABELS[category] }] : []
  })
  if (!missing.length && !renames.length && fixed.every((column, index) => column === columns[index])) return
  db.exec('SAVEPOINT storyboard_fixed_columns')
  try {
    const insert = db.prepare('INSERT INTO storyboard_columns(id,book_id,kind,binding_json,title,options_json,generation_defaults_json,order_key) VALUES(?,?,?,?,?,?,?,?)')
    const fill = db.prepare(`INSERT INTO storyboard_cells(id,book_id,row_id,column_id,value_json,draft_json)
      SELECT lower(hex(randomblob(16))),book_id,id,?,?,? FROM storyboard_rows WHERE book_id=?`)
    const draft = sbJson(emptyStoryboardDraft())
    let order = Number(db.prepare('SELECT COALESCE(MAX(order_key),-1) AS n FROM storyboard_columns WHERE book_id=?').get(bookId)?.n)
    for (const category of missing) {
      const id = sbId(), column = storyboardColumnDefinition(category)
      insert.run(id,bookId,column.kind,sbJson(column.binding),column.title,sbJson(column.options),draft,++order)
      // Include removed rows so restoring one later yields a complete rectangular sheet.
      fill.run(id,sbJson({kind:'empty'}),draft,bookId)
    }
    const rename = db.prepare('UPDATE storyboard_columns SET title=?,revision=revision+1 WHERE id=?')
    for (const column of renames) rename.run(column.title, column.columnId)
    const complete = read()
    const ordered = storyboardFixedColumns(complete)
    const active = new Set(ordered)
    const reorder = db.prepare('UPDATE storyboard_columns SET order_key=? WHERE id=?')
    for (const [index, column] of [...ordered, ...complete.filter(column => !active.has(column))].entries()) {
      reorder.run(index, column.columnId)
    }
    const update = db.prepare('UPDATE storyboard_view_preferences SET preferences_json=? WHERE book_id=? AND host_id=?')
    for (const row of db.prepare('SELECT host_id,preferences_json FROM storyboard_view_preferences WHERE book_id=?').all(bookId)) {
      const old = sbParse<StoryboardViewPreferences>(row.preferences_json)
      const view = storyboardCreativeView(ordered,old,String(row.host_id).startsWith('canvas:') ? 'canvas' : 'main')
      update.run(sbJson(view),bookId,String(row.host_id))
    }
    db.prepare('UPDATE storyboard_books SET revision=revision+1,structure_revision=structure_revision+1 WHERE id=?').run(bookId)
    db.exec('RELEASE storyboard_fixed_columns')
  } catch {
    db.exec('ROLLBACK TO storyboard_fixed_columns; RELEASE storyboard_fixed_columns')
    const titles = missing.map(category => storyboardColumnDefinition(category).title)
    const issue = titles.length ? '未能补齐分镜列（'+titles.join('、')+'）' : '未能更新分镜列'
    return {bookId,code:'storyboard_column_migration_failed',severity:'warning',
      message:issue+'。已保留原书，请检查存储空间及写入权限后重新打开。'}
  }
}
