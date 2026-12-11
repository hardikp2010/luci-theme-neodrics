#!/usr/bin/env python3
"""Takes pictures of the test router's pages with Chrome, and prints page errors.
Usage: dev/shot.py OUTDIR [name:path:width:height:mode[:js] ...]   Needs: google-chrome, python3-websockets"""
import functools; print = functools.partial(print, flush=True)
import asyncio, base64, json, random, subprocess, sys, tempfile, time, urllib.request, websockets
BASE = 'http://127.0.0.1:8088/cgi-bin/luci/'
out, jobs = sys.argv[1], [j.split(':', 5) for j in sys.argv[2:]]
PORT = random.randint(20000, 40000)
prof = tempfile.mkdtemp()
chrome = subprocess.Popen(['google-chrome', '--headless=new', '--disable-gpu', '--hide-scrollbars', f'--remote-debugging-port={PORT}', '--user-data-dir=' + prof, 'about:blank'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

async def main():
    for _ in range(40):
        try:
            tabs = json.load(urllib.request.urlopen(f'http://127.0.0.1:{PORT}/json')); break
        except OSError: time.sleep(.25)
    url = next(t['webSocketDebuggerUrl'] for t in tabs if t['type'] == 'page')
    async with websockets.connect(url, max_size=None) as ws:
        n = 0
        async def cmd(method, **params):
            nonlocal n; n += 1; me = n
            await ws.send(json.dumps({'id': me, 'method': method, 'params': params}))
            while True:
                m = json.loads(await ws.recv())
                if m.get('method') == 'Runtime.exceptionThrown':
                    d = m['params']['exceptionDetails']; print('  PAGE ERROR', (d.get('exception') or {}).get('description', d['text'])[:400])
                if m.get('method') == 'Runtime.consoleAPICalled' and m['params']['type'] == 'error':
                    print('  console.error', [a.get('value', a.get('description')) for a in m['params']['args']][:3])
                if m.get('id') == me:
                    return m.get('result', {})
        js = lambda e: cmd('Runtime.evaluate', expression=e, awaitPromise=True, returnByValue=True)
        await cmd('Page.enable'); await cmd('Runtime.enable')
        loggedin = False
        for name, path, w, h, mode, *extra in jobs:
            w, h = int(w), int(h)
            await cmd('Emulation.setDeviceMetricsOverride', width=w, height=h, deviceScaleFactor=1, mobile=w < 700)
            await cmd('Emulation.setEmulatedMedia', features=[{'name': 'prefers-color-scheme', 'value': mode}])
            if path != 'LOGIN' and not loggedin:
                await cmd('Page.navigate', url=BASE); await asyncio.sleep(2)
                await js("document.querySelector('#luci_password').value='test';document.querySelector('form').submit()"); await asyncio.sleep(3); loggedin = True
            print(name, path); await cmd('Page.navigate', url=BASE + ('' if path == 'LOGIN' else path)); await asyncio.sleep(5)
            if extra:
                r = await js(extra[0]); print('  js:', json.dumps(r.get('result', {}).get('value'))); await asyncio.sleep(1.5)
            size = (await js('[document.documentElement.scrollWidth, document.documentElement.scrollHeight, document.title, location.pathname]'))['result']['value']
            print('  page', size, 'SIDEWAYS SCROLL' if size[0] > w else '')
            s = await cmd('Page.captureScreenshot', format='png', captureBeyondViewport=True, clip={'x': 0, 'y': 0, 'width': w, 'height': min(max(size[1], h), 2600), 'scale': 1})
            open(f'{out}/{name}.png', 'wb').write(base64.b64decode(s['data']))
try: asyncio.run(main())
finally: chrome.terminate(); chrome.wait(10)
