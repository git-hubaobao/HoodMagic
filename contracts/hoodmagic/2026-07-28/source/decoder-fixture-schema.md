# Local video decoder regression fixture specification

This document was authored in this repository on 2026-10-28. It is a test specification, not provider documentation or evidence of live support. Retired private vendor API documents and asset samples have been removed.

The retained synthetic JSON cases exercise the existing generic video decoder: a `code: success` envelope, task_id identity, queued/running/succeeded/failed/cancelled states, nested content.video_url, and a bounded error object. Example identifiers and example.test URLs are placeholders. The running example intentionally checks legacy IN_PROGRESS status normalization.

These fixtures prove decoder compatibility only. They do not authorize new endpoints, models, private assets, finalization, or vendor-specific operations. Provider support must be established by its separately maintained adapter contract.
