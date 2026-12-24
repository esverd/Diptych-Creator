"""Validation and discovery of rectangular photo layout templates."""
import json
import math
import re
from pathlib import Path

TEMPLATE_DIR = Path(__file__).parent / 'templates' / 'layouts'
_ID = re.compile(r'^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$')
_COLOR = re.compile(r'^#[0-9a-fA-F]{6}$')
MAX_CELLS = 24


def validate_template(data):
    """Return a normalized, self-contained template or raise ValueError."""
    if not isinstance(data, dict) or type(data.get('version')) is not int or data.get('version') != 1:
        raise ValueError('Template version must be 1')
    ident, name, canvas, cells = (data.get(k) for k in ('id', 'name', 'canvas', 'cells'))
    if not isinstance(ident, str) or not _ID.fullmatch(ident):
        raise ValueError('Template id must contain only letters, numbers, underscores or hyphens')
    if not isinstance(name, str) or not name.strip() or len(name) > 100:
        raise ValueError('Template name must contain 1 to 100 characters')
    if not isinstance(canvas, dict) or canvas.get('unit') not in ('mm', 'in', 'px'):
        raise ValueError('Canvas unit must be mm, in or px')
    def number(value, label, positive=False):
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
            raise ValueError(f'{label} must be a finite number')
        if (value <= 0 if positive else value < 0) or value > 100000:
            raise ValueError(f'{label} is outside the allowed range')
        return value
    width = number(canvas.get('width'), 'Canvas width', True)
    height = number(canvas.get('height'), 'Canvas height', True)
    background = canvas.get('background', '#ffffff')
    if not isinstance(background, str) or not _COLOR.fullmatch(background):
        raise ValueError('Canvas background must be a six-digit hex color')
    if not isinstance(cells, list) or not 1 <= len(cells) <= MAX_CELLS:
        raise ValueError(f'Template must have between 1 and {MAX_CELLS} cells')
    result = []
    seen = set()
    for cell in cells:
        if not isinstance(cell, dict) or not isinstance(cell.get('id'), str) or not _ID.fullmatch(cell['id']) or cell['id'] in seen:
            raise ValueError('Each cell needs a unique valid id')
        seen.add(cell['id'])
        x, y = (number(cell.get(k), f'Cell {k}') for k in ('x', 'y'))
        w, h = (number(cell.get(k), f'Cell {k}', True) for k in ('width', 'height'))
        if x + w > width + 1e-9 or y + h > height + 1e-9:
            raise ValueError(f"Cell {cell['id']} extends beyond the canvas")
        for other in result:
            if x < other['x'] + other['width'] and x + w > other['x'] and y < other['y'] + other['height'] and y + h > other['y']:
                raise ValueError(f"Cell {cell['id']} overlaps cell {other['id']}")
        result.append({'id': cell['id'], 'x': x, 'y': y, 'width': w, 'height': h})
    normalized = {'version': 1, 'id': ident, 'name': name.strip(),
                  'canvas': {'width': width, 'height': height, 'unit': canvas['unit'], 'background': background},
                  'cells': result}
    if 'default_fit_mode' in data:
        if data['default_fit_mode'] not in ('fill', 'fit'):
            raise ValueError('Default photo framing must be fill or fit')
        normalized['default_fit_mode'] = data['default_fit_mode']
    return normalized


def load_templates(directory=None):
    layouts, errors, ids = [], [], set()
    for path in sorted(Path(directory or TEMPLATE_DIR).glob('*.json')):
        try:
            if path.stat().st_size > 100_000:
                raise ValueError('Template file is too large')
            template = validate_template(json.loads(path.read_text(encoding='utf-8')))
            if template['id'] in ids:
                raise ValueError(f"Duplicate template id: {template['id']}")
            ids.add(template['id'])
            layouts.append(template)
        except (OSError, UnicodeError, ValueError, TypeError) as exc:
            errors.append({'file': path.name, 'error': str(exc)})
    return layouts, errors
