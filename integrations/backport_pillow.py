"""Rebuild the isolated OCR environment's affected optional native module from pinned source."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sysconfig
import tarfile
import tempfile
import urllib.request
from PIL import _imagingmath, __version__

def checked(url, digest):
    data = urllib.request.urlopen(url, timeout=60).read()
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError("Source checksum differs")
    return data

if __name__ == "__main__":
    if __version__ != "13.0.0":
        raise RuntimeError("Review against the installed Pillow version")
    archive = checked("https://files.pythonhosted.org/packages/ce/a4/9cc30690a394a8305e8be4c9036aa16d0dfddadd09079860b582f562496d/pillow-13.0.0.tar.gz", "cdcd1ba258178f7356d74170c9a81ba4eab6a5d55748bc402a5a2a6fe6be3510")
    fixed = checked("https://raw.githubusercontent.com/python-pillow/Pillow/f1d7ae17507a9131ee5f7599dd045a6ef4d40e08/src/_imagingmath.c","f0a2b2b6be3127f25d3e03abcbfc6d0fe91832d81a6ca02a19d71e7c19e00d2a").decode()
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        (root/"pillow.tgz").write_bytes(archive)
        with tarfile.open(root/"pillow.tgz") as tg:
            tg.extractall(root, members=[m for m in tg if m.isfile() and m.name.startswith("pillow-13.0.0/src/") and (m.name.endswith(".h") or m.name.endswith("/_imagingmath.c"))], filter="data")
        source = root/"pillow-13.0.0/src/_imagingmath.c"
        original = source.read_text()
        start, end = "#define DIV_I(", "static int\npowi("
        source.write_text(original[:original.index(start)] + fixed[fixed.index(start):fixed.index(end)] + original[original.index(end):])
        target = Path(_imagingmath.__file__)
        candidate = target.with_suffix(".new")
        linker = sysconfig.get_config_var("LDSHARED").split()
        subprocess.run([*linker,"-fPIC","-O2","-I"+sysconfig.get_path("include"),str(source),"-o",str(candidate)],check=True)
        os.replace(candidate,target)
        print(json.dumps({"pillow":__version__,"fix":"f1d7ae17507a9131ee5f7599dd045a6ef4d40e08","module_sha256":hashlib.sha256(target.read_bytes()).hexdigest()}))
