import { createHash } from 'node:crypto'

/** One-time forward projection of old inherited cell choices into visible cell drafts.
 * Originals, postproduction roles, legacy columns and immutable recipes are unchanged.
 */
export const STORYBOARD_UI_COMPATIBILITY_V20_SQL = `
UPDATE storyboard_columns SET title='分镜画面' WHERE title='分镜图' AND kind='image' AND json_extract(binding_json,'$.role')='reference_image';
UPDATE storyboard_columns SET title='画面主体' WHERE title='主体图' AND kind='image' AND json_extract(binding_json,'$.role')='subject';
UPDATE storyboard_columns SET title='音效描述' WHERE title='声音描述' AND kind='text' AND json_extract(binding_json,'$.role')='sound';
UPDATE storyboard_cells AS c SET
 draft_json=json_set(c.draft_json,
  '$.parameters',json_patch(k.generation_defaults_json->'$.parameters',c.draft_json->'$.parameters'),
  '$.modelConfigId',COALESCE(c.draft_json->>'$.modelConfigId',k.generation_defaults_json->>'$.modelConfigId',CASE WHEN k.kind IN ('text','motion') THEN b.defaults_json->>'$.textModelConfigId' WHEN k.kind='image' THEN b.defaults_json->>'$.imageModelConfigId' WHEN k.kind='audio' THEN b.defaults_json->>'$.audioModelConfigId' END)),
 draft_revision=c.draft_revision+1,revision=c.revision+1
FROM storyboard_columns k JOIN storyboard_books b ON b.id=k.book_id
WHERE c.column_id=k.id AND k.kind IN ('text','motion','image','audio')
 AND (c.value_json->>'$.kind'<>'empty' OR COALESCE(c.draft_json->>'$.prompt','')<>'' OR c.draft_json->'$.parameters'<>'{}' OR c.draft_json->'$.contextSelections'<>'[]' OR c.draft_json->'$.mediaSelections'<>'[]')
 AND (k.generation_defaults_json->'$.parameters'<>'{}' OR (c.draft_json->>'$.modelConfigId' IS NULL AND COALESCE(k.generation_defaults_json->>'$.modelConfigId',CASE WHEN k.kind IN ('text','motion') THEN b.defaults_json->>'$.textModelConfigId' WHEN k.kind='image' THEN b.defaults_json->>'$.imageModelConfigId' WHEN k.kind='audio' THEN b.defaults_json->>'$.audioModelConfigId' END) IS NOT NULL));
UPDATE storyboard_cells SET draft_json=json_remove(draft_json,'$.modelConfigId') WHERE draft_json->'$.modelConfigId'='null';
`
export const STORYBOARD_UI_COMPATIBILITY_V20_MIGRATION = Object.freeze({ version: 20, name: 'storyboard_visible_cell_configuration_compatibility', checksum: createHash('sha256').update(STORYBOARD_UI_COMPATIBILITY_V20_SQL).digest('hex'), sql: STORYBOARD_UI_COMPATIBILITY_V20_SQL })
