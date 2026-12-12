#!/usr/bin/env python3
"""Checks the theme on the test router (start it first: dev/testrouter.sh start).
 1 every menu page opens and gives no page error that the standard OpenWrt theme does not also give
 2 hostile device and Wi-Fi names are shown as text and never run
 3 Home says so when the internet is down, and still opens when the router's services do not answer
 4 Home, Network map and Devices only read from the router: no Wi-Fi scan, no change of settings
 5 ui: menu, warnings, map cost, touch sizes, keyboard, large text; access: the rights, with and without login
 6 no page loads anything from outside the router; nothing scrolls sideways on a phone
 7 extras: device brands, own logo, language switch, update signature"""
import asyncio, json, os, random, re, subprocess, sys, tempfile, urllib.request, urllib.error, websockets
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
    proc = subprocess.Popen(['google-chrome', '--headless=new', '--disable-gpu', '--host-resolver-rules=MAP router.test 127.0.0.1', f'--remote-debugging-port={PORT}', '--user-data-dir=' + tempfile.mkdtemp(), 'about:blank'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(60):
            try: tabs = json.load(urllib.request.urlopen(f'http://127.0.0.1:{PORT}/json')); break
            except OSError: await asyncio.sleep(.25)
        async with websockets.connect(next(t['webSocketDebuggerUrl'] for t in tabs if t['type'] == 'page'), max_size=None, max_queue=None, ping_interval=None) as ws:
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
                # a device carried to another floor stays in the old radio's list for minutes: the bridge table wins
                where = "(async () => { const net = await L.require('nx-net'); const d = await net.fetchAll(), x = d.devices.find((v) => v.mac == '02:00:00:00:20:05'); return [ !!x?.wifi, x?.via?.mac || '' ]; })()"
                flag('moved', True); await pg.open('admin/netmap', 4000); got = await pg.js(where); flag('moved', False)
                check(got and not got[0] and got[1], 'map: a device that moved is shown on its new path, not the old Wi-Fi', str(got))
                flag('hostile', True); restart(); bad = '<img/src=x/onerror=window.pwned=3>'
                with open(f'{ROOT}/etc/config/neodrics', 'a') as f: f.write(f"\nconfig node x\n\toption mac 02:00:00:00:77:20\n\toption name '{bad}'\n\toption place '{bad}'\n\toption url 'javascript:window.pwned=4'\n")
                await pg.login()
                for path in ('home', 'netmap', 'devices'):
                    await pg.open('admin/' + path, 6000); seen = await pg.js("document.querySelector('.nx-home').textContent.split('<img/src=x').length - 1")
                    check(await pg.js('window.pwned') is None and seen >= 2 and not await pg.js("document.querySelectorAll('.nx-home img, .nx-home a[href^=javascript]').length"), f'{path}: hostile names are plain text', f'seen={seen}')
                    if path == 'netmap':
                        await pg.js("[...document.querySelectorAll('.nx-edit')].find(b => b.getAttribute('aria-label').includes('<img/src=x')).click()"); await asyncio.sleep(1)
                        check(await pg.js('window.pwned') is None and '<img/src=x' in (await pg.js("document.querySelector('.modal h4').textContent")) and not await pg.js("document.querySelectorAll('.modal img').length"), 'Edit window: a hostile name is plain text', str(await pg.js("document.querySelector('.modal h4').innerHTML")))
                flag('hostile', False); restart()
                await pg.login(); fw = f'{ROOT}/etc/config/firewall'; stock = open(fw).read(); sec = "document.querySelector('.nx-security').textContent"
                rule = lambda kind, **o: f'\nconfig {kind}\n' + ''.join(f"\toption {k} '{v}'\n" for k, v in o.items())
                for name, extra, want, never in (
                    ('a rule that opens a port', rule('rule', src='wan', dest='servers', proto='tcp', dest_port='8883', target='ACCEPT'), '1 firewall rule', 'No ports are open'),
                    ('a rule that opens a port on the router', rule('rule', src='wan', proto='udp', dest_port='1194', target='ACCEPT'), '1 firewall rule', 'No ports are open'),
                    ('a forward to the router login', rule('redirect', src='wan', proto='tcp', src_dport='8443', dest_port='443', target='DNAT'), 'can be reached from the internet', 'Router login is closed'),
                    ('a whole network open', rule('forwarding', src='wan', dest='home'), 'can reach your whole network', 'No ports are open'),
                    ('a rule that is off', rule('rule', enabled='0', src='wan', dest='servers', proto='tcp', dest_port='8883', target='ACCEPT'), 'Router login is closed', 'firewall rule')):
                    open(fw, 'w').write(re.sub(r"(?ms)^config redirect.*?(?=^config |\Z)", '', stock) + extra); await pg.open('admin/home', 4000); text = await pg.js(sec)
                    check(want in text and never not in text, 'Security check: ' + name, text)
                # the reading of the settings itself, case by case, against what fw4 does with them
                read = """(async () => { const net = await L.require('nx-net'); await net.start(['firewall']); const d = await net.fetchAll(), f = net.firewall(d);
                    return f && { admin: f.admin, limited: f.adminLimited, port: f.routerPort, wide: f.wide.join(), count: f.count, files: f.includes, pending: f.pending, unzoned: f.unzoned, text: f.list.map(x => x.text).join('|'),
                        office: f.reach.office, home: f.reach.home }; })()"""
                plain = re.sub(r"(?ms)^config redirect.*?(?=^config |\Z)", '', stock)
                for name, text, ok in (
                    ('nothing open', plain, lambda f: not f['admin'] and not f['count'] and not f['wide'] and not f['port']),
                    ('forward policy ACCEPT opens every network', plain.replace("config defaults\n", "config defaults\n\toption forward 'ACCEPT'\n"), lambda f: f['wide'] == 'office,home,servers' and f['count'] == 3 and f['home']['networks'] == ['Office', 'Servers']),
                    ('a zone that is off does not count', plain + rule('zone', name='old', enabled='0', network='wan', input='ACCEPT'), lambda f: not f['admin']),
                    ('input ACCEPT on the internet side', plain.replace("\tlist network 'wan'\n\toption input 'REJECT'", "\tlist network 'wan'\n\toption input 'ACCEPT'"), lambda f: f['admin'] and not f['limited'] and f['count'] == 1),
                    ('input policy taken from the defaults', plain.replace("\tlist network 'wan'\n\toption input 'REJECT'", "\tlist network 'wan'").replace("option input 'REJECT'", "option input 'ACCEPT'", 1), lambda f: f['admin']),
                    ('a rule for all ports but one', plain + rule('rule', src='wan', proto='tcp', dest_port='!25', target='ACCEPT'), lambda f: f['admin']),
                    ('a rule for all ports but the login', plain + rule('rule', src='wan', proto='tcp', dest_port='!443', target='ACCEPT'), lambda f: f['admin']),
                    ('a range that holds the login', plain + rule('rule', src='wan', proto='tcp', dest_port='20-30', target='ACCEPT'), lambda f: f['admin']),
                    ('another port of the router is no "closed"', plain + rule('rule', src='wan', proto='tcp', dest_port='2222', target='ACCEPT'), lambda f: not f['admin'] and f['port']),
                    ('a rule for one sender says so', plain + rule('rule', src='wan', src_ip='203.0.113.5', proto='tcp', dest_port='22', target='ACCEPT'), lambda f: f['admin'] and f['limited'] and 'only from 203.0.113.5' in f['text']),
                    ('a rule from everywhere counts for every network', plain + rule('rule', src='*', proto='tcp', dest_port='22', target='ACCEPT'), lambda f: f['admin'] and f['home']['router']),
                    ('a rule to everywhere', plain + rule('rule', src='wan', dest='*', proto='tcp', dest_port='8883', target='ACCEPT'), lambda f: f['count'] == 1 and 'all networks' in f['text']),
                    ('internet only by a rule is mentioned', re.sub(r"config forwarding\n\toption src 'home'\n\toption dest 'wan'\n", '', plain) + rule('rule', src='home', dest='wan', proto='tcp', dest_port='80 443', target='ACCEPT'), lambda f: not f['home']['internet'] and f['home']['extra'] == 1),
                    ('a forward between own networks is mentioned', plain + rule('redirect', src='home', dest='servers', proto='tcp', src_dport='80', dest_ip='192.168.30.3', target='DNAT'), lambda f: f['home']['extra'] == 1 and not f['count']),
                    ('a VPN without a network on the map is named', plain + rule('zone', name='vpn', device='wg0', input='REJECT') + rule('forwarding', src='home', dest='vpn'), lambda f: 'vpn' in f['home']['networks']),
                    ('rules in files are mentioned', plain + rule('include', type='nftables', path='/etc/extra.nft'), lambda f: f['files']),
                    ('an internet connection in no zone', re.sub(r"\tlist network 'wan'\n", '', plain), lambda f: f['unzoned'])):
                    open(fw, 'w').write(text); got = await pg.js(read); check(bool(got) and ok(got), 'firewall: ' + name, str(got))
                open(fw, 'w').write(plain)
                # saved but not applied: LuCI gives the new settings, the router still runs the old ones
                await pg.js("L.require('uci').then(u => u.load('firewall').then(() => { u.set('firewall', u.sections('firewall', 'zone')[1]['.name'], 'input', 'DROP'); return u.save(); }))"); await pg.open('admin/home', 4000); text = await pg.js(sec)
                check('not applied yet' in text and 'Router login is closed' not in text and 'No ports' not in text, 'Security check: no "closed" while changes wait to be applied', text)
                restart(); await pg.login(); link = f'{ROOT}/etc/rc.d/S19firewall'; was = os.readlink(link); os.remove(link); await pg.open('admin/home', 4000); text = await pg.js(sec); os.symlink(was, link)
                check('firewall is switched off' in text and 'Router login is closed' not in text and 'No ports' not in text, 'Security check: says when the firewall is off', text)
                open(fw, 'w').write(stock)
                # UPnP: read only when it is installed, and then no "nothing is open"
                pg.errors.clear(); await pg.open('admin/home', 4000)
                check(not pg.errors, 'Home: no errors when UPnP is not installed', str(pg.errors))
                init, link, conf = f'{ROOT}/etc/init.d/miniupnpd', f'{ROOT}/etc/rc.d/S94miniupnpd', f'{ROOT}/etc/config/upnpd'
                open(init, 'w').write('#!/bin/sh /etc/rc.common\nSTART=94\n'); os.chmod(init, 0o755); os.symlink('../init.d/miniupnpd', link)
                open(conf, 'w').write("config upnpd 'config'\n\toption enabled '1'\n")
                open(fw, 'w').write(plain); await pg.open('admin/home', 4000); text = await pg.js(sec)
                check('UPnP is on' in text and 'No ports' not in text, 'Security check: with UPnP on, never "no ports are opened"', text)
                for f in (init, link, conf): os.remove(f)
                open(fw, 'w').write(stock)
                # the ad blocker loads its list and exits: its own report, not a running process, says "On"
                init, link = f'{ROOT}/etc/init.d/adblock', f'{ROOT}/etc/rc.d/S30adblock'
                open(init, 'w').write('#!/bin/sh /etc/rc.common\nSTART=30\n'); os.chmod(init, 0o755); os.symlink('../init.d/adblock', link)
                await pg.open('admin/home', 4000)
                ads = await pg.js("[...document.querySelectorAll('.nx-checks li')].find(li => /Ad blocker/.test(li.textContent))?.textContent || ''")
                check('On' in ads and 'Stopped' not in ads, 'Services: the ad blocker shows On when its report says enabled', ads)
                for f in (init, link): os.remove(f)
                # an answer that comes after the page was left must not start the moving dots again
                await pg.open('admin/home', 8000)
                late = await pg.js("""(async () => { const map = await L.require('nx-map'), net = await L.require('nx-net'), d = await net.fetchAll(), t = map.create({}); const before = document.getAnimations().length;
                    document.querySelector('.nx-home').append(t.node); t.update(d); await new Promise(r => setTimeout(r, 400)); t.live({ wan: { rx: 1e7, tx: 1e7 } }); const during = document.getAnimations().length;
                    t.node.remove(); await new Promise(r => setTimeout(r, 400)); t.live({ wan: { rx: 1e7, tx: 1e7 } }); return [before, during, document.getAnimations().length]; })()""")
                check(bool(late) and late[1] > late[0] and late[2] <= late[0], 'map: a late answer does not start the dots again', str(late))
                await pg.open('admin/home', 4000); text = await pg.js(sec)
                check('not encrypted' not in text, 'Security check: no warning about encryption on this computer itself')
                await pg.cmd('Page.navigate', url='http://router.test:8088/cgi-bin/luci/'); await asyncio.sleep(2)
                await pg.js("document.querySelector('[name=luci_password]').value='test';document.querySelector('form').submit()"); await asyncio.sleep(6)
                check('not encrypted' in (await pg.js(sec) or ''), 'Security check: says when the page itself is not encrypted', str(await pg.js(sec)))
            if 'ui' in WHAT:
                restart(); await pg.size(1366, 650); await pg.login(); await pg.open('admin/home', 7000)
                inview = "['#fs-search-btn','a[href$=\"admin/logout\"]'].every(q => { const r = document.querySelector(q).getBoundingClientRect(); return r.height > 20 && r.top >= 0 && r.bottom <= innerHeight; })"
                check(await pg.js(inview), 'side menu: Search and Log out are in view on a low laptop screen')
                await pg.js("document.querySelector('#fs-rail-toggle').click()"); await asyncio.sleep(1)
                check(await pg.js(inview) and await pg.js("document.querySelector('#topmenu a[data-label]').title") == 'Home', 'side menu: the same when collapsed, with names as tooltips')
                await pg.js("document.querySelector('#fs-rail-toggle').click()"); await asyncio.sleep(1)
                check(await pg.js("!document.querySelector('#topmenu a[data-label]').title"), 'side menu: no tooltips when the names are shown')
                await pg.js("document.querySelector('#fs-search-btn').click()"); await asyncio.sleep(1.2)
                look = await pg.js("(() => { const ov = document.querySelector('[role=dialog] input[type=search], [role=dialog] input')?.closest('[role=dialog]') || document.querySelector('[role=dialog]'), ico = ov?.querySelector('svg'); return ov && [getComputedStyle(ov).position, ico ? Math.round(ico.getBoundingClientRect().width) : 0, document.querySelectorAll('[role=option]').length]; })()")
                check(bool(look) and look[0] == 'fixed' and 0 < look[1] <= 32 and look[2] > 0, 'search: the window is styled (over the page, small icon, a list of pages)', str(look))
                await pg.js("document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}))"); await asyncio.sleep(.5)
                check(await pg.js("[...document.querySelectorAll('.nx-tiles a')].map(a => a.getAttribute('href').split('/admin/')[1]).join()") == 'devices,netmap,network/firewall', 'Home: the numbers lead to their pages')
                check('2 Wi-Fi tips' in (await pg.js("document.querySelector('.nx-attn').textContent")), 'Home: warnings are named at the top')
                await pg.js("document.querySelector('.nx-attn button').click()"); await asyncio.sleep(1.2)
                check(await pg.js("(() => { const r = document.activeElement.getBoundingClientRect(); return document.activeElement.textContent.includes('Wi-Fi health') && r.top < innerHeight && r.bottom > 0; })()"), 'Home: a click on a warning goes to its card')
                text = await pg.js("document.querySelector('.nx-security').textContent")
                check('TCP 443' in text and '192.168.30.3' in text and 'behind Provider box' in text, 'Security check: names what is open, and that the box in front must pass it on', text)
                # an animation goes on after its element is gone unless it is ended
                await asyncio.sleep(22); runs = await pg.js("[document.getAnimations().length, document.querySelectorAll('.nx-dots i').length]")
                check(runs[0] == runs[1] > 0, 'map: no left-over animations after several refreshes', str(runs))
                await pg.cmd('Performance.enable'); cost = lambda m: next(x['value'] for x in m['metrics'] if x['name'] == 'RecalcStyleCount')
                a = cost(await pg.cmd('Performance.getMetrics')); await asyncio.sleep(5); b = cost(await pg.cmd('Performance.getMetrics'))
                check((b - a) / 5 < 25, 'map: the moving dots do not keep the processor busy', f'{(b - a) / 5} redraws a second')
                await pg.js("document.querySelector('#topmenu a[href$=\"admin/devices\"]').click()"); await asyncio.sleep(4)
                check((await pg.js('location.pathname')).endswith('devices') and await pg.js('document.getAnimations().filter(a => a.effect.getTiming().iterations == Infinity).length') == 0, 'map: its animations end when the page is left')
                await pg.cmd('Emulation.setEmulatedMedia', features=[{'name': 'prefers-reduced-motion', 'value': 'reduce'}]); await pg.open('admin/netmap', 6000)
                check(await pg.js("document.querySelectorAll('.nx-dots').length") == 0, 'map: nothing moves for who asked for less motion')
                await pg.cmd('Emulation.setEmulatedMedia', features=[])
                reach = await pg.js("[...document.querySelectorAll('.nx-reach')].map(p => p.textContent).join('|')")
                check(reach == 'Can reach: Internet, Servers, router settings|Can reach: Internet|Can reach: Internet', 'map: what each network may reach', reach)
                check(await pg.js("[...document.querySelectorAll('.nx-box')].find(b => b.textContent.includes('Upstairs')).querySelectorAll('.nx-signal').length") == 2, 'map: a router linked on two bands shows both')
                # every control on our pages: a name, a size, and a mark when reached with the keyboard
                for w, h, least in ((1366, 860, 24), (390, 844, 36)):
                    await pg.size(w, h)
                    for path in ('home', 'netmap', 'devices'):
                        await pg.open('admin/' + path, 5000)
                        small = await pg.js("""[...document.querySelectorAll('.nx-home button, .nx-home input:not([type=checkbox]), .nx-home a.btn, .nx-top button')].filter(e => e.checkVisibility({visibilityProperty:true}) && !e.closest('[hidden]'))
                            .map(e => [e.getBoundingClientRect(), e]).filter(([r]) => r.height < %d - .5 || r.width < 24).map(([r, e]) => (e.textContent || e.className) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height))""" % least)
                        unnamed = await pg.js("[...document.querySelectorAll('.nx-home button, .nx-home a, .nx-home input')].filter(e => !(e.textContent.trim() || e.getAttribute('aria-label') || e.title || e.labels?.length)).map(e => e.outerHTML.slice(0, 90))")
                        check(not small and not unnamed, f'{path}, {w} px wide: every control is big enough and has a name', str(small[:6]) + str(unnamed[:3]))
                await pg.size(1366, 860); await pg.open('admin/devices', 4000); lost = []
                for _ in range(45):
                    await pg.cmd('Input.dispatchKeyEvent', type='keyDown', key='Tab', code='Tab', windowsVirtualKeyCode=9); await pg.cmd('Input.dispatchKeyEvent', type='keyUp', key='Tab', code='Tab', windowsVirtualKeyCode=9)
                    r = await pg.js("(() => { const e = document.activeElement, c = getComputedStyle(e); return e == document.body ? null : [e.tagName + '.' + e.className + ' ' + (e.textContent || '').trim().slice(0, 20), (c.outlineStyle != 'none' && parseFloat(c.outlineWidth) > 0) || c.boxShadow != 'none']; })()")
                    if r and not r[1]: lost.append(r[0])
                check(not lost, 'keyboard: every stop is marked', str(lost[:6]))
                # text twice as large
                for path in ('home', 'netmap', 'devices'):
                    await pg.open('admin/' + path, 4000); before = await pg.js("parseFloat(getComputedStyle(document.querySelector('.nx-home .nx-mono')).fontSize)")
                    await pg.js("document.documentElement.style.setProperty('font-size', '200%', 'important')"); await asyncio.sleep(1)
                    after = await pg.js("parseFloat(getComputedStyle(document.querySelector('.nx-home .nx-mono')).fontSize)"); wide = await pg.js("document.documentElement.scrollWidth - innerWidth")
                    check(after > before * 1.9 and wide <= 0, f'{path}: text can be made twice as large', f'{before} -> {after}, sideways {wide}')
            if 'extras' in WHAT:
                # brands, own logo, language switch, update signature
                restart(); await pg.size(1300, 850); await pg.login()
                got = await pg.js("L.require('nx-brands').then(b => [ '44:6D:7F:00:00:01', '2E:00:00:00:00:01', 'c8-3a-35-00-00-02', '00:00:00:00:00:01', 'junk' ].map(b.of))")
                check(got == ['Amazon', 'private', 'Tenda', '', ''], 'brands: a maker, a made-up address, an unknown one', str(got))
                await pg.open('admin/devices', 4000); text = await pg.js("document.querySelector('.nx-home').textContent")
                check('Device with a private address' in text and 'Unnamed device' not in text, 'brands: Devices names an unnamed device by what is known', text[:200])
                tok = await pg.js("""(async () => { const a = await L.require('nx-assets'), c = document.createElement('canvas'); c.width = 600; c.height = 300;
                    const x = c.getContext('2d'); x.fillStyle = '#c00'; x.fillRect(0, 0, 600, 300); const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
                    return a.uploadLogo(new File([ blob ], 'logo.png', { type: 'image/png' })); })()""")
                saved, logo = open(f'{ROOT}/etc/config/neodrics').read(), f'{ROOT}/etc/neodrics/logo'
                check(bool(tok) and f"option logo '{tok}'" in saved and os.path.exists(logo), 'logo: the upload is saved on the router', str(tok))
                if os.path.exists(logo):
                    from PIL import Image
                    im = Image.open(logo); check(im.format == 'PNG' and max(im.size) == 256, 'logo: redrawn as a small PNG', f'{im.format} {im.size}')
                await pg.open('admin/home', 3000)
                bg = await pg.js("document.documentElement.hasAttribute('data-nx-logo') && getComputedStyle(document.querySelector('svg[viewBox=\"-9 -1 100 100\"]').parentElement).backgroundImage")
                check(bool(bg) and f'logo?v={tok}' in bg, 'logo: shown in the menu', str(bg))
                served = urllib.request.urlopen(f'{HOST}/luci-static/neodrics/logo?v={tok}')
                check(served.status == 200 and served.read(8)[1:4] == b'PNG', 'logo: served to the browser')
                try: login = urllib.request.urlopen(BASE).read().decode()
                except urllib.error.HTTPError as e: login = e.read().decode()
                check(f'logo:"{tok}"' in login, 'logo: the login page gets it too', str(re.findall(r'__fsSD[^<]{0,300}', login)[:1]))
                bad = await pg.js("""(async () => { const a = await L.require('nx-assets'); try { await a.uploadLogo(new File([ '<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>' ], 'x.svg', { type: 'image/svg+xml' })); return 'taken'; } catch (e) { return e.message; } })()""")
                check(bad != 'taken' and 'PNG' in str(bad), 'logo: an SVG is refused', str(bad))
                await pg.js("L.require('nx-assets').then((a) => a.removeLogo())"); await asyncio.sleep(1)
                check(not os.path.exists(logo) and 'option logo' not in open(f'{ROOT}/etc/config/neodrics').read(), 'logo: Remove takes it off the router')
                lc = f'{ROOT}/etc/config/luci'; plain = open(lc).read()
                open(lc, 'w').write(plain.replace("config internal 'languages'\n", "config internal 'languages'\n\toption hi 'Hindi'\n", 1))
                await pg.open('admin/home', 3000)
                opts = await pg.js("[...document.querySelectorAll('#nx-lang option')].map((o) => o.value)")
                check(opts == ['auto', 'en', 'hi'], 'language: the switch lists the installed languages', str(opts))
                await pg.js("L.require('nx-side').then((s) => { s.setLanguage('hi'); })"); await asyncio.sleep(3)
                check("option lang 'hi'" in open(lc).read(), 'language: a choice is saved for the router')
                bad = await pg.js("L.require('nx-side').then((s) => s.setLanguage('en; reboot').then(() => 'taken', (e) => e.message))")
                check(bad != 'taken', 'language: a made-up code is refused', str(bad))
                open(lc, 'w').write(plain); await pg.open('admin/home', 3000)
                check(not await pg.js("!!document.getElementById('nx-lang')"), 'language: no switch while English is the only language')
                # the update check trusts only packages signed with the theme's key
                rel = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'releases')
                apk = sorted(f for f in os.listdir(rel) if f.endswith('.apk')) if os.path.isdir(rel) else []
                def verify(path):
                    import shutil; shutil.copy(path, f'{ROOT}/root/v.apk')
                    r = subprocess.run(['bwrap', '--unshare-user', '--uid', '0', '--gid', '0', '--bind', ROOT, '/', '--dev', '/dev', '--proc', '/proc', '--tmpfs', '/tmp',
                                        '/usr/bin/apk', '--keys-dir', '/usr/share/neodrics/keys', 'verify', '/root/v.apk'], capture_output=True); os.remove(f'{ROOT}/root/v.apk'); return r.returncode
                if apk:
                    check(verify(os.path.join(rel, apk[-1])) == 0, 'update: the released package passes the signature check')
                stranger = os.path.join(os.path.dirname(ROOT), 'stranger')
                os.makedirs(stranger + '/f/usr/share/x', exist_ok=True); open(stranger + '/f/usr/share/x/a', 'w').write('x')
                subprocess.run(['openssl', 'ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', stranger + '/k.pem'], check=True)
                sdk = [d for d in os.listdir(os.path.join(os.path.dirname(ROOT), 'sdk')) if os.path.isdir(os.path.join(os.path.dirname(ROOT), 'sdk', d))][0]
                host_apk = os.path.join(os.path.dirname(ROOT), 'sdk', sdk, 'staging_dir', 'host', 'bin', 'apk')
                for name, sign in (('unsigned', []), ('signed by another key', ['--sign-key', stranger + '/k.pem'])):
                    subprocess.run(['unshare', '--map-root-user', host_apk, 'mkpkg', '--info', 'name:luci-theme-neodrics', '--info', 'version:9.9.9', '--info', 'arch:noarch', '--files', stranger + '/f', *sign, '--output', stranger + '/p.apk'], check=True, capture_output=True)
                    check(verify(stranger + '/p.apk') != 0, f'update: a package {name} is refused')
                subprocess.run(['rm', '-rf', stranger])
            if 'access' in WHAT:
                # the rights this theme hands out, tried for real with and without a login
                restart(); await pg.size(1300, 850); await pg.login(); sid = await pg.js('L.env.sessionid')
                def call(session, obj, method, args):
                    body = json.dumps({'jsonrpc': '2.0', 'id': 1, 'method': 'call', 'params': [session, obj, method, args]}).encode()
                    r = json.load(urllib.request.urlopen(urllib.request.Request(HOST + '/ubus', body, {'Content-Type': 'application/json'}))); return r.get('error', {}).get('code') or r['result'][0]
                none = '0' * 32
                for obj, method, args in (('system', 'info', {}), ('luci-rpc', 'getDHCPLeases', {}), ('iwinfo', 'devices', {}), ('uci', 'get', {'config': 'neodrics'}), ('uci', 'get', {'config': 'firewall'}), ('uci', 'set', {'config': 'neodrics', 'section': 'settings', 'values': {'x': '1'}}),
                                          ('file', 'exec', {'command': '/sbin/ip', 'params': ['-4', 'neigh', 'show']}), ('file', 'read', {'path': '/etc/shadow'}), ('rc', 'list', {})):
                    check(call(none, obj, method, args) != 0, f'without login refused: {obj} {method} {args.get("config") or args.get("command") or args.get("path") or ""}')
                check(call(sid, 'uci', 'get', {'config': 'neodrics'}) == 0, 'with login: our own settings can be read')
                # a reader who was given only this theme's two rights
                acl = json.load(open(f'{ROOT}/usr/share/rpcd/acl.d/luci-mod-neodrics-home.json')), json.load(open(f'{ROOT}/usr/share/rpcd/acl.d/luci-theme-neodrics.json'))
                cmds = [k for k, v in acl[0]['luci-mod-neodrics-home']['read']['file'].items() if 'exec' in v]
                check(sorted(cmds) == sorted(['/bin/ping -c 1 -W 2 1.1.1.1', '/bin/ping -c 1 -W 2 8.8.8.8', '/usr/sbin/brctl showmacs *', '/usr/sbin/brctl showstp *', '/sbin/ip -4 neigh show']), 'rights: only the five known commands', str(cmds))
                check('write' not in acl[0]['luci-mod-neodrics-home'] and acl[1]['luci-theme-neodrics']['write']['uci'] == ['neodrics'], 'rights: may change nothing but its own settings')
                check(not any('wireless' in json.dumps(x) for x in acl), 'rights: no access to Wi-Fi passwords')
                runs = [k for k, v in acl[1]['luci-theme-neodrics']['write']['file'].items() if 'exec' in v]
                check(sorted(runs) == ['/usr/libexec/neodrics-update check', '/usr/libexec/neodrics-update install'], 'rights: the theme may run only its update check and install', str(runs))
                check(call(none, 'file', 'exec', {'command': '/usr/libexec/neodrics-update', 'params': ['check']}) != 0, 'without login refused: the update check')
                check(call(sid, 'file', 'exec', {'command': '/usr/libexec/neodrics-update', 'params': ['remove']}) != 0, 'with login: the update tool takes no other command')
                urls = ['/luci-static/neodrics/cascade.css', '/cgi-bin/luci/admin/home', '/cgi-bin/luci/admin/netmap', '/cgi-bin/luci/admin/devices']
                def status(u):
                    try: return urllib.request.urlopen(HOST + u).status
                    except urllib.error.HTTPError as e: return e.code
                check([status(u) for u in urls] == [200, 403, 403, 403], 'pages need a login; the style sheet does not', str([status(u) for u in urls]))
    finally: proc.terminate(); proc.wait(10)
WHAT = sys.argv[1:] or ['pages', 'home', 'ui', 'access', 'extras']
asyncio.run(main()); print(f'\n{len(fails)} failed' if fails else '\nAll passed'); sys.exit(bool(fails))
