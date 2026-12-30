"""Fail-closed host-only gate for the pinned candidate translation proof."""
import hashlib
import subprocess
import sys
from pathlib import Path

MODEL = Path(__file__).with_name('checked-extraction-translation.smt2')
BLOB = '5addc5df8c6a6873e6f0249d1842904a16a0717b'
EXPECTED = (
    ('P01 Option admission iff independent row', 'unsat'),
    ('P02 Result admission iff independent row', 'unsat'),
    ('P03 only admitted rows translate', 'unsat'),
    ('P04 payload identity retained; Option has no payload', 'unsat'),
    ('P05 candidate outputs exclude numeric and absence ranges', 'unsat'),
    ('N01 omitting trust admits unauthorized Option', 'sat'),
    ('N02 code-only classification confuses numeric or unknown kind', 'sat'),
    ('N03 ignoring ownership admits unowned Result payload', 'sat'),
    ('N04 discarding payload changes a valid nonzero Result', 'sat'),
)


def validate(returncode, stdout, stderr):
    expected = '\n'.join(value for pair in EXPECTED for value in pair)
    if returncode != 0 or stderr.strip() or stdout.strip() != expected:
        raise ValueError('solver output does not match all nine ordered obligations')


def self_test():
    good = '\n'.join(value for pair in EXPECTED for value in pair) + '\n'
    validate(0, good, '')
    controls = [
        (0, good.replace('unsat', 'sat', 1), ''),
        (0, good.replace('\nsat\n', '\nunknown\n', 1), ''),
        (0, good.rsplit('\n', 2)[0], ''),
        (0, good + 'sat\n', ''),
        (0, good.replace('P01', 'P02', 1), ''),
        (0, good, 'warning: incomplete'),
        (1, good, ''),
    ]
    for control in controls:
        try:
            validate(*control)
        except ValueError:
            continue
        raise AssertionError('invalid solver transcript admitted')
    print('receipt gate self-test: 7/7 negative controls rejected')


def main():
    self_test()
    if sys.argv[1:] == ['--self-test']:
        return
    if sys.argv[1:]:
        raise ValueError('usage: verify-checked-extraction-smt.py [--self-test]')
    data = MODEL.read_bytes()
    blob = hashlib.sha1(b'blob ' + str(len(data)).encode() + b'\0' + data).hexdigest()
    if blob != BLOB:
        raise ValueError('reviewed SMT source blob mismatch')
    # Feed verified bytes, not a second read of the file.
    result = subprocess.run(['z3', '-in', '-smt2'], input=data.decode('utf-8'),
                            capture_output=True, text=True, timeout=30, check=False)
    validate(result.returncode, result.stdout, result.stderr)
    print(result.stdout, end='')
    print('HOST_ONLY: 5 proof obligations and 4 negative controls; no guest proof')


if __name__ == '__main__':
    main()
