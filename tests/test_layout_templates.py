import copy
import io
import json
import time

import pytest
from PIL import Image

import app as server
from layout_templates import load_templates, validate_template


@pytest.fixture
def template():
    return {'version': 1, 'id': 'unequal', 'name': 'Unequal',
            'canvas': {'width': 6, 'height': 4, 'unit': 'in', 'background': '#ffffff'},
            'cells': [{'id': 'left', 'x': 0, 'y': 0, 'width': 3, 'height': 4},
                      {'id': 'top', 'x': 3, 'y': 0, 'width': 3, 'height': 2},
                      {'id': 'bottom', 'x': 3, 'y': 2, 'width': 3, 'height': 2}]}


def test_discovery_reports_bad_files_and_keeps_valid(tmp_path, template):
    (tmp_path / 'good.json').write_text(json.dumps(template))
    (tmp_path / 'bad.json').write_text('{')
    (tmp_path / 'duplicate.json').write_text(json.dumps(template))
    layouts, errors = load_templates(tmp_path)
    assert len(layouts) == 1 and len(errors) == 2


@pytest.mark.parametrize('change', [
    lambda t: t['cells'].append(copy.deepcopy(t['cells'][0])),
    lambda t: t['cells'][1].update(x=2),
    lambda t: t['cells'][1].update(width=99),
    lambda t: t['canvas'].update(width=float('nan')),
    lambda t: t['canvas'].update(background='red'),
    lambda t: t['canvas'].update(unit='miles'),
    lambda t: t.update(default_fit_mode='stretch'),
    lambda t: t.update(cells=[]),
])
def test_validation_rejects_bad_geometry(template, change):
    change(template)
    with pytest.raises(ValueError):
        validate_template(template)


def test_preview_and_export_share_template_geometry(tmp_path, monkeypatch, template):
    uploads = tmp_path / 'uploads'
    uploads.mkdir()
    monkeypatch.setattr(server, 'UPLOAD_DIR', str(uploads))
    monkeypatch.setattr(server, 'OUTPUT_DIR_BASE', str(tmp_path / 'out'))
    for name, color in [('red.png', 'red'), ('blue.png', 'blue'), ('green.png', 'green')]:
        Image.new('RGB', (60, 40), color).save(uploads / name)
    composition = {'template': template, 'config': {'width': 6, 'height': 4, 'dpi': 100, 'fit_mode': 'fill'},
                   'assignments': {'left': {'path': 'red.png', 'auto_rotate': False},
                                   'top': {'path': 'blue.png', 'auto_rotate': False},
                                   'bottom': {'path': 'green.png', 'auto_rotate': False}}}
    client = server.app.test_client()
    preview = client.post('/get_wysiwyg_preview', json={'diptych': composition})
    assert preview.status_code == 200
    start = client.post('/generate_diptychs', json={'pairs': [{'composition': composition}], 'zip': False})
    assert start.status_code == 200
    job = start.json['job_id']
    for _ in range(100):
        progress = client.get('/get_generation_progress', query_string={'job_id': job}).json
        if progress['done']:
            break
        time.sleep(.02)
    assert progress['done'] and not progress['error']
    result = client.get('/finalize_download', query_string={'job_id': job}).json
    with Image.open(io.BytesIO(preview.data)) as p, Image.open(result['download_paths'][0]) as exported:
        assert p.size == exported.size == (600, 400)
        for point, channel in [((150, 200), 0), ((450, 100), 2), ((450, 300), 1)]:
            assert p.getpixel(point)[channel] > 100
            assert exported.getpixel(point)[channel] > 100


def test_template_rejects_unknown_assignment_and_distortion(template):
    composition = {'template': template, 'config': {'width': 6, 'height': 4, 'dpi': 100},
                   'assignments': {'unknown': {'path': 'x'}}}
    with pytest.raises(ValueError, match='assignments'):
        server.render_template_composition(composition)
    composition['assignments'] = {'left': {'path': 'x'}}
    composition['config']['height'] = 3
    with pytest.raises(ValueError, match='proportions'):
        server.render_template_composition(composition)


def test_preview_scales_geometry_and_keeps_empty_cells(tmp_path, monkeypatch, template):
    monkeypatch.setattr(server, 'UPLOAD_DIR', str(tmp_path))
    Image.new('RGB', (20, 20), 'red').save(tmp_path / 'red.png')
    composition = {'template': template, 'config': {'width': 6, 'height': 4, 'dpi': 300, 'fit_mode': 'fill'},
                   'assignments': {'left': {'path': 'red.png', 'auto_rotate': False}, 'top': None, 'bottom': None}}
    preview = server.render_template_composition(composition, dpi_cap=150)
    output = server.render_template_composition(composition)
    assert preview.size == (900, 600)
    assert output.size == (1800, 1200)
    for image in (preview, output):
        assert image.getpixel((image.width // 4, image.height // 2))[0] > 240
        assert min(image.getpixel((3 * image.width // 4, image.height // 4))) > 240


def test_missing_photo_and_oversized_output_are_rejected(tmp_path, monkeypatch, template):
    monkeypatch.setattr(server, 'UPLOAD_DIR', str(tmp_path))
    composition = {'template': template, 'config': {'width': 6, 'height': 4, 'dpi': 300},
                   'assignments': {'left': {'path': 'missing.png'}}}
    with pytest.raises(FileNotFoundError):
        server.render_template_composition(composition)
    composition['config']['width'] = 1e308
    with pytest.raises(ValueError, match='dimensions'):
        server.render_template_composition(composition)


def test_portrait_template_uses_final_canvas_orientation(tmp_path, monkeypatch):
    monkeypatch.setattr(server, 'UPLOAD_DIR', str(tmp_path))
    Image.new('RGB', (20, 20), 'blue').save(tmp_path / 'blue.png')
    template = {'version': 1, 'id': 'portrait', 'name': 'Portrait',
                'canvas': {'width': 2, 'height': 3, 'unit': 'in', 'background': '#ffffff'},
                'cells': [{'id': 'photo', 'x': 0, 'y': 0, 'width': 2, 'height': 3}]}
    composition = {'template': template, 'config': {'width': 3, 'height': 2, 'dpi': 100, 'orientation': 'portrait'},
                   'assignments': {'photo': {'path': 'blue.png', 'auto_rotate': False}}}
    assert server.render_template_composition(composition).size == (200, 300)


def test_template_export_preserves_normalized_exif(tmp_path, monkeypatch, template):
    monkeypatch.setattr(server, 'UPLOAD_DIR', str(tmp_path))
    monkeypatch.setattr(server, 'OUTPUT_DIR_BASE', str(tmp_path / 'out'))
    image = Image.new('RGB', (30, 20), 'red')
    exif = image.getexif()
    exif[274] = 6
    exif[270] = 'Template test'
    image.save(tmp_path / 'exif.jpg', exif=exif)
    composition = {'template': template,
                   'config': {'width': 6, 'height': 4, 'dpi': 20, 'preserve_exif': True},
                   'assignments': {'left': {'path': 'exif.jpg', 'auto_rotate': False}}}
    client = server.app.test_client()
    job = client.post('/generate_diptychs', json={'pairs': [{'composition': composition}], 'zip': False}).json['job_id']
    for _ in range(100):
        progress = client.get('/get_generation_progress', query_string={'job_id': job}).json
        if progress['done']:
            break
        time.sleep(.02)
    assert progress['done'] and not progress['error']
    path = client.get('/finalize_download', query_string={'job_id': job}).json['download_paths'][0]
    with Image.open(path) as output:
        assert output.getexif()[274] == 1
        assert output.getexif()[270] == 'Template test'
