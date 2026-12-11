# `@hoodmagic/generation-core`

Pure domain contracts for Generation Runtime V2. This package has no React, Electron, filesystem, network, or provider-adapter dependency.

## Ownership

- `GenerationRun` is the immutable execution truth for text, image, video, and audio.
- `GenerationArtifact` is an identified output owned by one workflow, node, run, and media kind.
- `GenerationSelection` is the active or pinned artifact reference for a node.
- `WorkflowEdgeBinding` resolves either the active selection or an explicitly pinned version into an immutable input snapshot.
- `NewGenerationRunEvent` is appended through the event repository and receives its monotonic sequence from persistence.
- Executors return domain results; they do not update React state or workflow JSON.

All newly created run, artifact, selection, and event identities and timestamps come from `IdGenerator` and `Clock` ports. Persisted commands are claimed by `commandId + fingerprint`; an identical claim replays the original run and a changed fingerprint conflicts.

## Paid submission safety

`prepared` may resume submission after a restart. `submitting` and `submission_unknown` recover as `inspect_unknown_submission`, never as an automatic new submit. The application layer must reconcile or require an explicit operator/user decision when upstream acceptance cannot be determined.

Provider bindings are immutable after confirmation and are keyed by provider, account scope, and provider task ID. A repository implementation must enforce uniqueness for that key.

## Legacy migration

`projectLegacyImageRun` and `projectLegacyVideoRun` are read-only projections. They whitelist known snapshot fields, discard raw provider response and credential-shaped keys, and never write back to the legacy record. A legacy success without a recognizable artifact is exposed as `finalizing` with a diagnostic instead of a fabricated success.

`readGenerationCompatibilityView` provides the feature-flag seam:

- `generationRuntimeV2=false`: read legacy projections and keep legacy write mode.
- `generationRuntimeV2=true`: V2 is the only writable truth; unconverted legacy runs remain readable, while a V2 run with `legacySource` supersedes its legacy projection.

Application integration must put command claim and accepted-run insertion in one `GenerationUnitOfWorkFactory.transact` boundary. Repository implementations can change without changing this domain API.

`GenerationApplicationService` now owns that orchestration boundary. It appends the command and accepted events in the same unit of work, then asks a durable run-idempotent scheduler to enqueue execution. Scheduler enqueue failure leaves the accepted run recoverable; replaying the same command schedules the same run. A submitted request with an unknown outcome is never submitted again automatically. Only an unknown run with a confirmed provider binding may reconcile safely. Cross-workflow cancel, retry, reconcile, and startup recovery locate runs through the durable `GenerationRunDirectory`, never an in-memory process registry.

Executor registration is intentionally partial so media migrations can be enabled independently without placeholder executors. An accepted run whose media executor is not installed remains durable and fails visibly when scheduled; it is never reported as a successful generation.

## Rollback

Before any V2 writer is enabled, rollback is removal of the package integration only. After V2 data exists, disable `generationRuntimeV2` for new writes but preserve V2 records; do not delete or back-convert them. Legacy projection is read-only, so this package does not mutate old JSON schemas.

## Verification

```text
pnpm --filter @hoodmagic/generation-core typecheck
pnpm --filter @hoodmagic/generation-core test
pnpm exec biome check packages/generation-core
```

Tests cover legal and illegal transitions, revision CAS, cancel/success races, submission-unknown recovery, command/event idempotency, provider-binding immutability, four-media representation, artifact and selection scope invariants, pinned and auto selection, immutable edge snapshots, explicit retry modes, and legacy/feature-flag compatibility.
