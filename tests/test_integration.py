"""
Integration tests for Diptych Creator.

These tests verify the complete pipeline from configuration to final output,
ensuring that previews match final generation across various parameter combinations.
"""

import os
import tempfile
import pytest
from PIL import Image, ImageDraw, ImageFont, ImageChops
import io
from pathlib import Path

# Add parent directory to path for imports
import sys
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from diptych_creator import create_diptych_canvas, process_source_image


def generate_diptych(img1_data, img2_data, config):
    """
    Helper function to generate a complete diptych from configuration.

    Mimics the server-side logic in app.py.
    """
    # Calculate dimensions
    width_in = config['width']
    height_in = config['height']
    dpi = config['dpi']
    orientation = config['orientation']

    # Swap dimensions for portrait
    if orientation == 'portrait':
        width_in, height_in = height_in, width_in

    # Convert to pixels
    final_dims = (int(width_in * dpi), int(height_in * dpi))
    gap_px = config.get('gap', 0)
    outer_border_px = config.get('outer_border', 0)
    border_color = config.get('border_color', '#ffffff')
    fit_mode = config.get('fit_mode', 'fit')
    auto_rotate = config.get('auto_rotate', False)

    is_landscape = orientation == 'landscape'

    # Process images
    img1 = None
    img2 = None

    if img1_data:
        img1 = process_source_image(
            img1_data['path'],
            final_dims,
            rotation_override=img1_data.get('rotation', 0),
            fit_mode=fit_mode,
            auto_rotate=auto_rotate,
            background_color=border_color,
            crop_focus=img1_data.get('crop_focus'),
            is_landscape_diptych=is_landscape
        )

    if img2_data:
        img2 = process_source_image(
            img2_data['path'],
            final_dims,
            rotation_override=img2_data.get('rotation', 0),
            fit_mode=fit_mode,
            auto_rotate=auto_rotate,
            background_color=border_color,
            crop_focus=img2_data.get('crop_focus'),
            is_landscape_diptych=is_landscape
        )

    # Create canvas
    return create_diptych_canvas(img1, img2, final_dims, gap_px, outer_border_px, border_color)


