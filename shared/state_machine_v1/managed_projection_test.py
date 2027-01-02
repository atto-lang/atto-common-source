"""Check both JVM host emitters in isolation. No Truffle or AOT claims."""
import argparse
from hashlib import sha256
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

# The Java emitter in portable.cpp is a reference target. It cannot stand in
# for either repository's MachineV1 implementation.
BACKENDS = ("atto-source.java", "atto-source.graal")
SOURCE = Path("src/main/java/dev/oreslang/launcher/MachineV1.java")
HARNESS = """package dev.oreslang.launcher;
public final class ProjectionDriver {
    public static void main(String[] args) throws Exception {
        System.exit(MachineV1.run(args));
    }
}
"""


def check(backend, source, checker):
    with TemporaryDirectory() as tmp:
        root = Path(tmp)
        driver = root / "ProjectionDriver.java"
        driver.write_text(HARNESS, encoding="utf-8")
        unit = root / SOURCE.name
        data = source.read_bytes()
        unit.write_bytes(data)
        print(backend, "host projection only", sha256(data).hexdigest(), flush=True)
        subprocess.run(["java", "-m", "jdk.compiler/com.sun.tools.javac.Main",
                        "-proc:none", "-cp", root, "-d", root, unit, driver],
                       cwd=root, check=True, timeout=60)
        suite = Path(__file__).resolve().with_name("target_test.py")
        subprocess.run([sys.executable, "-O", suite, "java", "java", "-cp", root,
                        "dev.oreslang.launcher.ProjectionDriver", "--machine-v1", checker],
                       cwd=root, check=True, timeout=300)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("checker", type=Path)
    parser.add_argument("parent", type=Path, help="directory containing both source repositories")
    args = parser.parse_args()
    checker = args.checker.resolve(strict=True)
    sources = {name: (args.parent / name / SOURCE).resolve(strict=True) for name in BACKENDS}
    if sources[BACKENDS[0]].samefile(sources[BACKENDS[1]]):
        parser.error("Java and Graal must use separate source files")
    failures = []
    for name, source in sources.items():
        try:
            check(name, source, checker)
        except (OSError, subprocess.SubprocessError) as error:
            print(name, error, file=sys.stderr)
            failures.append(name)
    if failures:
        raise SystemExit("failed host projections: " + ", ".join(failures))


if __name__ == "__main__":
    main()
