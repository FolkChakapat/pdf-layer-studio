# PDF Layer Studio — Project Rules

## Mandatory Skill Synchronization on Every Project Update

Whenever this project is updated (new features, UI/UX workflows, layer types, properties, defaults, page presets, import/export capabilities, `.pdflayer.json` schema changes, or bug fixes affecting behavior), **always review and update the `pdf-layer-studio` skill before finishing the task**:

1. **Project Skill (`.agents/skills/pdf-layer-studio/`):**
   - [`.agents/skills/pdf-layer-studio/SKILL.md`](./.agents/skills/pdf-layer-studio/SKILL.md) — Update workflow instructions, page presets, supported features, defaults, typography/layout guidance, and import/export delivery notes.
   - [`.agents/skills/pdf-layer-studio/references/schema.md`](./.agents/skills/pdf-layer-studio/references/schema.md) — Update `.pdflayer.json` field definitions, valid enums, default values, and JSON examples to stay strictly aligned with `js/state.js`, `js/shapes.js`, `js/projectIO.js`, and `js/pdfEngine.js`.
   - [`.agents/skills/pdf-layer-studio/scripts/validate_project.py`](./.agents/skills/pdf-layer-studio/scripts/validate_project.py) — Update validation rules, enums, normalization, and `--fix` auto-sync logic whenever project fields, layer types, or geometry/connector behaviors change, then run the validator to verify it exits cleanly.
2. **Global Skill Mirror (`~/.gemini/config/skills/pdf-layer-studio/`):**
   - If the global skill directory exists on the current machine, mirror all updated files from `.agents/skills/pdf-layer-studio/` to `~/.gemini/config/skills/pdf-layer-studio/` so cross-workspace usage stays in sync.
3. **Verification:**
   - Even for smaller UI or internal updates, explicitly check whether any part of the skill is affected before wrapping up. If no skill changes are needed, confirm that in the final summary; otherwise apply and verify the skill updates as part of the same task.

## Project Documentation & Wiki Hygiene

- Keep all project documentation, rules, skill files, and wiki entries strictly in English.
- Update [`wiki/log.md`](./wiki/log.md) (and affected pages in [`wiki/`](./wiki/index.md)) alongside code and skill updates.
- Bump the Service Worker cache version in [`sw.js`](./sw.js) whenever client-side static assets change.