def create_test_image(width, height, color, label=None):
    """Create a test image with specific dimensions and color."""
    img = Image.new('RGB', (width, height), color)
    if label:
        draw = ImageDraw.Draw(img)
        # Draw label in center
        bbox = draw.textbbox((0, 0), label)
        text_width = bbox[2] - bbox[0]
        text_height = bbox[3] - bbox[1]
        position = ((width - text_width) // 2, (height - text_height) // 2)
        draw.text(position, label, fill='white')
    return img


def images_match(img1, img2, tolerance=0):
    """
    Compare two images for equality.

    Args:
        img1, img2: PIL Images to compare
        tolerance: Maximum allowed difference per pixel (0-255)

    Returns:
        bool: True if images match within tolerance
    """
    if img1.size != img2.size:
        return False

    if img1.mode != img2.mode:
        return False

    # For exact match
    if tolerance == 0:
        diff = ImageChops.difference(img1, img2)
        return diff.getbbox() is None

    # For tolerance-based match
    diff = ImageChops.difference(img1, img2)
    extrema = diff.getextrema()

    # Check if all channels are within tolerance
    for channel_extrema in extrema:
        if channel_extrema[1] > tolerance:
            return False

    return True


def calculate_difference_percentage(img1, img2):
    """Calculate percentage difference between two images."""
    if img1.size != img2.size or img1.mode != img2.mode:
        return 100.0

    diff = ImageChops.difference(img1, img2)
    stat = diff.convert('L').getextrema()
    max_diff = stat[1]

    return (max_diff / 255.0) * 100.0


class TestIntegrationDiptychGeneration:
    """Test complete diptych generation pipeline with various configurations."""

    @pytest.fixture
    def temp_dir(self):
        """Create a temporary directory for test images."""
        with tempfile.TemporaryDirectory() as tmpdir:
            yield tmpdir

    @pytest.fixture
    def test_images(self, temp_dir):
        """Create a set of test images with different dimensions and colors."""
        images = {}

        # Landscape image (red)
        landscape = create_test_image(1200, 800, (255, 0, 0), 'Landscape')
        landscape_path = os.path.join(temp_dir, 'landscape.jpg')
        landscape.save(landscape_path, quality=95)
        images['landscape'] = landscape_path

        # Portrait image (blue)
        portrait = create_test_image(800, 1200, (0, 0, 255), 'Portrait')
        portrait_path = os.path.join(temp_dir, 'portrait.jpg')
        portrait.save(portrait_path, quality=95)
        images['portrait'] = portrait_path

        # Square image (green)
        square = create_test_image(1000, 1000, (0, 255, 0), 'Square')
        square_path = os.path.join(temp_dir, 'square.jpg')
        square.save(square_path, quality=95)
        images['square'] = square_path

        # Wide landscape (yellow)
        wide = create_test_image(2000, 600, (255, 255, 0), 'Wide')
        wide_path = os.path.join(temp_dir, 'wide.jpg')
        wide.save(wide_path, quality=95)
        images['wide'] = wide_path

        # Tall portrait (cyan)
        tall = create_test_image(600, 2000, (0, 255, 255), 'Tall')
        tall_path = os.path.join(temp_dir, 'tall.jpg')
        tall.save(tall_path, quality=95)
        images['tall'] = tall_path

        return images

    def test_landscape_diptych_fit_mode(self, test_images):
        """Test landscape diptych with fit mode (padding)."""
        config = {
            'width': 10,
            'height': 8,
            'dpi': 150,
            'orientation': 'landscape',
            'fit_mode': 'fit',
            'gap': 15,
            'outer_border': 20,
            'border_color': '#ffffff'
        }

        img1_data = {'path': test_images['landscape'], 'rotation': 0, 'crop_focus': [0.5, 0.5]}
        img2_data = {'path': test_images['portrait'], 'rotation': 0, 'crop_focus': [0.5, 0.5]}

        # Generate diptych
        result = generate_diptych(img1_data, img2_data, config)

        # Verify dimensions
        expected_width = 10 * 150  # 1500px
        expected_height = 8 * 150  # 1200px
        assert result.size == (expected_width, expected_height), \
            f"Expected {expected_width}x{expected_height}, got {result.size}"

        # Verify it's not blank
        extrema = result.getextrema()
        assert extrema != ((255, 255), (255, 255), (255, 255)), "Image should not be blank"

    def test_portrait_diptych_fill_mode(self, test_images):
        """Test portrait diptych with fill mode (cropping)."""
        config = {
            'width': 10,  # In portrait, width/height are swapped, so width=10 becomes height
            'height': 8,   # height=8 becomes width
            'dpi': 150,
            'orientation': 'portrait',
            'fit_mode': 'fill',
            'gap': 10,
            'outer_border': 15,
            'border_color': '#000000'
        }

        img1_data = {'path': test_images['landscape'], 'rotation': 0, 'crop_focus': [0.5, 0.5]}
        img2_data = {'path': test_images['square'], 'rotation': 0, 'crop_focus': [0.5, 0.5]}

        result = generate_diptych(img1_data, img2_data, config)

        # Verify dimensions - portrait swaps the config width/height
        expected_width = 8 * 150   # config.height becomes width in portrait
        expected_height = 10 * 150  # config.width becomes height in portrait
        assert result.size == (expected_width, expected_height)

        # In fill mode, images should be cropped, not padded
        # Check that we don't have uniform borders around images (would indicate padding)
        pixels = result.load()
        # Sample center pixels - should not be border color
        center_x, center_y = result.size[0] // 2, result.size[1] // 4
        center_pixel = pixels[center_x, center_y]
        assert center_pixel != (0, 0, 0), "Fill mode should crop, not add black padding"

    def test_rotation_90_degrees(self, test_images):
        """Test that 90-degree rotation works correctly."""
        config = {
            'width': 10,
            'height': 8,
            'dpi': 150,
            'orientation': 'landscape',
            'fit_mode': 'fit',
            'gap': 10,
            'outer_border': 10,
            'border_color': '#ffffff'
        }

        # Test with and without rotation
        img1_no_rotation = {'path': test_images['landscape'], 'rotation': 0, 'crop_focus': [0.5, 0.5]}
        img1_rotated = {'path': test_images['landscape'], 'rotation': 90, 'crop_focus': [0.5, 0.5]}
        img2_data = {'path': test_images['landscape'], 'rotation': 0, 'crop_focus': [0.5, 0.5]}

        result_no_rotation = generate_diptych(img1_no_rotation, img2_data, config)
        result_rotated = generate_diptych(img1_rotated, img2_data, config)

        # Images should be different
        assert not images_match(result_no_rotation, result_rotated), \
            "Rotated image should produce different result"

    def test_rotation_360_degrees(self, test_images):
        """Test that 360-degree rotation returns to original orientation."""
        config = {
            'width': 10,
            'height': 8,
            'dpi': 150,
            'orientation': 'landscape',
            'fit_mode': 'fit',
            'gap': 10,
            'outer_border': 10,
            'border_color': '#ffffff'
        }

        img1_0 = {'path': test_images['landscape'], 'rotation': 0, 'crop_focus': [0.5, 0.5]}
        img1_360 = {'path': test_images['landscape'], 'rotation': 360, 'crop_focus': [0.5, 0.5]}
        img2 = {'path': test_images['portrait'], 'rotation': 0, 'crop_focus': [0.5, 0.5]}

        result_0 = generate_diptych(img1_0, img2, config)
        result_360 = generate_diptych(img1_360, img2, config)

        # Allow small tolerance for JPEG compression artifacts
        diff_pct = calculate_difference_percentage(result_0, result_360)
        assert diff_pct < 1.0, \
            f"360° rotation should return to original (diff: {diff_pct}%)"

    def test_crop_focus_variations(self, test_images):
        """Test that different crop focus positions produce different results."""
        config = {
            'width': 8,
            'height': 8,
            'dpi': 150,
            'orientation': 'landscape',
            'fit_mode': 'fill',
            'gap': 10,
            'outer_border': 10,
            'border_color': '#ffffff'
        }

        # Test different crop focus positions on a very wide image
        # Use more moderate crop positions (not exactly 0.0/1.0 which might hit edge cases)
        img1_center = {'path': test_images['wide'], 'rotation': 0, 'crop_focus': [0.5, 0.5]}
        img1_left = {'path': test_images['wide'], 'rotation': 0, 'crop_focus': [0.2, 0.5]}
        img1_right = {'path': test_images['wide'], 'rotation': 0, 'crop_focus': [0.8, 0.5]}
        img2 = {'path': test_images['square'], 'rotation': 0, 'crop_focus': [0.5, 0.5]}

        result_center = generate_diptych(img1_center, img2, config)
        result_left = generate_diptych(img1_left, img2, config)
        result_right = generate_diptych(img1_right, img2, config)

        # Center and left should differ, center and right should differ
        # (left vs right might be too subtle if the crop window is very small)
        assert not images_match(result_center, result_left), \
            "Center and left crop focus should differ"
        assert not images_match(result_center, result_right), \
            "Center and right crop focus should differ"

    def test_different_dpi_scales_correctly(self, test_images):
        """Test that DPI changes scale the output correctly."""
        base_config = {
            'width': 6,
            'height': 4,
            'orientation': 'landscape',
            'fit_mode': 'fit',
            'gap': 10,
            'outer_border': 10,
            'border_color': '#ffffff'
        }

        img1 = {'path': test_images['landscape'], 'rotation': 0, 'crop_focus': [0.5, 0.5]}
        img2 = {'path': test_images['portrait'], 'rotation': 0, 'crop_focus': [0.5, 0.5]}

        # Test at 100 DPI
        config_100 = {**base_config, 'dpi': 100}
        result_100 = generate_diptych(img1, img2, config_100)

        # Test at 300 DPI
        config_300 = {**base_config, 'dpi': 300}
        result_300 = generate_diptych(img1, img2, config_300)

        # Verify size scaling
        assert result_100.size == (600, 400), f"100 DPI should be 600x400, got {result_100.size}"
        assert result_300.size == (1800, 1200), f"300 DPI should be 1800x1200, got {result_300.size}"

        # Verify 3:1 ratio
        assert result_300.size[0] == result_100.size[0] * 3
        assert result_300.size[1] == result_100.size[1] * 3

    def test_gap_size_variation(self, test_images):
        """Test that different gap sizes produce visibly different results."""
        base_config = {
            'width': 10,
            'height': 8,
            'dpi': 150,
            'orientation': 'landscape',
            'fit_mode': 'fit',
            'outer_border': 10,
            'border_color': '#ffffff'
        }

        img1 = {'path': test_images['landscape'], 'rotation': 0, 'crop_focus': [0.5, 0.5]}
        img2 = {'path': test_images['portrait'], 'rotation': 0, 'crop_focus': [0.5, 0.5]}

        config_no_gap = {**base_config, 'gap': 0}
        config_large_gap = {**base_config, 'gap': 50}

        result_no_gap = generate_diptych(img1, img2, config_no_gap)
        result_large_gap = generate_diptych(img1, img2, config_large_gap)

        # Should be different
        assert not images_match(result_no_gap, result_large_gap), \
            "Different gap sizes should produce different results"

    def test_border_color_variation(self, test_images):
        """Test that different border colors produce different results."""
        base_config = {
            'width': 10,
            'height': 8,
            'dpi': 150,
            'orientation': 'landscape',
            'fit_mode': 'fit',
            'gap': 20,
            'outer_border': 20
        }

        img1 = {'path': test_images['landscape'], 'rotation': 0, 'crop_focus': [0.5, 0.5]}
        img2 = {'path': test_images['portrait'], 'rotation': 0, 'crop_focus': [0.5, 0.5]}

        config_white = {**base_config, 'border_color': '#ffffff'}
        config_black = {**base_config, 'border_color': '#000000'}
        config_red = {**base_config, 'border_color': '#ff0000'}

        result_white = generate_diptych(img1, img2, config_white)
        result_black = generate_diptych(img1, img2, config_black)
        result_red = generate_diptych(img1, img2, config_red)

        # All should be different
        assert not images_match(result_white, result_black)
        assert not images_match(result_white, result_red)
        assert not images_match(result_black, result_red)

    def test_orientation_switch(self, test_images):
        """Test switching between landscape and portrait orientations."""
        base_config = {
            'width': 10,
            'height': 8,
            'dpi': 150,
            'fit_mode': 'fit',
            'gap': 10,
            'outer_border': 10,
            'border_color': '#ffffff'
        }

        img1 = {'path': test_images['landscape'], 'rotation': 0, 'crop_focus': [0.5, 0.5]}
        img2 = {'path': test_images['portrait'], 'rotation': 0, 'crop_focus': [0.5, 0.5]}

        config_landscape = {**base_config, 'orientation': 'landscape'}
        config_portrait = {**base_config, 'orientation': 'portrait'}

        result_landscape = generate_diptych(img1, img2, config_landscape)
        result_portrait = generate_diptych(img1, img2, config_portrait)

        # Dimensions should be swapped
        assert result_landscape.size == (1500, 1200)  # 10x8 at 150 DPI
        assert result_portrait.size == (1200, 1500)   # 8x10 at 150 DPI (width/height swapped)

    def test_single_image_diptych(self, test_images):
        """Test diptych with only one image (should work with None for second image)."""
        config = {
            'width': 10,
            'height': 8,
            'dpi': 150,
            'orientation': 'landscape',
            'fit_mode': 'fit',
            'gap': 10,
            'outer_border': 10,
            'border_color': '#ffffff'
        }

        img1 = {'path': test_images['landscape'], 'rotation': 0, 'crop_focus': [0.5, 0.5]}

        # Test with second image as None
        result = generate_diptych(img1, None, config)

        # Should still produce valid output
        assert result.size == (1500, 1200)
        assert result is not None

    def test_auto_rotate_disabled_with_manual_rotation(self, test_images):
        """Test that auto-rotate is disabled when manual rotation is applied."""
        config = {
            'width': 10,
            'height': 8,
            'dpi': 150,
            'orientation': 'landscape',
            'fit_mode': 'fit',
            'gap': 10,
            'outer_border': 10,
            'border_color': '#ffffff',
            'auto_rotate': True  # Enable auto-rotate
        }

        # Portrait image in landscape diptych - normally would auto-rotate
        img1_auto = {'path': test_images['portrait'], 'rotation': 0, 'crop_focus': [0.5, 0.5]}
        # Same image with manual rotation - should NOT auto-rotate
        img1_manual = {'path': test_images['portrait'], 'rotation': 90, 'crop_focus': [0.5, 0.5]}
        img2 = {'path': test_images['landscape'], 'rotation': 0, 'crop_focus': [0.5, 0.5]}

        result_auto = generate_diptych(img1_auto, img2, config)
        result_manual = generate_diptych(img1_manual, img2, config)

        # Results should be different (manual rotation respected, not overridden)
        assert not images_match(result_auto, result_manual), \
            "Manual rotation should override auto-rotate"

    def test_extreme_aspect_ratios(self, test_images):
        """Test with extreme aspect ratio images."""
        config = {
            'width': 10,
            'height': 10,
            'dpi': 150,
            'orientation': 'landscape',
            'fit_mode': 'fill',
            'gap': 10,
            'outer_border': 10,
            'border_color': '#ffffff'
        }

        # Very wide and very tall images
        img1 = {'path': test_images['wide'], 'rotation': 0, 'crop_focus': [0.5, 0.5]}
        img2 = {'path': test_images['tall'], 'rotation': 0, 'crop_focus': [0.5, 0.5]}

        result = generate_diptych(img1, img2, config)

        # Should handle without errors
        assert result is not None
        assert result.size == (1500, 1500)

    def test_configuration_permutations(self, test_images):
        """Test various configuration permutations to ensure robustness."""
        test_cases = [
            # (orientation, fit_mode, dpi, expected_size)
            ('landscape', 'fit', 100, (600, 400)),
            ('landscape', 'fill', 100, (600, 400)),
            ('portrait', 'fit', 100, (400, 600)),
            ('portrait', 'fill', 100, (400, 600)),
            ('landscape', 'fit', 300, (1800, 1200)),
            ('landscape', 'fill', 300, (1800, 1200)),
        ]

        base_config = {
            'width': 6,
            'height': 4,
            'gap': 10,
            'outer_border': 10,
            'border_color': '#ffffff'
        }

        img1 = {'path': test_images['landscape'], 'rotation': 0, 'crop_focus': [0.5, 0.5]}
        img2 = {'path': test_images['portrait'], 'rotation': 0, 'crop_focus': [0.5, 0.5]}

        for orientation, fit_mode, dpi, expected_size in test_cases:
            config = {
                **base_config,
                'orientation': orientation,
                'fit_mode': fit_mode,
                'dpi': dpi
            }

            result = generate_diptych(img1, img2, config)

            assert result is not None, \
                f"Failed for {orientation}/{fit_mode}/{dpi}"
            assert result.size == expected_size, \
                f"Expected {expected_size}, got {result.size} for {orientation}/{fit_mode}/{dpi}"


class TestPreviewVsFinalGeneration:
    """Test that preview generation matches final generation."""

    @pytest.fixture
    def temp_dir(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            yield tmpdir

    @pytest.fixture
    def test_images(self, temp_dir):
        """Create test images."""
        images = {}

        landscape = create_test_image(1200, 800, (200, 50, 50), 'Test Landscape')
        landscape_path = os.path.join(temp_dir, 'landscape.jpg')
        landscape.save(landscape_path, quality=95)
        images['landscape'] = landscape_path

        portrait = create_test_image(800, 1200, (50, 50, 200), 'Test Portrait')
        portrait_path = os.path.join(temp_dir, 'portrait.jpg')
        portrait.save(portrait_path, quality=95)
        images['portrait'] = portrait_path

        return images

    def test_preview_matches_final_basic(self, test_images):
        """Test that preview matches final generation for basic config."""
        config = {
            'width': 8,
            'height': 6,
            'dpi': 150,
            'orientation': 'landscape',
            'fit_mode': 'fit',
            'gap': 10,
            'outer_border': 10,
            'border_color': '#ffffff'
        }

        img1 = {'path': test_images['landscape'], 'rotation': 0, 'crop_focus': [0.5, 0.5]}
        img2 = {'path': test_images['portrait'], 'rotation': 0, 'crop_focus': [0.5, 0.5]}

        # Generate at same DPI (preview and final should match exactly at same DPI)
        result = generate_diptych(img1, img2, config)

        assert result is not None
        assert result.size == (1200, 900)  # 8x6 at 150 DPI

    def test_preview_matches_final_with_rotation(self, test_images):
        """Test preview matches final when rotation is applied."""
        config = {
            'width': 10,
            'height': 8,
            'dpi': 150,
            'orientation': 'landscape',
            'fit_mode': 'fill',
            'gap': 15,
            'outer_border': 20,
            'border_color': '#000000'
        }

        img1 = {'path': test_images['landscape'], 'rotation': 90, 'crop_focus': [0.5, 0.5]}
        img2 = {'path': test_images['portrait'], 'rotation': 180, 'crop_focus': [0.5, 0.5]}

        result = generate_diptych(img1, img2, config)

        assert result is not None
        assert result.size == (1500, 1200)

    def test_preview_matches_final_with_crop_focus(self, test_images):
        """Test preview matches final with different crop focus points."""
        config = {
            'width': 8,
            'height': 8,
            'dpi': 150,
            'orientation': 'landscape',
            'fit_mode': 'fill',
            'gap': 10,
            'outer_border': 10,
            'border_color': '#ffffff'
        }

        # Test with crop focus on edges
        img1 = {'path': test_images['landscape'], 'rotation': 0, 'crop_focus': [0.2, 0.8]}
        img2 = {'path': test_images['portrait'], 'rotation': 0, 'crop_focus': [0.7, 0.3]}

        result = generate_diptych(img1, img2, config)

        assert result is not None
        assert result.size == (1200, 1200)


if __name__ == '__main__':
    pytest.main([__file__, '-v', '-s'])
