"""Keep integration tests away from real cached uploads and Downloads."""
import os
import tempfile

_test_storage = tempfile.TemporaryDirectory(prefix='diptych-tests-')


def pytest_configure():
    import app
    app.BASE_CACHE_DIR = os.path.join(_test_storage.name, 'cache')
    app.UPLOAD_DIR = os.path.join(app.BASE_CACHE_DIR, 'uploads')
    app.THUMB_CACHE_DIR = os.path.join(app.BASE_CACHE_DIR, 'thumbnails')
    app.OUTPUT_DIR_BASE = os.path.join(_test_storage.name, 'outputs')
    app.ensure_cache_dirs()


def pytest_unconfigure():
    import app
    app.executor.shutdown(wait=True)
    _test_storage.cleanup()
