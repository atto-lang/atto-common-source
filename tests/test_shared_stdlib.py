import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


TOOL = Path(__file__).resolve().parents[1] / "tools" / "shared-stdlib.py"
SOURCE = "stdlib/core/cmp.atto"
OUTPUT = "library/core/cmp.atto"
LOCK = "vendor/atto-stdlib/lock.json"
EXTENSION = "vendor/atto-stdlib/extensions/core/cmp.atto.inc"
CANONICAL = b"define module cmp as\n  pub fnc compare(): int { return 0; }\nend\n"
LOCAL = b"  pub fnc local_compare(): int { return 1; }\n"


class SharedStdlibTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        directory = Path(self.temp.name)
        self.upstream = directory / "common"
        self.compiler = directory / "compiler"
        self.upstream.mkdir()
        self.compiler.mkdir()
        self.git("init", "-q")
        self.write(self.upstream / SOURCE, CANONICAL)
        self.git("add", ".")
        self.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid",
                 "commit", "-qm", "add comparison")

    def git(self, *args):
        subprocess.run(["git", "-C", self.upstream, *args], check=True, capture_output=True)

    @staticmethod
    def write(path, data):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)

    def run_tool(self, *args, ok=True):
        result = subprocess.run([sys.executable, TOOL, "--compiler", self.compiler, *args],
                                capture_output=True, text=True)
        self.assertEqual(result.returncode, 0 if ok else 1, result.stderr)
        return result

    def sync(self, extension=False):
        unit = {"source": SOURCE, "output": OUTPUT}
        if extension:
            unit["extension"] = EXTENSION
            self.write(self.compiler / EXTENSION, LOCAL)
        config = {"version": 1, "upstream": None, "units": [unit]}
        self.write(self.compiler / LOCK, json.dumps(config).encode())
        self.run_tool("sync", "--upstream", self.upstream, "--revision", "HEAD")

    def test_whole_source_pins_git_bytes_instead_of_working_copy(self):
        self.write(self.upstream / SOURCE, b"dirty working copy\n")
        self.sync()
        self.assertEqual((self.compiler / OUTPUT).read_bytes(), CANONICAL)
        self.run_tool("check")
        self.run_tool("check", "--upstream", self.upstream)

    def test_extension_preserves_shared_body_and_detects_drift(self):
        self.sync(extension=True)
        effective = CANONICAL.removesuffix(b"end\n") + LOCAL + b"end\n"
        self.assertEqual((self.compiler / OUTPUT).read_bytes(), effective)
        self.run_tool("check", "--upstream", self.upstream)
        for path in (self.compiler / OUTPUT, self.compiler / EXTENSION,
                     self.compiler / "vendor/atto-stdlib/upstream" / SOURCE):
            original = path.read_bytes()
            path.write_bytes(original + b"// drift\n")
            self.run_tool("check", ok=False)
            path.write_bytes(original)
        self.run_tool("check")

    def test_check_against_upstream_rejects_misattributed_tree(self):
        self.sync()
        path = self.compiler / LOCK
        lock = json.loads(path.read_bytes())
        lock["upstream"]["tree"] = "0" * 40
        path.write_text(json.dumps(lock), encoding="utf-8")
        result = self.run_tool("check", "--upstream", self.upstream, ok=False)
        self.assertIn("upstream tree differs", result.stderr)

    def test_sync_retains_explicit_variant_and_checks_its_hash(self):
        path = self.compiler / OUTPUT
        variant = b"define module cmp as\n" + LOCAL + b"end\n"
        self.write(path, variant)
        config = {"version": 1, "upstream": None, "units": [
            {"source": SOURCE, "output": OUTPUT, "variant_reason": "Target scalar primitive"}
        ]}
        self.write(self.compiler / LOCK, json.dumps(config).encode())
        self.run_tool("sync", "--upstream", self.upstream, "--revision", "HEAD")
        self.assertEqual(path.read_bytes(), variant)
        self.run_tool("check", "--upstream", self.upstream)
        path.write_bytes(CANONICAL)
        self.run_tool("check", ok=False)


if __name__ == "__main__":
    unittest.main()
