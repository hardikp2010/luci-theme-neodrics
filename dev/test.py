#!/usr/bin/env python3
"""Checks the theme on the test router (start it first: dev/testrouter.sh start).
 1 every menu page opens and gives no page error that the standard OpenWrt theme does not also give
 2 hostile device and Wi-Fi names are shown as text and never run
 3 Home says so when the internet is down, and still opens when the router's services do not answer
 4 Home, Network map and Devices only read from the router: no Wi-Fi scan, no change of settings
 5 no page loads anything from outside the router; nothing scrolls sideways on a phone"""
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
    def __init__(self, ws): self.ws, self.n, self.errors, self.urls, self.calls = ws, 0, [], [], set()
    async def cmd(self, method, **params):
        self.n += 1; me = self.n
        await self.ws.send(json.dumps({'id': me, 'method': method, 'params': params}))
        while True:
            m = json.loads(await self.ws.recv()); p = m.get('params', {})
            if m.get('method') == 'Runtime.exceptionThrown':
                d = p['exceptionDetails']; self.errors.append((d.get('exception') or {}).get('description', d['text']).split('\n')[0][:160])
            if m.get('method') == 'Runtime.consoleAPICalled' and p['type'] == 'error':
                self.errors.append('console: ' + str([a.get('value', a.get('description')) for a in p['args']])[:160])
            if m.get('method') == 'Network.requestWillBeSent': 
                self.urls.append(p['request']['url'])
                if '/ubus' in p['request']['url']:
                    for c in re.findall(r'"params":\["[0-9a-f]+","([^"]+)","([^"]+)",(\{[^}]*\})', p['request'].get('postData', '')): self.calls.add(c)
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
                menu = "document.querySelector('#topmenu').textContent"
                check('Home' in await pg.js(menu) and 'Firewall' in await pg.js(menu), 'Simple menu is shown')
                await pg.js("document.querySelectorAll('#nx-level button')[1].click()")
                check('Scheduled Tasks' in await pg.js(menu) and 'Home' in await pg.js(menu), 'Pro menu shows everything')
                await pg.js("document.querySelectorAll('#nx-level button')[0].click()")
                check('Adblock' in await pg.js(menu) and 'Scheduled Tasks' not in await pg.js(menu), 'Simple menu lists the installed add-ons')
                await pg.js("document.querySelector('.nx-menuend button').click()"); await pg.js("document.querySelector('.modal [data-path=\"status/logs\"]').click();document.querySelector('.modal .cbi-button-positive').click()")
                check('Logs' not in await pg.js(menu), 'Customize menu hides an entry')
                await pg.js("localStorage.removeItem('nx-menu-hidden')")
                await pg.js("document.querySelectorAll('#nx-mode button')[2].click()")
                check(await pg.js("document.documentElement.dataset.darkmode") == 'true', 'dark button works'); await pg.js("document.querySelectorAll('#nx-mode button')[0].click()")

                pg.calls = set(); await pg.open('admin/home', 9000)
                check(await pg.js("document.querySelector('.nx-status.good') && document.querySelectorAll('.nx-devlist li').length") == 10, 'Home: internet good, 10 devices')
                check('334 671' in await pg.js("document.querySelector('.nx-tools').textContent"), 'Home: ad blocker count')
                boxes = await pg.js("[...document.querySelectorAll('.nx-box')].map(b => b.textContent).join('|')")
                check('Upstairs router' in boxes and '2 devices' in boxes and 'First floor' in boxes, 'map: router on a Wi-Fi bridge with its devices', boxes)
                check('192.168.20.3' in boxes and '1 device' in boxes, 'map: simple repeater found through its device', boxes)
                check('Provider box' in await pg.js("document.querySelector('.nx-topo').textContent"), 'map: the box in front of the router')
                check(await pg.js("document.querySelectorAll('.nx-wire').length") == 7 and 'bps' in await pg.js("document.querySelector('[data-flow=home]').textContent"), 'map: lines and live speed')
                check('76%' in await pg.js("document.querySelector('.nx-radios').textContent"), 'Home: channel load')
                await pg.js("document.querySelector('.nx-pick[data-key=home]').click()")
                check(await pg.js("document.querySelectorAll('.nx-devlist li').length") == 7, 'Home: map filters the list')
                await pg.js("(()=>{const i=document.querySelector('.nx-head input');i.value='TV';i.dispatchEvent(new Event('input'))})()")
                check(await pg.js("document.querySelectorAll('.nx-devlist li').length") == 1, 'Home: search finds one device')
                await pg.js("document.querySelector('#nx-editor input[data-key=devices]').click()"); await pg.open('admin/home', 4000)
                check(await pg.js("!document.querySelector('.nx-grid .nx-devices') && !!document.querySelector('.nx-grid .nx-tools')"), 'Home: a hidden card stays hidden after reload')
                await pg.js("document.querySelector('#nx-editor [data-key=reset]').click()")
                check(await pg.js("!!document.querySelector('.nx-grid .nx-devices')"), 'Home: standard layout comes back')
                check(not pg.errors, 'Home: no errors', str(pg.errors))
                await pg.js("localStorage.setItem('nx-known', JSON.stringify(JSON.parse(localStorage.getItem('nx-known')).filter(m => !m.endsWith('20:05'))))"); await pg.open('admin/home', 4000)
                check('Galaxy-S24' in (await pg.js("document.querySelector('.nx-fresh')?.textContent") or ''), 'Home: tells about a new device')
                await pg.js("document.querySelector('.nx-fresh button').click()"); await pg.open('admin/home', 4000)
                check(not await pg.js("!!document.querySelector('.nx-fresh')"), 'Home: a known device is not new again')
                await pg.open('admin/netmap', 5000)
                check(await pg.js("document.querySelectorAll('.nx-people li').length") == 10 and not pg.errors, 'Network map: shows all 10 devices', str(pg.errors))
                await pg.open('admin/devices', 4000)
                check(await pg.js("document.querySelectorAll('.nx-devices tbody tr').length") == 10 and not pg.errors, 'Devices: 10 rows', str(pg.errors))
                await pg.js("document.querySelector('[data-key=sortname]').click()")
                check((await pg.js("document.querySelector('.nx-devices tbody b').textContent")) == 'bedroom-speaker-with-a-very-long-name-indeed', 'Devices: sorts by name')
                reads = {('system', 'board'), ('system', 'info'), ('network.interface', 'dump'), ('network.device', 'status'), ('iwinfo', 'devices'), ('iwinfo', 'info'), ('iwinfo', 'assoclist'), ('iwinfo', 'survey'),
                         ('luci-rpc', 'getDHCPLeases'), ('luci-rpc', 'getHostHints'), ('rc', 'list'), ('file', 'read'), ('file', 'exec'), ('uci', 'get'), ('session', 'access'), ('uci', 'changes'), ('luci', 'getFeatures')}
                other = {c for c in pg.calls if c[:2] not in reads}; ran = {json.loads(c[2])['command'] for c in pg.calls if c[:2] == ('file', 'exec')}
                check(len(pg.calls) > 12 and not other, 'the three pages only read, and never scan Wi-Fi', str(other))
                check(ran <= {'/bin/ping', '/usr/sbin/brctl', '/sbin/ip', '/usr/libexec/nlbwmon-action'}, 'the three pages run only the four known read commands', str(ran))
                check(not any('wireless' in c[2] for c in pg.calls), 'the three pages never read the Wi-Fi passwords')

                put = "(()=>{const m=document.querySelector('.modal');m.querySelector('#nx-e-name').value=%s;m.querySelector('#nx-e-url').value=%s;%s;m.querySelector('.cbi-button-positive').click()})()"
                await pg.js("document.querySelector('[data-key=\"edit02:00:00:00:10:02\"]').click()"); await pg.js(put % ("'Printer room'", "'javascript:alert(1)'", "0")); await asyncio.sleep(1)
                check(await pg.js("!!document.querySelector('.modal [aria-invalid]')"), 'Edit: a link that is not a web address is refused')
                await pg.js(put % ("'Printer room'", "'http://192.168.10.22'", "m.querySelector('#nx-e-router').checked=true")); await asyncio.sleep(3)
                saved = open(f'{ROOT}/etc/config/neodrics').read()
                check("Printer room" in saved and "option router '1'" in saved and 'Upstairs router' in saved, 'Edit: name is saved on the router', saved)
                await pg.open('admin/home', 4000)
                check('Printer room' in await pg.js("[...document.querySelectorAll('.nx-box')].map(b => b.textContent).join()"), 'Edit: a marked device appears as a router on the map')

                flag('noreply', True); await pg.open('admin/home', 8000)
                check(await pg.js("!!document.querySelector('.nx-status.warn')"), 'Home: says when the internet does not answer'); flag('noreply', False)
                flag('broken', True); await pg.open('admin/home', 6000)
                check(await pg.js("!!document.querySelector('.nx-status.bad') && !!document.querySelector('.nx-tools')") and not pg.errors, 'Home: opens when network services do not answer', str(pg.errors))
                for path in ('netmap', 'devices'):
                    await pg.open('admin/' + path, 4000); check(await pg.js("!!document.querySelector('.nx-home .nx-card')") and not pg.errors, f'{path}: opens when network services do not answer', str(pg.errors))
                flag('broken', False)
                flag('ap', True); await pg.open('admin/netmap', 5000); text = await pg.js("document.querySelector('.nx-topo').textContent")
                check('Main router' in text and 'iPhone' in text and 'Lan' in text and not pg.errors, 'access point: shows the main router and its own devices', text + str(pg.errors)); flag('ap', False)
                flag('hostile', True); restart(); bad = '<img/src=x/onerror=window.pwned=3>'
                with open(f'{ROOT}/etc/config/neodrics', 'a') as f: f.write(f"\nconfig node x\n\toption mac 02:00:00:00:77:20\n\toption name '{bad}'\n\toption place '{bad}'\n\toption url 'javascript:window.pwned=4'\n")
                await pg.login()
                for path in ('home', 'netmap', 'devices'):
                    await pg.open('admin/' + path, 6000); seen = await pg.js("document.querySelector('.nx-home').textContent.split('<img/src=x').length - 1")
                    check(await pg.js('window.pwned') is None and seen >= 2 and not await pg.js("document.querySelectorAll('.nx-home img, .nx-home a[href^=javascript]').length"), f'{path}: hostile names are plain text', f'seen={seen}')
                flag('hostile', False); restart()
    finally: proc.terminate(); proc.wait(10)
WHAT = sys.argv[1:] or ['pages', 'home']
asyncio.run(main()); print(f'\n{len(fails)} failed' if fails else '\nAll passed'); sys.exit(bool(fails))
