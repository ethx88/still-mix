"""Tests for private launch staging, with no project/audio access."""
import json
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
from session import stage_ui

class PrivateSession(unittest.TestCase):
    def test_stage_confines_host_port_and_paths(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td) / 'source'
            fixtures = root / 'UI'
            fixtures.mkdir(parents=True)
            (fixtures/'nsh.json').write_text('{"capabilities":{"network":{"http":[{"host":"example.org"}]}}}')
            (fixtures/'connection.ts').write_text('DO NOT COPY')
            (fixtures/'fixture.test.tsx').write_text('DO NOT COPY')
            work = Path(td)/'work'
            work.mkdir()
            ui = stage_ui(root, work, 12345, 'c'*64)
            manifest = json.loads((ui/'nsh.json').read_text())
            self.assertEqual((ui/'connection.ts').stat().st_mode & 0o777, 0o600)
            self.assertNotIn('DO NOT COPY', (ui/'connection.ts').read_text())
            self.assertTrue(all(r['host'] == '127.0.0.1' and r['port'] == 12345
                                for r in manifest['capabilities']['network']['http']))
            self.assertEqual([r['pathPrefix'] for r in manifest['capabilities']['network']['http']],
                             ['/api/', '/media/'])
            self.assertFalse((ui/'fixture.test.tsx').exists())
            self.assertEqual((fixtures/'connection.ts').read_text(), 'DO NOT COPY')
    def test_reject_unsafe_token(self):
        with self.assertRaises(ValueError):
            stage_ui(ROOT, ROOT, 8123, 'unsafe')

if __name__ == '__main__':
    unittest.main()
