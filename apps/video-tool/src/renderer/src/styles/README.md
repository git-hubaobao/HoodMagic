# Renderer styles

`renderer.css` is the renderer's single CSS entrypoint. Its import order is the cascade order:

1. `base/` contains reset and interaction defaults.
2. The legacy feature files contain the current application surfaces while they are gradually split into smaller files.
3. `management.css`, `canvas.css`, and `app-design-system.css` provide the remaining application and component styles.

Keep selectors close to their owning surface and avoid `!important` or final global overrides. File organization follows responsibility, not line-count quotas. The CSS test checks the entrypoint, file presence and selector depth; actual appearance and interactions are verified with loaded renderer CSS in Electron, not source-string mirrors or historical hashes.

Text inputs retain their owning background through hover, focus and non-empty states. Native caret, selection, composition and Tab remain available; labels may use `text-input-label__text` for local focus feedback. `--field-focus-*` is a compatibility token for non-text controls, not a text-input surface. True selected values and checked controls continue to use their business selection semantics.
