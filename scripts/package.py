"""Build and verify a redistributable host from the runner's installed Node."""
import hashlib
import json
import os
from pathlib import Path
import platform
import shutil
import socket
import subprocess
import tempfile
import time
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parents[1]
VERSION = json.loads((ROOT / 'package.json').read_text())['version']
HOST = platform.system()
ARCH = subprocess.check_output(['node', '-p', 'process.arch'], text=True).strip()
expected = os.environ.get('SECOND_LIFE_EXPECTED_ARCH')
if expected and ARCH != expected.lower():
    raise RuntimeError(f'Expected a {expected} runtime, found {ARCH}')
DIST = ROOT / 'dist'
DIST.mkdir(exist_ok=True)

def launch_file(path, content):
    path.write_text(content, encoding='utf-8')
    path.chmod(0o755)

def smoke(folder, exe, monitor_state=None):
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
    command = [str(folder / exe), 'bin/secondlife.mjs', '--port', str(port)]
    if monitor_state:
        command.extend(['--extend', '--display-width', '1280', '--display-height', '720'])
    log = tempfile.TemporaryFile()
    process = subprocess.Popen(command, cwd=folder, stdout=log, stderr=subprocess.STDOUT)
    try:
        for attempt in range(100):
            if process.poll() is not None:
                raise RuntimeError('Packaged server exited during startup')
            try:
                with urllib.request.urlopen(f'http://127.0.0.1:{port}/host', timeout=2) as response:
                    assert b'Pair a device' in response.read()
                origin = f'http://127.0.0.1:{port}'
                if monitor_state:
                    with urllib.request.urlopen(origin + '/api/host/info', timeout=2) as response:
                        state = json.load(response).get('nativeDisplay')
                    if state != monitor_state:
                        time.sleep(0.2)
                        continue
                request = urllib.request.Request(origin + '/api/host/session',
                    data=b'{"capability":"display"}',
                    headers={'Origin': origin, 'Content-Type': 'application/json'})
                with urllib.request.urlopen(request, timeout=2) as response:
                    assert response.status == 201 and json.load(response)['invite']
                return
            except OSError:
                time.sleep(0.1)
        raise RuntimeError('Packaged server did not start')
    finally:
        process.terminate()
        try:
            process.wait(timeout=20)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()
            raise RuntimeError('Packaged server did not terminate gracefully')
        finally:
            log.seek(0)
            print(log.read().decode('utf-8', errors='replace'))
            log.close()
        if monitor_state and process.returncode != 0:
            raise RuntimeError('Integrated monitor did not shut down cleanly')

with tempfile.TemporaryDirectory() as temp:
    base = Path(temp)
    app = base / 'SecondLife'
    app.mkdir()
    for item in ['src', 'public', 'bin', 'docs']:
        shutil.copytree(ROOT / item, app / item)
    for item in ['README.md', 'THIRD_PARTY.md', 'LICENSE', 'package.json']:
        shutil.copy2(ROOT / item, app / item)
    adapter = Path('integrations/mcp')
    (app / adapter).mkdir(parents=True)
    for filename in ['package.json', 'package-lock.json', 'server.mjs']:
        shutil.copy2(ROOT / adapter / filename, app / adapter / filename)
    notices = app / 'licenses'
    notices.mkdir()
    exe = 'node.exe' if HOST == 'Windows' else 'node'
    runtime = Path(subprocess.check_output(['node', '-p', 'process.execPath'], text=True).strip())
    shutil.copy2(runtime, app / exe)
    node_version = subprocess.check_output(['node', '--version'], text=True).strip()
    with urllib.request.urlopen(f'https://raw.githubusercontent.com/nodejs/node/{node_version}/LICENSE', timeout=30) as response:
        (notices / 'Node-LICENSE').write_bytes(response.read())
    if HOST == 'Windows':
        launch_file(app / 'Start on Wi-Fi.cmd', '@echo off\ncd /d "%~dp0"\nnode.exe bin\\secondlife.mjs --lan --open\npause\n')
    else:
        launch_file(app / ('Start on Wi-Fi.command' if HOST == 'Darwin' else 'start-on-wifi.sh'),
                    '#!/bin/sh\ncd "$(dirname "$0")" || exit 1\nexec ./node bin/secondlife.mjs --lan --open\n')
    if HOST == 'Darwin' and ARCH == 'arm64':
        helper = Path(os.environ['SECOND_LIFE_HELPER'])
        shutil.copy2(helper, app / 'secondlife-display')
        (app / 'secondlife-display').chmod(0o755)
        shutil.copytree(helper.parent / 'licenses', notices / 'display')
        launch_file(app / 'Start extended monitor.command',
                    '#!/bin/sh\ncd "$(dirname "$0")" || exit 1\nexec ./node bin/secondlife.mjs --lan --open --extend\n')
    label = {'Windows': 'windows', 'Linux': 'linux', 'Darwin': 'macos'}[HOST]
    archive = DIST / f'SecondLife-{VERSION}-{label}-{ARCH}.zip'
    with zipfile.ZipFile(archive, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as bundle:
        for path in sorted(app.rglob('*')):
            if path.is_file():
                bundle.write(path, path.relative_to(base))
    check = base / 'extracted build'
    with zipfile.ZipFile(archive) as bundle:
        bundle.extractall(check)
        for item in bundle.infolist():
            mode = item.external_attr >> 16
            if mode and HOST != 'Windows':
                (check / item.filename).chmod(mode & 0o777)
    smoke(check / 'SecondLife', exe)
    if HOST == 'Darwin' and ARCH == 'arm64':
        extracted = check / 'SecondLife'
        smoke(extracted, exe, monitor_state='active')
        # Exercise both failure paths in the disposable extracted copy.
        helper = extracted / 'secondlife-display'
        helper.unlink()
        smoke(extracted, exe, monitor_state='unavailable')
        launch_file(helper, '#!/bin/sh\nkill -TERM $$\n')
        smoke(extracted, exe, monitor_state='unavailable')
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    archive.with_suffix('.zip.sha256').write_text(f'{digest}  {archive.name}\n')
    print(archive.name, digest)
