"""Read an authorized local document and emit a private /documents request on stdout."""
import argparse
import hashlib
import json
from pathlib import Path
from PIL import Image
from pypdf import PdfReader
from rapidocr_onnxruntime import RapidOCR

def extract(path):
    if path.stat().st_size > 8_000_000:
        raise ValueError("Maximum input size is 8 MB.")
    if path.suffix.lower() == ".pdf":
        reader = PdfReader(path)
        if reader.is_encrypted or len(reader.pages) > 25:
            raise ValueError("Provide an unlocked PDF of at most 25 pages.")
        text = "\n".join(page.extract_text() or "" for page in reader.pages)
    else:
        with Image.open(path, formats=("JPEG", "PNG")) as image:
            if image.format not in {"JPEG", "PNG"} or image.width * image.height > 8_000_000:
                raise ValueError("Provide a JPEG or PNG up to 8 megapixels.")
            result, _ = RapidOCR(intra_op_num_threads=1, inter_op_num_threads=1)(image.convert("RGB"))
            text = "\n".join(line[1] for line in result or [])
    if not text.strip() or len(text) > 12000:
        raise ValueError("Review the source or split into smaller sections.")
    return dict(requestId=hashlib.sha256(path.read_bytes()).hexdigest(), title=path.name[:160],
                source=path.name[:160], body=text)

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file", type=Path)
    print(json.dumps(extract(parser.parse_args().file)))
