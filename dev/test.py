#!/usr/bin/env python3
"""Checks the theme on the test router (start it first: dev/testrouter.sh start).
 1 every menu page opens and gives no page error that the standard OpenWrt theme does not also give
 2 hostile device and Wi-Fi names are shown as text and never run
 3 Home says so when the internet is down, and still opens when the router's services do not answer
 4 no page loads anything from outside the router; nothing scrolls sideways on a phone"""
import asyncio, json, os, random, re, subprocess, sys, tempfile, urllib.request, websockets
HOST = 'http://127.0.0.1:8088'; BASE = HOST + '/cgi-bin/luci/'
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '.testrouter', 'root'); PORT = random.randint(20000, 40000)
fails = []
def check(ok, name, detail=''):
    print(('PASS  ' if ok else 'FAIL  ') + name + (('  ' + detail) if detail and not ok else ''), flush=True)
    if not ok: fails.append(name)
def flag(name, on):
    p = f'{ROOT}/mock/{name}'
    open(p, 'w').close() if on else (os.path.exists(p) and os.remove(p))
def theme(name):
    p = f'{ROOT}/etc/config/luci'; s = open(p).read()
    open(p, 'w').write(re.sub(r"(mediaurlbase '/luci-static/)\w+", r'\g<1>' + name, s))
def restart():
    subprocess.run([os.path.dirname(os.path.abspath(__file__)) + '/testrouter.sh', 'start'], check=True, stdout=subprocess.DEVNULL)

class Page:
    def __init__(self, ws): self.ws, self.n, self.errors, self.urls = ws, 0, [], []
    async def cmd(self, method, **params):
        self.n += 1; me = self.n
        await self.ws.send(json.dumps({'id': me, 'method': method, 'params': params}))
        while True:
            m = json.loads(await self.ws.recv()); p = m.get('params', {})
            if m.get('method') == 'Runtime.exceptionThrown':
                d = p['exceptionDetails']; self.errors.append((d.get('exception') or {}).get('description', d['text']).split('\n')[0][:160])
            if m.get('method') == 'Runtime.consoleAPICalled' and p['type'] == 'error':
                self.errors.append('console: ' + str([a.get('value', a.get('description')) for a in p['args']])[:160])
            if m.get('method') == 'Network.requestWillBeSent': self.urls.append(p['request']['url'])
            if m.get('id') == me: return m.get('result', {})
    async def js(self, e): return (await self.cmd('Runtime.evaluate', expression=e, awaitPromise=True, returnByValue=True)).get('result', {}).get('value')
    async def open(self, path, wait=2500):
        self.errors = []; await self.cmd('Page.navigate', url=BASE + path); await asyncio.sleep(.4)
        await self.js(f'new Promise(r => setTimeout(r, {wait}))')
    async def size(self, w, h): await self.cmd('Emulation.setDeviceMetricsOverride', width=w, height=h, deviceScaleFactor=1, mobile=w < 700)
    async def login(self):
        await self.cmd('Network.clearBrowserCookies'); await self.open('')
        await self.js("document.querySelector('[name=luci_password]').value='test';document.querySelector('form').submit()"); await asyncio.sleep(2.5)

LEAVES = """L.require('ui').then(ui => ui.menu.load()).then(t => { const out=[]; const walk=(n,p)=>{ for (const k in n.children||{}) { const c=n.children[k], q=p.concat(k);
 if (c.satisfied!==false && c.title && ['view','template','form'].includes(c.action?.type)) out.push(q.join('/')); walk(c,q);} }; walk(t,[]); return out.filter(p=>p.startsWith('admin/')); })"""

async def crawl(pg, paths):
    res = {}
    for path in paths:
        await pg.open(path, 1800)
        res[path] = (set(re.sub(r'\d{3,}', 'N', e) for e in pg.errors), await pg.js('document.documentElement.scrollWidth - innerWidth'), await pg.js("!!document.querySelector('#topmenu li')"))
    return res

