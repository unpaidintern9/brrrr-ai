"""Evaluate numeric field retention in two synthetic real estate documents."""
from pathlib import Path
from tempfile import TemporaryDirectory
from time import monotonic
import json
from PIL import Image,ImageDraw,ImageFont
from extract import extract

docs = {
 'materials-invoice': [
  'MATERIALS INVOICE 1048', 'Project: Oak duplex, unit B', 'Issued 2026-12-10',
  'Item                      Quantity    Unit price    Amount',
  'Drywall sheet                  12          18.50      222.00',
  'Joint compound                  3          24.00       72.00',
  'Subtotal 294.00', 'Sales tax 23.52', 'TOTAL DUE 317.52'],
 'rehab-bid': [
  'CONTRACTOR ESTIMATE 2180', 'Project: Pine cottage', 'Scope: work only in upstairs bath',
  'Demolition labor     640.00', 'Backer board         420.00', 'Tile installation   1840.00',
  'Base bid            2900.00','Optional fixtures    375.00','Excludes permit fees and sales tax.']
}
def evaluate():
 fontfile=next(p for p in ['/System/Library/Fonts/Supplemental/Courier New.ttf','/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf'] if Path(p).exists())
 font=ImageFont.truetype(fontfile,30)
 with TemporaryDirectory() as tmp:
  for name,lines in docs.items():
   path=Path(tmp)/(name+'.png');image=Image.new('RGB',(1150,550),'white');draw=ImageDraw.Draw(image)
   for i,line in enumerate(lines):draw.text((28,20+i*52),line,font=font,fill='black')
   image.save(path);start=monotonic();text=extract(path)['body'];elapsed=monotonic()-start
   import re
   expected=set(re.findall(r'\b\d+\.\d{2}\b',' '.join(lines)));found=expected.intersection(re.findall(r'\b\d+\.\d{2}\b',text))
   print(json.dumps(dict(document=name,expectedAmounts=len(expected),exactAmounts=len(found),missing=sorted(expected-found),seconds=round(elapsed,3))))
if __name__=='__main__':
 evaluate()
