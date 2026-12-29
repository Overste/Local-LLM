import sys

sys.path.insert(0, ".")
from hc.lib.string import match_keywords


def fail(reason):
    print(reason)
    sys.exit(1)


CASES = [
    ("Backup ERROR on disk 1", "error", True),
    ("backup error on disk 1", "ERROR", True),
    ("Backup failed", "success, FAILED", True),
    ("Backup done", "error,failed", False),
    ("Backup done", "", False),
    ("Backup done", " , ", False),
]

for text, keywords, expected in CASES:
    if match_keywords(text, keywords) is not expected:
        fail(f"keywords {keywords!r} in {text!r}: expected {expected}")
