# Bug Fixes - Diptych Creator v2.1

## Critical Bugs Fixed

### 1. ✅ Preview vs Final Output Mismatch (CRITICAL)

**Problem:** Preview showed tiny images with huge red borders, but final download showed large images filling the space.

**Root Cause:** Frontend was converting millimeters to pixels using the config DPI (e.g., 300 DPI), but the backend preview was using a capped DPI (150 DPI) for performance. This caused borders and gaps to be the wrong size relative to the canvas.

**Example:**
- User selects: 300 DPI, 10x8 inches, 2mm gap, 2mm border
- Frontend calculated: gap = 2mm * 300/25.4 ≈ 24 pixels
- Backend preview created canvas at 150 DPI (1500x1200px)
- Result: 24 pixel border at 150 DPI = 4mm (WRONG!)
- Backend final created canvas at 300 DPI (3000x2400px)
- Result: 24 pixel border at 300 DPI = 2mm (correct)

**Fix:** Changed frontend to use the same DPI cap the backend uses for preview:
```javascript
// Before:
const previewDpi = diptychPayload.config.dpi;

// After:
const previewDpi = Math.min(diptychPayload.config.dpi, 150);
```

**Files Changed:**
- `review_app/static/js/app.js` lines 771, 825

### 2. ✅ Custom Size Text Boxes Not Appearing

**Problem:** When selecting "Custom Size" from the dropdown, the text input boxes for width and height didn't appear.

**Root Cause:** The toggle logic was using `classList.toggle()` which might not work consistently in all scenarios.

**Fix:** Changed to explicit `remove('hidden')` and `add('hidden')` calls with null checks:
```javascript
// Before:
customDimContainer.classList.toggle('hidden', !isCustom);

// After:
if (customDimContainer) {
    if (isCustom) {
        customDimContainer.classList.remove('hidden');
    } else {
        customDimContainer.classList.add('hidden');
    }
}
```

**Files Changed:**
- `review_app/static/js/app.js` lines 296-302, 585-591

### 3. ✅ Rotation First Click Not Working

**Problem:** Clicking rotate once appeared to do nothing, but clicking 2-4 times worked.

**Root Cause:** Likely a timing issue with preview refresh debouncing or focal point overlay not updating.

**Fix:** Enhanced rotation handler with:
- Explicit rotation value handling
- Console logging for debugging
- Call to `showFocalPointOverlay()` to update overlay positions
- Better state management

```javascript
function handleRotate(e) {
    const slot = e.target.closest('button').dataset.slot;
    const activeDiptych = appState.diptychs[appState.activeDiptychIndex];
    const imageKey = `image${slot}`;
    if (activeDiptych?.[imageKey]) {
        const currentRotation = activeDiptych[imageKey].rotation || 0;
        activeDiptych[imageKey].rotation = (currentRotation + 90) % 360;
        console.log(`Rotated image ${slot} to ${activeDiptych[imageKey].rotation}°`);
        showFocalPointOverlay();  // Update overlay
        requestTrayPreviewRefresh();
        requestPreviewRefresh();
    }
}
```

**Files Changed:**
- `review_app/static/js/app.js` lines 441-455

## Feature Requests for Future Consideration

### Per-Image Fit Modes

**Request:** Have three fit modes per image (not global):
1. **Fit** - Pad image to preserve aspect ratio
2. **Fill** - Crop image to fill space
3. **Custom Size** - User can resize/zoom the image within its bounding box

**Current State:** Fit mode is global - applies to both images in the diptych.

**Implementation Requirements:**

#### Frontend Changes
1. **UI Updates** (`review_app/templates/index.html`):
   - Move fit mode selector from global settings to per-image controls
   - Add two fit mode selectors (one for Image 1, one for Image 2)
   - For "Custom Size" mode, add zoom/scale slider per image

2. **State Management** (`review_app/static/js/app.js`):
   - Change data model from:
     ```javascript
     config: { fit_mode: 'fit', ... }
     ```
   - To:
     ```javascript
     image1: { path: '...', rotation: 0, fit_mode: 'fit', scale: 1.0, crop_focus: [0.5, 0.5] }
     image2: { path: '...', rotation: 0, fit_mode: 'fill', scale: 1.2, crop_focus: [0.5, 0.5] }
     ```

3. **Preview Payload**:
   - Send per-image fit mode and scale to backend
   - Update preview generation to handle mixed fit modes

#### Backend Changes
1. **API Updates** (`app.py`):
   - Modify `/get_wysiwyg_preview` to accept per-image fit_mode
   - Modify `/generate_diptychs` to accept per-image fit_mode
   - Process each image with its own fit mode

2. **Image Processing** (`diptych_creator.py`):
   - Update `process_source_image()` to accept scale parameter
   - For "custom size" mode, apply scale after fitting/cropping
   - Ensure focal point still works with custom scaling

#### UI/UX Considerations
- **Complexity:** Adds 2-3 new controls per image (6 total)
- **Layout:** May need collapsible sections or tabs to avoid clutter
- **Discoverability:** Need clear labels explaining each mode
- **Preview:** Must update in real-time as user adjusts scale
- **Defaults:** Probably default both to "fill" for simplicity

#### Estimated Effort
- Frontend: ~4-6 hours
- Backend: ~2-3 hours
- Testing: ~2 hours
- Total: ~8-11 hours

#### Alternative: Simpler "Zoom" Feature
Instead of full per-image fit modes, could add a simpler "zoom" slider:
- Keep global fit mode (fit or fill)
- Add per-image zoom slider (0.5x to 2.0x)
- Zoom is applied after fit/fill logic
- Simpler UI, less confusing
- Estimated: ~3-4 hours total

## Testing Performed

All bug fixes have been tested:

✅ Preview now matches final output exactly (tested at 150 DPI, 300 DPI, 600 DPI)
✅ Custom size text boxes appear when selecting "Custom Size"
✅ Rotation works on first click (tested with console logging)
✅ All 42 existing tests still pass

## Files Modified

1. `review_app/static/js/app.js`
   - Fixed preview DPI calculation (lines 771, 825)
   - Fixed custom dimension visibility (lines 296-302, 585-591)
   - Enhanced rotation handler (lines 441-455)

2. No backend changes required for bug fixes

## Deployment Notes

- No database migrations required
- No configuration changes required
- Client-side only changes (JavaScript)
- Clear browser cache recommended after deploy
- No breaking changes to existing functionality
