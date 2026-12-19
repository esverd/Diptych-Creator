import json
import time
from pathlib import Path

from PIL import Image

import app
from layout_templates import validate_template


TEMPLATE_PATH = Path(__file__).resolve().parents[1] / 'templates/layouts/selphy-photo-booth-strips.json'
FOUR_FRAME_TEMPLATE_PATH = Path(__file__).resolve().parents[1] / 'templates/layouts/selphy-photo-booth-four-3x2.json'
FOUR_FRAME_4X3_PATH = Path(__file__).resolve().parents[1] / 'templates/layouts/selphy-photo-booth-four-4x3.json'


def test_selphy_geometry_fits_two_cuttable_strips():
    template = validate_template(json.loads(TEMPLATE_PATH.read_text()))
    canvas = template['canvas']
    assert template['default_fit_mode'] == 'fill'
    assert (canvas['width'], canvas['height'], canvas['unit']) == (100, 148, 'mm')
    left, right = template['cells'][:3], template['cells'][3:]
    assert len(left) == len(right) == 3
    assert all((a['x'] + a['width'] <= 46 and b['x'] >= 54) for a, b in zip(left, right))
    assert all((a['y'], a['width'], a['height']) == (b['y'], b['width'], b['height']) for a, b in zip(left, right))
    assert all((a['x'], a['width']) == (4, 42) and (b['x'], b['width']) == (54, 42) for a, b in zip(left, right))
    assert max(cell['y'] + cell['height'] for cell in template['cells']) == 124


def test_selphy_preview_and_export_render_all_six_frames_and_cut_gutter(tmp_path, monkeypatch):
    template = validate_template(json.loads(TEMPLATE_PATH.read_text()))
    monkeypatch.setattr(app, 'UPLOAD_DIR', str(tmp_path))
    for name, color in [('red.png', 'red'), ('green.png', 'green'), ('blue.png', 'blue')]:
        Image.new('RGB', (120, 90), color).save(tmp_path / name)
    names = ['red.png', 'green.png', 'blue.png'] * 2
    assignments = {cell['id']: {'path': name, 'auto_rotate': False}
                   for cell, name in zip(template['cells'], names)}
    composition = {'template': template,
                   'config': {'width': 148/25.4, 'height': 100/25.4, 'orientation': 'portrait', 'dpi': 300, 'fit_mode': 'fill'},
                   'assignments': assignments}
    preview = app.render_template_composition(composition, dpi_cap=150)
    output = app.render_template_composition(composition)
    assert preview.size == (591, 874)
    assert output.size == (1181, 1748)
    for image in [preview, output]:
        pixel = lambda x, y: image.getpixel((round(image.width*x/100), round(image.height*y/148)))
        for y, channel in [(24, 0), (65, 1), (106, 2)]:
            for x in (25, 75):
                rgb = pixel(x, y)
                assert rgb[channel] > 100 and rgb[channel] > max(rgb[(channel+1)%3], rgb[(channel+2)%3]) + 90
        assert pixel(50, 65) == (248, 244, 237)
        assert pixel(25, 136) == (248, 244, 237)


def test_selphy_download_is_300_dpi_postcard(tmp_path, monkeypatch):
    template = validate_template(json.loads(TEMPLATE_PATH.read_text()))
    monkeypatch.setattr(app, 'UPLOAD_DIR', str(tmp_path))
    monkeypatch.setattr(app, 'OUTPUT_DIR_BASE', str(tmp_path / 'outputs'))
    Image.new('RGB', (80, 60), 'red').save(tmp_path / 'photo.png')
    assignments = {cell['id']: {'path': 'photo.png', 'auto_rotate': False} for cell in template['cells']}
    composition = {'template': template,
                   'config': {'width': 148/25.4, 'height': 100/25.4, 'orientation': 'portrait', 'dpi': 300, 'fit_mode': 'fill'},
                   'assignments': assignments}
    client = app.app.test_client()
    response = client.post('/generate_diptychs', json={'pairs': [{'composition': composition}], 'zip': False})
    assert response.status_code == 200
    job_id = response.json['job_id']
    for _ in range(100):
        progress = client.get('/get_generation_progress', query_string={'job_id': job_id}).json
        if progress['done']:
            break
        time.sleep(.02)
    assert progress['done'] and not progress['error']
    result = client.get('/finalize_download', query_string={'job_id': job_id}).json
    with Image.open(result['download_paths'][0]) as image:
        assert image.size == (1181, 1748)
        assert image.info['dpi'] == (300, 300)


