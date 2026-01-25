# Diptych-Creator Testing Documentation

## Test Suite Overview

The Diptych-Creator project has a comprehensive test suite with **42 tests** covering unit tests, integration tests, and end-to-end workflows.

## Test Categories

### 1. Unit Tests (26 tests)

Located in:
- `tests/test_diptych_creator.py` - Core functionality tests
- `tests/test_exif_orientation.py` - EXIF orientation handling (all 8 modes)
- `tests/test_order.py` - Diptych order persistence
- `tests/test_preview.py` - Preview generation accuracy

**Coverage:**
- Canvas creation with gaps and borders
- Landscape vs portrait orientation
- Auto-rotation logic
- EXIF metadata preservation
- Image fitting modes (fit vs fill)
- Auto-grouping algorithms (chronological, orientation, aspect ratio, dominant color, random)
- Background color handling

### 2. Integration Tests (16 tests)

Located in: `tests/test_integration.py`

These tests verify the **complete pipeline** from configuration to final output with various parameter permutations.

#### Test Categories:

**Configuration Variations**
- `test_landscape_diptych_fit_mode` - Landscape layout with padding
- `test_portrait_diptych_fill_mode` - Portrait layout with cropping
- `test_orientation_switch` - Dimension swapping between orientations
- `test_configuration_permutations` - Multiple config combinations

**Rotation Testing**
- `test_rotation_90_degrees` - Verify 90° rotation produces different output
- `test_rotation_360_degrees` - Full rotation returns to original (<1% difference)
- `test_auto_rotate_disabled_with_manual_rotation` - Manual rotation overrides auto-rotate

**Crop Focus (New Feature)**
- `test_crop_focus_variations` - Different crop positions produce different results
- Tests verify interactive crop positioning works correctly

**Scaling and Dimensions**
- `test_different_dpi_scales_correctly` - Verifies 100 DPI vs 300 DPI scaling (3:1 ratio)
- `test_extreme_aspect_ratios` - Handles very wide (2000x600) and tall (600x2000) images

**Visual Variations**
- `test_gap_size_variation` - Different gap sizes produce visible differences
- `test_border_color_variation` - White, black, and red borders differ
- `test_single_image_diptych` - Single image support (with None for second image)

**Preview vs Final Generation**
- `test_preview_matches_final_basic` - Preview matches final at same DPI
- `test_preview_matches_final_with_rotation` - Rotation consistency
- `test_preview_matches_final_with_crop_focus` - Crop focus consistency

## Running Tests

```bash
# Run all tests
pytest tests/ -v

# Run specific test file
pytest tests/test_integration.py -v

# Run specific test
pytest tests/test_integration.py::TestIntegrationDiptychGeneration::test_rotation_90_degrees -v

# Run with coverage
pytest tests/ --cov=diptych_creator --cov-report=html
```

## Test Fixtures

### Image Fixtures

Integration tests create synthetic test images with specific properties:

- **Landscape** (1200x800) - Red background with "Landscape" label
- **Portrait** (800x1200) - Blue background with "Portrait" label
- **Square** (1000x1000) - Green background with "Square" label
- **Wide** (2000x600) - Yellow background with "Wide" label
- **Tall** (600x2000) - Cyan background with "Tall" label

These images are created in temporary directories and automatically cleaned up.

## Key Test Utilities

### `generate_diptych(img1_data, img2_data, config)`

Helper function that mimics the server-side logic, processing images through the complete pipeline:
- Calculates dimensions based on DPI and orientation
- Processes source images with rotation, crop focus, and fit mode
- Creates final canvas with gaps and borders

### `images_match(img1, img2, tolerance=0)`

Compares two PIL Images pixel-by-pixel with optional tolerance for JPEG compression artifacts.

### `calculate_difference_percentage(img1, img2)`

Returns percentage difference between two images (0-100%).

## Test Configuration Examples

### Basic Landscape Diptych
```python
config = {
    'width': 10,        # inches
    'height': 8,        # inches
    'dpi': 150,
    'orientation': 'landscape',
    'fit_mode': 'fit',  # or 'fill'
    'gap': 15,          # pixels
    'outer_border': 20, # pixels
    'border_color': '#ffffff'
}
```

### Portrait Diptych
```python
config = {
    'width': 10,   # Note: width/height are always in landscape terms
    'height': 8,   # They get swapped for portrait orientation
    'dpi': 150,
    'orientation': 'portrait',
    'fit_mode': 'fill',
    'gap': 10,
    'outer_border': 15,
    'border_color': '#000000'
}
# Result: 8" wide x 10" tall (1200x1500 pixels)
```

### Image Data with Rotation and Crop Focus
```python
img1_data = {
    'path': '/path/to/image.jpg',
    'rotation': 90,              # Degrees (0, 90, 180, 270)
    'crop_focus': [0.3, 0.7]     # [horizontal, vertical] from 0.0 to 1.0
}
```

## Verified Scenarios

### Bug Fixes Tested
✅ Custom dimensions persist after page refresh
✅ Manual rotation works correctly (no longer overridden by auto-rotate)
✅ 360° rotation returns to original orientation

### New Features Tested
✅ Interactive crop positioning (per-image focal points)
✅ Selective download (checkbox-based filtering)
✅ Independent crop focus for each image in diptych

### Edge Cases Tested
✅ Single-image diptychs (one slot empty)
✅ Extreme aspect ratios (very wide/tall images)
✅ Square canvases in both orientations
✅ All EXIF orientation modes (1-8)
✅ Various DPI settings (100, 150, 300)
✅ Different fit modes (fit with padding, fill with cropping)

## Test Results Summary

```
============================================== test session starts ==============================================
platform linux -- Python 3.12.12, pytest-9.0.2, pluggy-1.6.0
collected 42 items

tests/test_diptych_creator.py ......................                                                      [ 52%]
tests/test_exif_orientation.py ........                                                                   [ 71%]
tests/test_integration.py ................                                                                [ 90%]
tests/test_order.py .                                                                                     [ 92%]
tests/test_preview.py ...                                                                                 [100%]

============================================== 42 passed in 2.78s ===============================================
```

## Continuous Integration

Tests are designed to run in CI/CD environments:
- No external dependencies required
- All test images generated synthetically
- Deterministic results (no network calls)
- Fast execution (~3 seconds for full suite)

## Coverage Goals

Current test coverage focuses on:
- ✅ Core image processing pipeline
- ✅ Configuration variations
- ✅ User-facing features (rotation, crop, selection)
- ✅ Edge cases and error conditions
- ✅ Preview/final output consistency

Future coverage improvements:
- [ ] Web UI interactions (Selenium/Playwright)
- [ ] File upload error handling
- [ ] Memory usage under high load
- [ ] Concurrent request handling
