import tempfile
import unittest
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, NameObject, DictionaryObject
from extract import extract

class ExtractionTest(unittest.TestCase):
    def test_invoice_image(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / 'synthetic.png'
            image = Image.new('RGB', (670, 140), 'white')
            font = ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial.ttf', 38)
            ImageDraw.Draw(image).text((20, 25), 'INVOICE TOTAL 123.45', font=font, fill='black')
            image.save(p)
            self.assertIn('123.45', extract(p)['body'])

    def test_pdf_text(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / 'synthetic.pdf'
            writer = PdfWriter()
            page = writer.add_blank_page(400, 300)
            font = DictionaryObject({NameObject('/Type'):NameObject('/Font'),NameObject('/Subtype'):NameObject('/Type1'),NameObject('/BaseFont'):NameObject('/Helvetica')})
            page[NameObject('/Resources')] = DictionaryObject({NameObject('/Font'):DictionaryObject({NameObject('/F1'):font})})
            stream = DecodedStreamObject()
            stream.set_data(b'BT /F1 18 Tf 20 250 Td (Estimate 240.00) Tj ET')
            page[NameObject('/Contents')] = writer._add_object(stream)
            writer.write(p)
            self.assertIn('Estimate 240.00', extract(p)['body'])