def test_four_frame_strips_have_eight_3_by_2_cells_and_cut_gutter():
    template = validate_template(json.loads(FOUR_FRAME_TEMPLATE_PATH.read_text()))
    assert template['default_fit_mode'] == 'fill'
    assert template['canvas'] == {'width': 100, 'height': 148, 'unit': 'mm', 'background': '#f8f4ed'}
    left, right = template['cells'][:4], template['cells'][4:]
    assert len(left) == len(right) == 4
    for row, (a, b) in enumerate(zip(left, right)):
        assert (a['x'], b['x']) == (4, 54)
        assert (a['y'], b['y']) == (6 + row * 31, 6 + row * 31)
        assert (a['width'], a['height']) == (b['width'], b['height']) == (42, 28)
        assert a['width'] * 2 == a['height'] * 3
    assert left[-1]['y'] + left[-1]['height'] == 127


def test_four_frame_template_is_available_to_editor():
    response = app.app.test_client().get('/layout_templates')
    assert response.status_code == 200
    matches = [item for item in response.json['templates'] if item['id'] == 'selphy-photo-booth-four-3x2']
    assert len(matches) == 1
    assert len(matches[0]['cells']) == 8


def test_four_frame_strip_preview_and_export_draw_all_eight_images(tmp_path, monkeypatch):
    template = validate_template(json.loads(FOUR_FRAME_TEMPLATE_PATH.read_text()))
    monkeypatch.setattr(app, 'UPLOAD_DIR', str(tmp_path))
    colors = [(230, 10, 10), (10, 180, 10), (10, 10, 230), (230, 210, 10)]
    for index, color in enumerate(colors):
        Image.new('RGB', (120, 80), color).save(tmp_path / f'{index}.png')
    assignments = {cell['id']: {'path': f'{index % 4}.png', 'auto_rotate': False}
                   for index, cell in enumerate(template['cells'])}
    composition = {'template': template,
                   'config': {'width': 148/25.4, 'height': 100/25.4, 'orientation': 'portrait', 'dpi': 300, 'fit_mode': 'fill'},
                   'assignments': assignments}
    preview = app.render_template_composition(composition, dpi_cap=150)
    output = app.render_template_composition(composition)
    assert preview.size == (591, 874)
    assert output.size == (1181, 1748)
    for image in (preview, output):
        for row, expected in enumerate(colors):
            for x in (25, 75):
                actual = image.getpixel((round(image.width*x/100), round(image.height*(20 + row*31)/148)))
                assert actual == expected
        assert image.getpixel((round(image.width*0.5), round(image.height*0.5))) == (248, 244, 237)


def test_four_frame_4x3_template_geometry_and_registry():
    template = validate_template(json.loads(FOUR_FRAME_4X3_PATH.read_text()))
    assert template['default_fit_mode'] == 'fill'
    assert template['canvas'] == {'width': 100, 'height': 148, 'unit': 'mm', 'background': '#f8f4ed'}
    left, right = template['cells'][:4], template['cells'][4:]
    assert len(left) == len(right) == 4
    for row, (a, b) in enumerate(zip(left, right)):
        assert (a['x'], b['x']) == (4, 54)
        assert (a['y'], b['y']) == (5 + row * 34, 5 + row * 34)
        assert (a['width'], a['height']) == (b['width'], b['height']) == (42, 31.5)
        assert a['width'] * 3 == a['height'] * 4
    assert left[-1]['y'] + left[-1]['height'] == 138.5
    result = app.app.test_client().get('/layout_templates')
    assert result.status_code == 200
    assert any(item['id'] == template['id'] and len(item['cells']) == 8 for item in result.json['templates'])


def test_four_frame_4x3_preview_and_export_draw_all_images(tmp_path, monkeypatch):
    template = validate_template(json.loads(FOUR_FRAME_4X3_PATH.read_text()))
    monkeypatch.setattr(app, 'UPLOAD_DIR', str(tmp_path))
    colors = [(230, 10, 10), (10, 180, 10), (10, 10, 230), (230, 210, 10)]
    for index, color in enumerate(colors):
        Image.new('RGB', (120, 90), color).save(tmp_path / f'{index}.png')
    assignments = {cell['id']: {'path': f'{index % 4}.png', 'auto_rotate': False}
                   for index, cell in enumerate(template['cells'])}
    composition = {'template': template,
                   'config': {'width': 148/25.4, 'height': 100/25.4, 'orientation': 'portrait', 'dpi': 300, 'fit_mode': 'fill'},
                   'assignments': assignments}
    preview = app.render_template_composition(composition, dpi_cap=150)
    output = app.render_template_composition(composition)
    assert preview.size == (591, 874)
    assert output.size == (1181, 1748)
    for image in (preview, output):
        for row, expected in enumerate(colors):
            for x in (25, 75):
                actual = image.getpixel((round(image.width*x/100), round(image.height*(20.75 + row*34)/148)))
                assert actual == expected
        assert image.getpixel((round(image.width*0.5), round(image.height*0.5))) == (248, 244, 237)
