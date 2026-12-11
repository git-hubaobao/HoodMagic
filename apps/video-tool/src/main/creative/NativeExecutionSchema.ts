import { createHash } from 'node:crypto'
export const NATIVE_EXECUTION_V26_SQL = `
CREATE TABLE creative_continuation (
 id TEXT PRIMARY KEY, project_id TEXT, revision INTEGER NOT NULL CHECK(revision>0),
 value_json TEXT NOT NULL CHECK(json_valid(value_json)), created_at TEXT NOT NULL, updated_at TEXT NOT NULL
) STRICT;
CREATE INDEX creative_continuation_project_idx ON creative_continuation(project_id,updated_at,id);
CREATE UNIQUE INDEX creative_continuation_step_unique ON creative_continuation(project_id,json_extract(value_json,'$.sessionId'),json_extract(value_json,'$.sourceOperationId'),json_extract(value_json,'$.stepId'));
CREATE TABLE creative_observation (
 id TEXT PRIMARY KEY, project_id TEXT, revision INTEGER NOT NULL CHECK(revision>0),
 value_json TEXT NOT NULL CHECK(json_valid(value_json)), created_at TEXT NOT NULL, updated_at TEXT NOT NULL
) STRICT;
CREATE INDEX creative_observation_project_idx ON creative_observation(project_id,updated_at,id);
`
export const NATIVE_EXECUTION_V26_MIGRATION = Object.freeze({ version: 26, name: 'native_tools_continuations_and_observations', checksum: createHash('sha256').update(NATIVE_EXECUTION_V26_SQL).digest('hex'), sql: NATIVE_EXECUTION_V26_SQL })