async def main():
    proc = subprocess.Popen(['google-chrome', '--headless=new', '--disable-gpu', f'--remote-debugging-port={PORT}', '--user-data-dir=' + tempfile.mkdtemp(), 'about:blank'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(60):
            try: tabs = json.load(urllib.request.urlopen(f'http://127.0.0.1:{PORT}/json')); break
            except OSError: await asyncio.sleep(.25)
        async with websockets.connect(next(t['webSocketDebuggerUrl'] for t in tabs if t['type'] == 'page'), max_size=None) as ws:
            pg = Page(ws)
            for d in ('Page', 'Runtime', 'Network'): await pg.cmd(d + '.enable')
            await pg.cmd('Network.setCacheDisabled', cacheDisabled=True)
            if 'pages' in WHAT:
                restart(); theme('bootstrap'); await pg.size(1300, 850); await pg.login(); paths = await pg.js(LEAVES)
                check('/admin/home' not in await pg.js("document.body.innerHTML"), 'Home is not shown in other themes')
                check(await pg.js("L.env.media") == '/luci-static/bootstrap', 'comparison really uses the standard theme')
                stock = await crawl(pg, paths)
                restart(); await pg.login(); pg.urls = []; ours = await crawl(pg, paths)
                check(len(paths) > 20, f'{len(paths)} menu pages found')
                bad = {p: list(ours[p][0] - stock[p][0]) for p in paths if ours[p][0] - stock[p][0]}
                check(not bad, 'no page gives a new error', json.dumps(bad)[:900])
                gone = [p for p in paths if stock[p][2] and not ours[p][2]]
                check(not gone, 'menu shows on every page the standard theme can open', str(gone))
                print('      not testable here, also fails with the standard theme: ' + (', '.join(p for p in paths if not stock[p][2]) or 'none'))
                await pg.size(390, 844); small = await crawl(pg, paths)
                wide = {p: v[1] for p, v in small.items() if v[1] > 0}
                check(not wide, 'nothing scrolls sideways on a phone', json.dumps(wide))
                outside = sorted({u for u in pg.urls if not u.startswith((HOST, 'data:', 'blob:', 'about:', 'chrome'))})
                check(not outside, 'nothing is loaded from outside the router', str(outside)[:300])
            if 'home' in WHAT:
                restart(); await pg.size(1300, 850); await pg.login()
                check((await pg.js('location.pathname')).endswith('/admin/home'), 'login opens Home', str(await pg.js('location.pathname')))
                check('Home' in await pg.js("document.querySelector('#topmenu').textContent"), 'Home is in the menu')
                await pg.open('admin/home', 9000)
                check(await pg.js("document.querySelector('.nx-status.good') && document.querySelectorAll('.nx-devices tbody tr').length") == 7, 'Home: internet good, 7 devices')
                check('334 671' in await pg.js("document.querySelector('.nx-tools').textContent"), 'Home: ad blocker count')
                await pg.js("document.querySelectorAll('.nx-net')[1].click()")
                check(await pg.js("document.querySelectorAll('.nx-devices tbody tr').length") == 4, 'Home: network card filters the list')
                await pg.js("(()=>{const i=document.querySelector('.nx-head input');i.value='TV';i.dispatchEvent(new Event('input'))})()")
                check(await pg.js("document.querySelectorAll('.nx-devices tbody tr').length") == 1, 'Home: search finds one device')
                await pg.js("(()=>{const b=document.querySelector('#nx-editor input[data-key=devices]');b.click()})()"); await pg.open('admin/home', 4000)
                check(await pg.js("!document.querySelector('.nx-grid .nx-devices') && !!document.querySelector('.nx-grid .nx-tools')"), 'Home: a hidden card stays hidden after reload')
                await pg.js("document.querySelector('#nx-editor [data-key=reset]').click()")
                check(await pg.js("!!document.querySelector('.nx-grid .nx-devices')"), 'Home: standard layout comes back')
                check(not pg.errors, 'Home: no errors', str(pg.errors))
                flag('noreply', True); await pg.open('admin/home', 8000)
                check(await pg.js("!!document.querySelector('.nx-status.warn')"), 'Home: says when the internet does not answer'); flag('noreply', False)
                flag('broken', True); await pg.open('admin/home', 6000)
                check(await pg.js("!!document.querySelector('.nx-status.bad') && !!document.querySelector('.nx-tools')") and not pg.errors, 'Home: opens when network services do not answer', str(pg.errors)); flag('broken', False)
                flag('hostile', True); restart(); await pg.login(); await pg.open('admin/home', 7000)
                seen = await pg.js("document.querySelector('.nx-home').textContent.split('<img/src=x').length - 1")
                check(await pg.js('window.pwned') is None and seen >= 2 and not await pg.js("document.querySelectorAll('.nx-home img').length"), 'hostile names are plain text', f'seen={seen}'); flag('hostile', False); restart()
    finally: proc.terminate(); proc.wait(10)
WHAT = sys.argv[1:] or ['pages', 'home']
asyncio.run(main()); print(f'\n{len(fails)} failed' if fails else '\nAll passed'); sys.exit(bool(fails))
