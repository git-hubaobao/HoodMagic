import { createHash } from 'node:crypto'

/** Keep historical uncertainty, but an accepted text attempt no longer owns a local execution slot. */
export const STORYBOARD_TEXT_EXECUTION_V22_SQL = `
DROP INDEX storyboard_active_cell_idx;
CREATE UNIQUE INDEX storyboard_active_cell_idx ON storyboard_generation_requests(cell_id)
WHERE state IN ('preparing','queued','running','materialization_pending') OR
 (state='submission_unknown' AND (run_id IS NULL OR COALESCE(json_extract(frozen_input_json,'$.mediaKind'),'')<>'text'));
`

export const STORYBOARD_TEXT_EXECUTION_V22_MIGRATION = Object.freeze({
  version: 22,
  name: 'storyboard_text_unknown_releases_local_slot',
  checksum: createHash('sha256').update(STORYBOARD_TEXT_EXECUTION_V22_SQL).digest('hex'),
  sql: STORYBOARD_TEXT_EXECUTION_V22_SQL,
})
