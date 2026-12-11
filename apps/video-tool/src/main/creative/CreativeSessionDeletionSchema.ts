import { createHash } from 'node:crypto'

const sql = `
CREATE TABLE creative_session_tombstones (
 session_id TEXT PRIMARY KEY, operation_id TEXT NOT NULL UNIQUE, fingerprint TEXT NOT NULL,
 result_json TEXT NOT NULL CHECK(json_valid(result_json)), cleanup_json TEXT CHECK(cleanup_json IS NULL OR json_valid(cleanup_json))
) STRICT;
`
export const CREATIVE_SESSION_DELETION_V27_MIGRATION = Object.freeze({ version: 27, name: 'creative_session_deletion', checksum: createHash('sha256').update(sql).digest('hex'), sql })
