"""Saving files so that a crash can't leave half of one behind."""

import json
import os


def write_text(path, text):
    """Write to a second file and swap it in. Until the swap, the old file is still there."""
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + ".tmp")
    with open(temp, "wb") as f:
        f.write(text.encode("utf-8"))
        f.flush()
        os.fsync(f.fileno())  # or a power cut could swap in an empty file
    temp.replace(path)


def write_json(path, value):
    write_text(path, json.dumps(value, ensure_ascii=False, indent=2) + "\n")
