# Diptych Creator

Local Flask app for arranging uploaded images in photo layouts and exporting JPEG or ZIP output.

## Setup

Use Python 3.12 or newer. The dependency ranges in `requirements.txt` support the Python 3.14 runtime on this machine.

```powershell
python -m venv .venv
.\.venv\Scripts\python -m pip install -r requirements.txt pytest
```

## Run Locally

```powershell
.\.venv\Scripts\python app.py
```

Then open `http://127.0.0.1:5000`.

For the desktop-style launcher that opens the browser automatically:

```powershell
.\.venv\Scripts\python start.py
```

## Validate

Python tests:

```powershell
.\.venv\Scripts\python -m pytest -q
```

JavaScript syntax:

```powershell
node --check review_app/static/js/app.js
```

If Node is not on PATH in Codex, use the bundled Node runtime shown by the workspace dependency loader.

## Docker

The container runs `app.py` directly and binds to `0.0.0.0:5000`.

```powershell
docker build -t diptych-creator .
docker run --rm -p 5000:5000 diptych-creator
```

## Sizing and photo framing

Choose **Units for all lengths** to work in millimeters, inches, or pixels. Output width/height, photo spacing, and outer border use the same unit. Changing the unit converts the controls without changing the composition. In physical units, DPI changes export pixel resolution while print size and spacing stay fixed. In pixels, DPI changes print size while pixel dimensions stay fixed.

## Layout templates

Choose **Layout template** in the editor. Classic diptych keeps the original adjustable two-photo layout. The bundled templates include a single photo and a three-photo composition with unequal cells. Select a library photo and click a cell to place it; click a placed photo to adjust its framing. **Auto Fill** groups the current library into compositions using the selected template's cell count. Switching layouts preserves photos by matching cell IDs first and then fills remaining cells in order. If there are too few cells, the app asks before returning the remaining photos to the library. Layout changes can be undone.

Add custom `.json` files to `templates/layouts/`, then reload the app. The picker reports invalid files while continuing to load valid ones. For example:

```json
{
  "version": 1,
  "id": "two-unequal",
  "name": "Two unequal photos",
  "canvas": {"width": 300, "height": 200, "unit": "mm", "background": "#ffffff"},
  "cells": [
    {"id": "large", "x": 10, "y": 10, "width": 175, "height": 180},
    {"id": "small", "x": 195, "y": 10, "width": 95, "height": 180}
  ]
}
```

Coordinates start at the top-left and use the canvas unit (`mm`, `in`, or `px`). A template can contain 1–24 non-overlapping rectangular cells within the canvas. Template and cell IDs must be unique within their respective scope and use letters, digits, underscores or hyphens. An optional `default_fit_mode` sets the starting photo framing to `fill` or `fit`; each photo remains independently adjustable. Output dimensions scale the layout proportionally; spacing and background come from the template. Physical templates retain their print size when DPI changes. Pixel templates retain their pixel dimensions.

Saved workspaces contain a snapshot of each selected template, so changes to or removal of a JSON file do not alter an existing composition. When the source file changes, reload and use **Update layout from file** to apply the new version. Existing saved diptych workspaces remain supported. Applying a layout to all compositions uses the same assignment rules and asks before returning any excess photos to the library.

Click a placed photo (or its **Crop, position & resize** button) to adjust it independently. **Fill frame** supports zooming and cropping; **Fit whole photo** keeps the full photo and allows reducing its size. Drag to position, use arrow keys for finer movements, rotate clockwise, or reset the framing. **Cancel** discards the draft; **Apply adjustments** uses the result in preview and export. Photos keep their original orientation unless explicitly rotated.


Composition edits support Undo/Redo for the current page session (up to 50 edits). Use the toolbar or Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z outside form fields. Auto Pair preserves each photo's framing; Undo restores the previous arrangement. Uploaded photos remain available when edits are undone.

The photo library supports filename search and All/Available/Placed filters. Placed photos link to their pair. Select a photo to show explicit slot actions, and cancel with Escape or Cancel. Swap photos reverses a pair while retaining each photo's adjustments.

Use **Apply layout to all pairs** to copy the active pair's output settings to every pair; individually adjusted photos retain their framing. This action can be undone.

Each pair has an **Export** checkbox in the bottom tray. **Download Selected** exports checked pairs containing at least one photo, while **Download All** exports every nonempty pair. Selections are saved with the workspace and can be undone. New pairs are selected by default; Auto Pair retains the selection of unchanged pairs.


## Saved workspace

The editor automatically saves photo references, pairs, individual framing, layout settings, active pair and library search/filter in this browser. Reopen the same address in the same browser to resume. Undo history remains limited to the current page session. The saved indicator reports browser storage failures rather than claiming that changes were saved.

Uploaded originals in `.cache/uploads` now remain across normal app restarts; transient thumbnails are regenerated when needed. **New workspace** keeps one recoverable previous workspace. Restore it from the welcome screen or use **Previous workspace** in the editor to switch between the two. Starting another new workspace replaces that previous snapshot. Photo files remain cached locally.

If a cached original is removed, the library marks it missing. Use **Relink photo** to choose a replacement while keeping its rotation, cropping and size. Missing photos block export and Auto Pair until recovered. Keep the original photos separately; browser storage and cached uploads are local working copies.

For an explicit cache reset, launch with `DIPTYCH_CLEAN_CACHE=1`. That removes cached photo files; saved browser workspaces will require relinking. Leave it unset for normal recovery. Docker recovery also requires persisting the `/app/.cache` directory across container replacement.

### Twin photo-booth strips for the SELPHY CP1500

Select **SELPHY · Twin photo-booth strips** for a 100 × 148 mm postcard sheet with two 50 × 148 mm strips. Each strip has three independently editable photo cells, a warm ivory border and a generous blank footer. The empty 8 mm gutter between the photo cells leaves room to cut down the middle at 50 mm. To make two matching strips, upload the same three photos twice and place corresponding copies in the left and right cells.

![Example SELPHY photo-booth sheet with generated sample photos](docs/examples/selphy-photo-booth-sample.jpg)

Export at 300 DPI, print on the SELPHY's postcard-size paper with borderless printing, and cut vertically through the center of the finished 100 × 148 mm print. Borderless print scaling and trimming can vary with the print workflow, so check alignment with a test print before producing a batch.

For four photos per strip, select **SELPHY · Four-photo strips (3:2)**. Each of its eight cells is 42 × 28 mm (landscape 3:2), with the same central cutting gutter and a blank footer on each strip. Upload the same four photos twice for matching copies, or use eight different photos.

![Example four-photo 3:2 SELPHY strips with generated sample photos](docs/examples/selphy-four-photo-3x2-example.jpg)

For a taller photo shape, choose **SELPHY · Four-photo strips (4:3)**. Each of its eight landscape cells is 42 × 31.5 mm (4:3). The strips retain the central cutting gutter, with narrower gaps and a shorter footer to accommodate the taller photos.

![Example four-photo 4:3 SELPHY strips with generated sample photos](docs/examples/selphy-four-photo-4x3-example.jpg)
