"""Offline extraction only; never install dependencies or run package scripts."""
from pathlib import Path, PurePosixPath
from base64 import b64decode
from hashlib import sha512
from tarfile import open as archive

if Path.cwd() != Path(__file__).resolve().parents[7] / 'tmp/f-opencut':
    raise ValueError('Expected isolated fixture')

lock = Path('source/bun.lock').read_text(encoding='utf8')
for name in ['opencut-wasm', 'mediabunny', 'soundtouchjs', 'culori', 'eventemitter3', '@hugeicons/core-free-icons']:
    row = next(line for line in lock.splitlines() if line.startswith(f'    "{name}": ["{name}@'))
    path = Path('dist-' + name.split('/')[-1] + '.tgz')
    expected = b64decode(row.split('sha512-')[-1].split('"')[0], validate=True)
    if sha512(path.read_bytes()).digest() != expected:
        raise ValueError(f'{name} does not match Classic bun.lock')
    root = Path('node_modules', name)
    with archive(path, 'r:gz') as tar:
        for item in tar:
            if not item.isfile():
                continue
            dest = root / PurePosixPath(item.name).relative_to('package')
            if not dest.resolve().is_relative_to(root.resolve()):
                raise ValueError('Unsafe package path')
            dest.parent.mkdir(exist_ok=True, parents=True)
            dest.write_bytes(tar.extractfile(item).read())
