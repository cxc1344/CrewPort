"""Check the packaged launcher, native loaders, and joined runtime slices."""
import zipfile, hashlib, json, sys
from pathlib import Path
p = Path(sys.argv[1])
root = Path(__file__).resolve().parents[1]
with zipfile.ZipFile(p) as f:
    bad = f.testzip()
    if bad:
        raise ValueError("corrupt entry: " + bad)
    for asset in ['index.html','team.html','team.js','team.css']:
        if f.read('assets/'+asset) != (root/'app/src/main/assets'/asset).read_bytes():
            raise ValueError("stale asset: " + asset)
    if 'remote' in p.name:
        assert 'assets/runtime/engine.json' not in f.namelist()
    else:
        data=json.loads(f.read('assets/runtime/engine.json'))
        for lib in ['libproot','libproot-loader','libtalloc','libandroid-shmem']:
            assert f.read('lib/'+data['abi']+'/'+lib+'.so')[:4]==b'\x7fELF'
        sha=hashlib.sha256()
        for i in range(data['parts']):
            sha.update(f.read('assets/runtime/rootfs-%03d.cpbin'%i))
        if sha.hexdigest()!=data['sha256']:
            raise ValueError('runtime SHA-256 mismatch')
        print('Runtime digest verified',data)
print('OK',p)
