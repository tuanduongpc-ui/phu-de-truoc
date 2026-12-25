#!/usr/bin/env python3
"""Đóng gói bản phát hành: python3 tools/build.py <đường dẫn khóa .pem> "ghi chú bản mới"
Khóa .pem phải là khóa cũ, nếu không trình duyệt sẽ coi là tiện ích khác. Không đưa khóa lên GitHub."""
import hashlib, json, os, pathlib, shutil, subprocess, sys, zipfile
root = pathlib.Path(__file__).resolve().parent.parent
ext, dist, key, note = root / 'extension', root / 'dist', pathlib.Path(sys.argv[1]).resolve(), sys.argv[2]
man = json.loads((ext / 'manifest.json').read_text('utf-8')); ver = man['version']
der = subprocess.check_output(['openssl', 'pkey', '-in', str(key), '-pubout', '-outform', 'DER'])
import base64
assert base64.b64encode(der).decode() == man['key'], 'Sai khóa .pem'
app = ''.join(chr(97 + int(c, 16)) for c in hashlib.sha256(der).hexdigest()[:32])
dist.mkdir(exist_ok=True)
with zipfile.ZipFile(dist / 'phu-de-truoc.zip', 'w', zipfile.ZIP_DEFLATED) as z:
    for f in sorted(ext.rglob('*')):
        if f.is_file(): z.write(f, f.relative_to(ext).as_posix())
chrome = os.environ.get('CHROME') or shutil.which('google-chrome') or shutil.which('chromium')
crx = root / 'extension.crx'
subprocess.run([chrome, '--headless', '--no-sandbox', f'--pack-extension={ext}', f'--pack-extension-key={key}'], check=False, capture_output=True)
crx.replace(dist / 'phu-de-truoc.crx')
raw = 'https://raw.githubusercontent.com/tuanduongpc-ui/phu-de-truoc/main'
(root / 'updates.xml').write_text(f"""<?xml version='1.0' encoding='UTF-8'?>
<gupdate xmlns='http://www.google.com/update2/response' protocol='2.0'>
  <app appid='{app}'>
    <updatecheck codebase='{raw}/dist/phu-de-truoc.crx' version='{ver}' />
  </app>
</gupdate>
""", 'utf-8')
(root / 'version.json').write_text(json.dumps({'version': ver, 'note': note}, ensure_ascii=False, indent=2) + '\n', 'utf-8')
print(app, ver)
