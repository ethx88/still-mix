"""Tests for private launch staging, with no project/audio access."""
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
from session import macos_package_command, require_nsh, stage_ui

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
    def test_requires_longbridge_stable_nsh_0_10(self):
        with patch("session.shutil.which", return_value="/fixture/nsh"), patch("session.sp.check_output") as version:
            for stable in ["nsh 0.10.0 (138a434)\n", "nsh 0.10.2\n"]:
                version.return_value = stable
                self.assertEqual(require_nsh(), "/fixture/nsh")
                version.assert_called_with(["/fixture/nsh", "--version"], text=True)
            for old_or_other in ["nsh 0.9.0 (24aaed6)", "nsh 0.11.0", "nsh 0.10.0-nightly", "Unix shell"]:
                version.return_value = old_or_other
                with self.assertRaisesRegex(RuntimeError, r"0\.10\.x"):
                    require_nsh()
        with patch("session.shutil.which", return_value=None):
            with self.assertRaisesRegex(RuntimeError, "Longbridge"):
                require_nsh()

    def test_native_package_preserves_ad_hoc_signing(self):
        cmd = macos_package_command("/fixture/nsh", Path("/fixture/local app"))
        self.assertEqual(cmd, ["/fixture/nsh", "package", ".", "--target", "macos", "--name", "Stillmix",
                               "--id", "com.stillmix.studio", "--sign", "-", "-o", "/fixture/local app"])

    def test_reject_unsafe_token(self):
        with self.assertRaises(ValueError):
            stage_ui(ROOT, ROOT, 8123, 'unsafe')

if __name__ == '__main__':
    unittest.main()
