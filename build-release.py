from hashlib import sha256
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED, ZIP_STORED
import json, sys

root = Path(__file__).resolve().parent
items = """manifest.json index.html style.css theme.js ui.mjs worker.js watchdog.js core.mjs daily.mjs daily-media.mjs local.mjs
vocab-core.mjs vocab-panel.mjs vocab-panel.css vocab-starter.mjs study-engine.mjs subtitles.mjs shadow.mjs
lookup.mjs qa-client.mjs qa.mjs PRIVACY.html
IELTS-ATTRIBUTION.txt MEDIA-ATTRIBUTION.md README.md RELEASE-CHECKLIST.md
ai-daily.mjs ai-discover.mjs ai-catalog.example.json ai-catalog.starter.json
media/starter-hardware.webm media/starter-hardware.vtt test-fixtures/starter.zh-Hans.vtt
release.test.mjs subtitles.test.mjs shadow.test.mjs lookup.test.mjs qa.test.mjs worker.test.mjs ai-daily.test.mjs ai-discover.test.mjs ai-peer.test.mjs build-release.py""".split()
checks = {
    'media/starter-hardware.webm':'68cd6b116e36eafbc01fe1cd2fc7b6714f0481641c03b97da465f4d306eb1a93',
    'media/starter-hardware.vtt':'22d9160f7422694cb1b25e7ccef45532680d0ca2afa476c3d1dfec570137f5be'}
for path, expected in checks.items():
    if sha256((root / path).read_bytes()).hexdigest() != expected:
        raise SystemExit(f'Unexpected bytes: {path}')
version = json.loads((root/'manifest.json').read_text())['version']
dest = Path(sys.argv[1] if len(sys.argv)>1 else f'English-First-{version}-Preview.zip').resolve()
with ZipFile(dest, 'w', compression=ZIP_DEFLATED, compresslevel=9) as z:
    for name in items:
        p = root / name
        if not p.is_file() or p.is_symlink():
            raise SystemExit(f'Missing or unsafe: {name}')
        z.write(p, f'English-First-{version}/{name}', compress_type=ZIP_STORED if name.endswith('.webm') else ZIP_DEFLATED)
with ZipFile(dest) as z:
    assert z.testzip() is None and len(z.infolist()) == len(items)
print(dest, dest.stat().st_size, sha256(dest.read_bytes()).hexdigest())
