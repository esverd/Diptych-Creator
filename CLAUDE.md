# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Diptych-Creator is a web application for creating two-image layouts (diptychs) with print-quality output. Python/Flask backend with vanilla JavaScript frontend using Tailwind CSS.

## Commands

```bash
# Run the application
python app.py           # Flask server on port 5000
python start.py         # Launcher that also opens browser

# Run tests
pytest tests/

# Run single test
pytest tests/test_diptych_creator.py::test_create_diptych_canvas

# Docker
docker build -t diptych-creator .
docker run -p 5000:5000 diptych-creator
```

Uses `uv` package manager with Python 3.12.

## Architecture

### Backend

- **`app.py`** - Flask REST API with endpoints for upload, preview, generation, and download. Manages state with thread-safe locks and runs background tasks via ThreadPoolExecutor.

- **`diptych_creator.py`** - Core image processing library. Pure functions for dimension calculation, EXIF orientation handling, image processing (crop/fit), and canvas stitching. Used by both preview and final generation code paths.

### Frontend

- **`review_app/templates/index.html`** - Main UI with Tailwind CSS
- **`review_app/static/js/app.js`** - Application logic including drag-drop pairing, WYSIWYG preview, and configuration controls. Uses Sortable.js for reordering.

### Key Endpoints

- `/upload_images` - Multipart file upload
- `/auto_group` - Automatic image pairing (5 algorithms: chronological, orientation, aspect ratio, dominant color, random)
- `/get_wysiwyg_preview` - Synchronous high-fidelity preview
- `/generate_diptychs` - Background batch processing
- `/finalize_download` - ZIP delivery

### Data Flow

1. Images uploaded to `.cache/uploads/`
2. Thumbnails generated in `.cache/thumbnails/`
3. User pairs images via drag-drop or auto-grouping
4. WYSIWYG preview renders via same code path as final output
5. Final diptychs generated in parallel, packaged as ZIP

## Key Concepts

### EXIF Orientation

`apply_exif_orientation()` in `diptych_creator.py` handles all 8 EXIF orientation modes including mirrored variants. Final output preserves EXIF metadata.

### Fit Modes

- **fill** - Crops image to fit frame, uses optional focal point for crop positioning
- **fit** - Pads image with background color to fit frame

### Processing Parameters

Diptychs configured by: dimensions (inches), DPI, gap between images, outer border, background color, and fit mode.

## Testing

Tests in `tests/` cover core image processing, EXIF handling, order persistence, and preview generation. Tests create temporary images using Pillow.
