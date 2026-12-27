# Director stage

Adapted under [MIT](LICENSE), copyright 2026 YZ, from [Flier123/agentic-3d-director](https://github.com/Flier123/agentic-3d-director/tree/a939ec5fd84ae32fcbb3b6b6cb5865216f6d7195/src/editor), based on [jiguang132/storyai-3d-director-desk](https://github.com/jiguang132/storyai-3d-director-desk) (same MIT notice).

* bodyTypes.ts takes the body union from schema/directorProject.ts and the measurements from runtime/mannequin/bodyTypes.ts.
* poses.ts combines schema/poseSchema.ts and presets/mannequinPosePresets.ts.
* motion.ts extracts presetWaypoints, evenlyTimedWaypoints and getTimelineMotionControls from timeline/animationTimeline.ts. HoodMagic adds arcs and tighter curve sampling.

## Default editor

The desktop editor in renderer/src/features/director/agentic includes the upstream DirectorDeskShell, canvas, toolbar, panels, model catalog code, schema, Zustand store, timeline, screenshot helpers, pose presets, PrimitiveMannequin and runtime/mannequin source plus scoped styles. Its local LICENSE preserves the upstream MIT notice. The desktop integration adapts these components to React 19, Fiber 9, Drei 10 and Three 0.186. The checkout does not contain the referenced ue-mannequin-retopology.glb or the external prop library. Characters use the upstream procedural rig. No binary models, third-party textures or fonts are bundled.

AgenticDesk connects project changes to DirectorDocumentController. Main admits a separately marked agentic-3d-director/v1 payload, validates local data and scene revisions, and selects files. Browser storage, host postMessage, upstream Agent service and MCP are disabled. Imported browser JSON creates a separate scene. Assets must be self-contained. The project payload limit is 48 MiB of serialized characters. The model picker accepts one OBJ or FBX and optional explicitly selected FBX image files, up to 24 MiB combined. FBX playback samples the first embedded clip. Multiple clips, external OBJ materials and arbitrary rigs are unverified. PNG captures and MediaRecorder viewport recordings go through a Main save dialog with a new destination filename.

## Classic editor

Existing native scenes keep frame, quaternion, sensor-width and pending camera semantics. The classic render pipeline and native shot tools continue to use this format. Their output cannot be substituted for the Agentic viewport. Cross-tool storyboard and editing delivery has only been verified on classic scenes.
