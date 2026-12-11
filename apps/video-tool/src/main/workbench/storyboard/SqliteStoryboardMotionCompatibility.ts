import { createHash } from 'node:crypto'

/** Upgrade only current camera content. Immutable versions and shot snapshots stay intact. */
export const STORYBOARD_MOTION_COMPATIBILITY_V21_SQL = `
UPDATE storyboard_books SET revision=revision+1,structure_revision=structure_revision+1
WHERE id IN (SELECT book_id FROM storyboard_columns WHERE kind='text' AND binding_json->>'$.kind'='prompt' AND binding_json->>'$.role'='camera');
UPDATE storyboard_cells SET value_json=CASE value_json->>'$.kind'
 WHEN 'text' THEN json_object('kind','motion','text',value_json->>'$.text','slots',json('[]'))
 WHEN 'media' THEN json_object('kind','motion','text','','slots',json(value_json->'$.slots'))
 ELSE value_json END,
 value_revision=value_revision+1,revision=revision+1
WHERE column_id IN (SELECT id FROM storyboard_columns WHERE kind='text' AND binding_json->>'$.kind'='prompt' AND binding_json->>'$.role'='camera');
UPDATE storyboard_columns SET kind='motion',revision=revision+1
WHERE kind='text' AND binding_json->>'$.kind'='prompt' AND binding_json->>'$.role'='camera';
`
export const STORYBOARD_MOTION_COMPATIBILITY_V21_MIGRATION = Object.freeze({ version: 21, name: 'storyboard_camera_text_and_video_content', checksum: createHash('sha256').update(STORYBOARD_MOTION_COMPATIBILITY_V21_SQL).digest('hex'), sql: STORYBOARD_MOTION_COMPATIBILITY_V21_SQL })
