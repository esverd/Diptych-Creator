# Layout templates: implementation plan

Status: implemented on `feature/layout-templates`. The classic diptych remains a compatible built-in mode; JSON layouts use the generalized cell renderer.

## Goal

Let a user choose a layout that defines a canvas and any number of photo cells. The template describes geometry; the editor continues to manage photo placement, rotation, crop, zoom and export. Ship existing diptych behavior as built-in layouts and retain existing saved workspaces.

## Proposed template format

Discover JSON files from a designated local `templates/layouts/` directory at app startup, alongside bundled layouts. An initial format could look like:

```json
{
  "version": 1,
  "id": "two-unequal-portraits",
  "name": "Two unequal portraits",
  "canvas": {"width": 300, "height": 200, "unit": "mm", "background": "#ffffff"},
  "cells": [
    {"id": "left", "x": 10, "y": 10, "width": 175, "height": 180},
    {"id": "right", "x": 195, "y": 10, "width": 95, "height": 180}
  ]
}
```

Cell coordinates and dimensions use the canvas unit and are measured from the top-left corner. Stable cell IDs identify photo assignments independent of display order. Version 1 uses rectangular, non-overlapping cells entirely within the canvas; define validation errors for duplicate IDs, invalid numbers, unsupported units and colors, out-of-bounds cells, overlaps and unreasonable output dimensions. Establish concrete limits during implementation. Never execute template contents. Report invalid files without preventing valid layouts or existing workspaces from loading.

Treat the template's canvas size as the initial output size. When users change output size, scale all cell geometry proportionally; preserve the template aspect ratio initially so the composition cannot silently distort. DPI determines pixel resolution for physical units. A pixel-based template uses pixel dimensions at export; DPI affects print metadata. Make any future non-proportional resizing an explicit choice.

## Workspace and interaction

- Add a layout picker with a visual geometry preview and a clear name. Changing layouts must not silently discard placed photos or their framing: map matching cell IDs first, fill remaining cells in order, offer unassigned photos back to the library, and make the change undoable. Explain the result before applying when photos would be unassigned.
- Store each composition as a template ID, a resolved template snapshot, output settings, and ordered cell assignments keyed by stable cell ID. Each assignment keeps the existing per-photo crop, zoom and rotation. Save the snapshot so deleting or editing a JSON file does not change an existing workspace unexpectedly; allow an explicit update to a newer template later.
- Version the saved workspace and retain version 1 pairs as classic two-cell layouts, preserving dimensions, spacing, borders, image adjustments, order and export selections. Leave the original data untouched if recovery fails. Test portrait, landscape, single-photo and missing-photo workspaces.
- Render one interactive drop target per cell, positioned relative to the same geometry used by the renderer. Keep selection, keyboard placement, relinking, undo/redo and per-photo framing usable for any cell count. Define how Auto Pair behaves for layouts with more or fewer than two cells; retain current pairing for the existing layouts until a grouping policy is chosen.
- Keep existing pair terminology where it describes legacy two-photo layouts, but use composition and cell in generic controls. Apply-layout-to-all should preserve photo assignments where IDs match and clearly handle incompatible layouts.

## Rendering and compatibility

1. Create a validated template registry and an endpoint for listing layouts and errors. Bundle layouts equivalent to the current landscape and portrait diptych behavior.
2. Extract a general renderer that converts canvas and cell edges to pixels consistently, frames each assigned image into its own rectangle, and composites onto the background. Preview and export must call the same geometry and framing code; only output resolution should differ. Define rounding from shared cell edges to avoid gaps or overlaps.
3. Introduce a generalized composition request and workspace representation. Retain or adapt existing two-image API routes during migration; do not break existing callers without an explicit compatibility decision.
4. Replace the two-slot editor, tray, ordering and export assumptions with cell-based equivalents. Update grouping, serialization and missing-image validation to iterate over assignments.
5. Migrate saved workspaces, then wire up layout selection and the new renderer. Keep existing settings and framing semantics for built-in layouts.

## Verification

- Validate valid and invalid JSON, duplicate IDs, geometry boundaries, size limits, unit conversions and deterministic registry loading.
- Compare built-in legacy layouts against existing preview and export behavior, including border, gap, orientation, single-photo outputs and all supported units/DPI settings.
- Exercise one, two and multiple unequal cells; test per-cell framing, empty cells, layout changes, undo/redo and export selection. Compare preview and exported geometry and sampled pixels at multiple DPIs.
- Restore old and new workspaces, test missing-photo relinking, absent/changed templates, invalid files and failed migration without losing saved data.
- Perform browser checks for keyboard and pointer placement, layout selection, framing and export on desktop and laptop sizes.

## Initial scope decisions

- Version 1 uses non-overlapping rectangles without rotated cells, masks or layers.
- Manage JSON files externally and reload the app to discover changes.
- Auto Fill follows the selected grouping order and fills cells in template order; partial final compositions are allowed.
- The entire layout scales proportionally. Margins and gaps are defined in the JSON geometry.
