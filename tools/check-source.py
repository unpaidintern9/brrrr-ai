"""Check staged or tracked files against the source-only publication manifest."""
from pathlib import Path
import re
import subprocess
paths = subprocess.check_output(['git','ls-files','-z']).decode().split('\0')
sensitive = re.compile(r'-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----|(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{50,}|AKIA[0-9A-Z]{16})')
for item in filter(None,paths):
    p = Path(item)
    if any(d in p.parts for d in ['node_modules','runtime','evidence','backup','backups','rollback','.wrangler','patch','dist']) or p.name.startswith(('.env','.dev.vars')) or p.suffix in {'.zip','.tgz','.sqlite','.db','.pem','.key','.pdf','.csv'}:
        raise SystemExit('Private or generated path: '+item)
    if p.suffix=='.json' and p.name not in {'package.json','package-lock.json','upstream-lock.json'}:
        raise SystemExit('Unexpected data file: '+item)
    contents=subprocess.check_output(['git','show',':'+item]).decode()
    if sensitive.search(contents):
        raise SystemExit('Sensitive content pattern: '+item)
print('Source publication check passed.')
