from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile, ZIP_DEFLATED, ZIP_STORED
import json
import sys

root = Path(__file__).resolve().parent
items = """manifest.json index.html style.css theme.js ui.mjs worker.js watchdog.js core.mjs daily.mjs daily-media.mjs local.mjs
vocab-core.mjs vocab-panel.mjs vocab-panel.css vocab-starter.mjs study-engine.mjs subtitles.mjs shadow.mjs
lookup.mjs qa-client.mjs qa.mjs PRIVACY.html
IELTS-ATTRIBUTION.txt MEDIA-ATTRIBUTION.md 先读我.txt
ai-daily.mjs ai-discover.mjs ai-catalog.example.json ai-catalog.starter.json
media/starter-hardware.webm media/starter-hardware.vtt media/listening-cover.webp
icons/listen-16.png icons/listen-32.png icons/listen-48.png icons/listen-128.png""".split()
checks = {
    'media/starter-hardware.webm':'68cd6b116e36eafbc01fe1cd2fc7b6714f0481641c03b97da465f4d306eb1a93',
    'media/starter-hardware.vtt':'22d9160f7422694cb1b25e7ccef45532680d0ca2afa476c3d1dfec570137f5be'}
version = json.loads((root / 'manifest.json').read_text(encoding='utf-8'))['version']
dest = Path(sys.argv[1] if len(sys.argv) > 1 else f'English-First-{version}-Windows-Trial.zip').resolve()
with TemporaryDirectory(dir=dest.parent) as staging:
    archive = Path(staging) / 'trial.zip'
    with ZipFile(archive, 'w', compression=ZIP_DEFLATED, compresslevel=9) as z:
        for name in items:
            p = root / name
            if not p.is_file() or p.is_symlink():
                raise SystemExit(f'Missing or unsafe: {name}')
            if name == 'media/starter-hardware.vtt':
                # Git on Windows can check this text file out with CRLF.
                z.writestr(name, p.read_bytes().replace(b'\r\n', b'\n'))
            else:
                z.write(p, name, compress_type=ZIP_STORED if name.endswith('.webm') else ZIP_DEFLATED)
    with ZipFile(archive) as z:
        if z.testzip() is not None or z.namelist() != items:
            raise SystemExit('Invalid release archive')
        for name, expected in checks.items():
            if sha256(z.read(name)).hexdigest() != expected:
                raise SystemExit(f'Unexpected bytes: {name}')
    archive.replace(dest)
print(dest, dest.stat().st_size, sha256(dest.read_bytes()).hexdigest())
