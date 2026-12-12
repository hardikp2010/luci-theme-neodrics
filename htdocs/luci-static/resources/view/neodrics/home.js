'use strict';
/* Home: the state of the whole network on one page. The data, the map and the device list are in
 * nx-net, nx-map and nx-devices; the compatibility and security rules are written down in nx-net. */
'require view';
'require poll';
'require rpc';
'require uci';
'require ui';
'require nx-net as net';
'require nx-map as map';
'require nx-devices as devices';

const callWake = rpc.declare({ object: 'luci.wol', method: 'exec', params: [ 'name', 'args' ] });

const SAMPLE_SECONDS = 3, SAMPLES = 60;
const PING_SECONDS = 30, PINGS = 40;
const LAYOUT_KEY = 'nx-home2';
/* The side menu has these already; "Change layout" brings the card back. */
const HIDDEN = [ 'shortcuts' ];
const OPEN_SHOWN = 8;	/* open ports named in the security check before "and more" */

/* Kept outside the view, so the history survives a visit to another page. */
const pings = [];

const CARDS = {
	map: _('Network map'), traffic: _('Internet traffic'), router: _('Router'), wifi: _('Wi-Fi health'), quality: _('Connection quality'),
	security: _('Security check'), devices: _('Devices'), tools: _('Tools'), shortcuts: _('Shortcuts'), services: _('Services')
};
/* Only services people ask about, by what they do. */
const SERVICES = {
	dnsmasq: _('Addresses and names (DHCP, DNS)'), firewall: _('Firewall'), wpad: _('Wi-Fi'), adblock: _('Ad blocker'),
	sysntpd: _('Clock'), dropbear: _('Remote login (SSH)'), nlbwmon: _('Data use counter'), ttyd: _('Terminal'), miniupnpd: _('Automatic port opening (UPnP)'),
	openvpn: 'OpenVPN', sqm: _('Traffic shaping (SQM)')
};
/* "running" is the nightly list update: the old list keeps blocking meanwhile. */
const ADS_ON = [ 'enabled', 'running' ];
const SHORTCUTS = [
	[ 'network/wireless', _('Wi-Fi names and passwords') ], [ 'network/dhcp', _('Fixed addresses') ], [ 'network/firewall', _('Firewall and port forwards') ],
	[ 'system/package-manager', _('Software') ], [ 'system/flash', _('Backup and update') ], [ 'status/logs', _('Logs') ], [ 'system/reboot', _('Restart router') ]
];

function readLayout() {
	let saved = {};
	try { saved = JSON.parse(localStorage.getItem(LAYOUT_KEY)) || {}; } catch (e) { /* blocked storage: built-in order */ }
	const all = Object.keys(CARDS);
	if (!Array.isArray(saved.hidden))
		saved.hidden = HIDDEN;
	const order = L.toArray(saved.order).filter((id) => all.includes(id));
	return { order: order.concat(all.filter((id) => !order.includes(id))), hidden: L.toArray(saved.hidden).filter((id) => all.includes(id)) };
}

function saveLayout(layout) {
	try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout)); } catch (e) { /* kept for this visit only */ }
}

return view.extend({
	handleSave: null,
	handleSaveApply: null,
	handleReset: null,

	load() {
		/* only settings that exist: asking for a missing one is answered "access denied" and logged as an error */
		return net.start([ 'firewall' ]).then(() => {
			uci.unload([ 'upnpd', 'luci-wol' ]);
			return Promise.all([ net.services()?.miniupnpd ? 'upnpd' : null, net.has('services/wol') ? 'luci-wol' : null ]
				.filter((name) => name).map((name) => L.resolveDefault(uci.load(name))));
		});
	},

	render() {
		net.title(_('Home'));
		this.samples = [];
		this.layout = readLayout();
		const refresh = () => net.fetchAll().then((next) => this.update(next));
		const card = (cls) => E('section', { 'class': 'nx-card ' + cls });
		this.topo = map.create({ onChange: refresh, onPick: (id) => {
			this.list.filter(this.list.current() == id ? 'all' : id);
			this.topo.select(this.list.current());
			if (this.list.current() != 'all')
				this.list.node.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'nearest' });
		} });
		this.list = devices.create({ short: true, onChange: refresh, onFilter: (id) => this.topo.select(id) });
		this.el = {
			map: E('section', { 'class': 'nx-card nx-full' }, [ E('div', { 'class': 'nx-head' }, [ E('h2', {}, [ _('Network map') ]), E('a', { 'href': L.url('admin/netmap') }, [ _('Show every device') ]) ]), this.topo.node ]),
			traffic: this.renderTraffic(), router: card(''), wifi: card('nx-wide'), quality: card(''), security: card('nx-security nx-wide'), devices: this.list.node,
			tools: E('section', { 'class': 'nx-tools nx-full', 'aria-label': _('Tools') }), shortcuts: card('nx-wide'), services: card('')
		};
		this.hero = E('section', { 'class': 'nx-card nx-hero' });
		this.tiles = E('section', { 'class': 'nx-tiles', 'aria-label': _('In numbers') });
		this.grid = E('div', { 'class': 'nx-grid' });
		this.editor = E('section', { 'class': 'nx-card nx-editor', 'id': 'nx-editor', 'hidden': '' });
		this.editButton = E('button', { 'type': 'button', 'class': 'btn cbi-button nx-change', 'aria-expanded': 'false', 'aria-controls': 'nx-editor', 'click': () => {
			this.editor.hidden = !this.editor.hidden;
			this.editButton.setAttribute('aria-expanded', String(!this.editor.hidden));
			this.editButton.textContent = this.editor.hidden ? _('Change layout') : _('Done');
			if (!this.editor.hidden)
				this.editor.scrollIntoView({ block: 'nearest' });
		} }, [ _('Change layout') ]);

		return Promise.all([ net.fetchAll(), this.ping() ]).then(([ data ]) => {
			this.update(data);
			this.renderEditor();
			this.arrange();
			poll.add(() => this.sample(), SAMPLE_SECONDS);
			poll.add(refresh, 10);
			poll.add(() => this.ping().then(() => { this.renderHero(); this.renderQuality(); }), PING_SECONDS);
			poll.add(net.fetchSlow, 60);
			return E('div', { 'class': 'nx-home' }, [ this.hero, this.tiles, this.grid, this.editor, this.editButton ]);
		});
	},

	ping() {
		return net.ping().then((ms) => {
			pings.push(ms);
			if (pings.length > PINGS)
				pings.shift();
			this.topo.reach(ms != null);
		});
	},

	update(data) {
		this.data = data;
		this.renderHero();
		this.renderTiles();
		this.topo.update(data);
		this.list.update(data);
		this.renderRouter();
		this.renderWifi();
		this.renderQuality();
		this.renderSecurity();
		this.renderTools();
		this.renderShortcuts();
		this.renderServices();
	},

	/* ---- the reader's own choice of cards ---- */
	arrange() {
		this.grid.replaceChildren(...this.layout.order.filter((id) => !this.layout.hidden.includes(id)).map((id) => this.el[id]));
		this.drawPlot();
		/* its buttons lead only to cards that are shown */
		this.shown = null;
		this.renderHero();
	},

	renderEditor(focus) {
		const { order, hidden } = this.layout;
		const apply = (focusOn) => { saveLayout(this.layout); this.renderEditor(focusOn); this.arrange(); };
		const move = (i, step, dir) => {
			[ order[i], order[i + step] ] = [ order[i + step], order[i] ];
			apply(order[i + step] + dir);
		};
		this.editor.replaceChildren(E('h2', {}, [ _('Change layout') ]),
			E('p', { 'class': 'nx-note' }, [ _('Choose what Home shows, and in which order. This is saved in this browser only.') ]),
			E('ul', {}, order.map((id, i) => E('li', {}, [
				E('label', {}, [ E('span', { 'class': 'cbi-checkbox' }, [ E('input', { 'type': 'checkbox', 'checked': hidden.includes(id) ? null : '', 'change': (ev) => {
					this.layout.hidden = ev.target.checked ? hidden.filter((h) => h != id) : hidden.concat(id);
					apply(id);
				}, 'data-key': id }) ]), CARDS[id] ]),
				E('button', { 'type': 'button', 'class': 'btn cbi-button', 'data-key': id + 'up', 'disabled': i ? null : '', 'aria-label': _('Move %s up').format(CARDS[id]), 'click': () => move(i, -1, 'up') }, [ '↑' ]),
				E('button', { 'type': 'button', 'class': 'btn cbi-button', 'data-key': id + 'down', 'disabled': i < order.length - 1 ? null : '', 'aria-label': _('Move %s down').format(CARDS[id]), 'click': () => move(i, 1, 'down') }, [ '↓' ])
			]))),
			E('button', { 'type': 'button', 'class': 'btn cbi-button', 'data-key': 'reset', 'click': () => { this.layout = { order: Object.keys(CARDS), hidden: HIDDEN.slice() }; apply('reset'); } }, [ _('Back to the standard layout') ]));
		if (focus)
			this.editor.querySelector('[data-key="%s"]'.format(focus))?.focus();
	},

	renderHero() {
		const { wan, upstream, accessPoint } = this.data, board = net.board();
		const delay = pings[pings.length - 1], address = wan?.['ipv4-address']?.[0]?.address;
		let state, title, text;

		if (!wan?.up)
			[ state, title, text ] = [ 'bad', _('No internet connection'), _('The router has no link to your provider. Check the cable in the WAN port and that the provider\'s box is on.') ];
		else if (delay == null)
			[ state, title, text ] = [ 'warn', _('Connected, but the internet is not answering'), _('The cable and address are fine, so the fault is probably at your provider.') ];
		else
			[ state, title, text ] = [ 'good', _('Internet is working'), _('Answers in %d ms. Connected for %s.').format(Math.round(delay), net.duration(wan.uptime)) ];

		const facts = [
			/* behind another router the address it gave is not the internet address */
			[ accessPoint ? _('Address') : upstream && net.isPrivate(address) ? _('Address from %s').format(upstream.name) : _('Internet address'), address, true ],
			[ _('IPv6'), this.data.ipv6, true ],
			[ _('Model'), board.model ],
			[ _('Software'), board.release?.version ? '%s %s'.format(board.release.distribution || 'OpenWrt', board.release.version) : null ]
		].filter((f) => f[1]);
		const todo = this.attention();
		const now = JSON.stringify([ title, text, facts, todo ]);
		if (this.shown == now)
			return;
		/* Only a change of state is read out, not every new delay. */
		const live = this.state && this.state != state ? 'polite' : 'off';
		const focus = this.hero.contains(document.activeElement) ? document.activeElement.dataset.key : null;
		this.state = state;
		this.shown = now;
		this.hero.replaceChildren(
			E('div', { 'class': 'nx-status ' + state, 'aria-live': live }, [ E('span', { 'class': 'nx-mark', 'aria-hidden': 'true' }, [ state == 'good' ? '✓' : '!' ]), E('div', {}, [ E('h2', {}, [ title ]), E('p', {}, [ text ]) ]) ]),
			E('dl', { 'class': 'nx-facts' }, facts.flatMap(([ k, v, mono ]) => [ E('dt', {}, [ k ]), E('dd', { 'class': mono ? 'nx-mono' : '' }, [ v ]) ])),
			todo.length ? E('ul', { 'class': 'nx-attn', 'aria-label': _('Needs a look') }, todo.map((t) => E('li', { 'class': t.level }, [
				this.layout.hidden.includes(t.card) ? E('span', {}, [ E('i'), t.text ])
					: E('button', { 'type': 'button', 'data-key': t.card + t.text, 'click': () => this.show(t.card) }, [ E('i'), t.text ]) ])))
				: state == 'good' ? E('p', { 'class': 'nx-attn' }, [ _('Nothing needs a look.') ]) : '');
		if (focus)
			this.hero.querySelector('[data-key="%s"]'.format(CSS.escape(focus)))?.focus();
	},

	/* The warnings of all cards in a few words, so that nobody has to scroll to find them. */
	attention() {
		const fresh = this.data.devices.filter((d) => d.isNew).length, tips = this.wifiAdvice().length;
		return [
			...this.securityChecks().filter((c) => c.level == 'bad' || c.level == 'warn').map((c) => ({ level: c.level, text: c.text, card: 'security' })),
			fresh ? { level: 'info', text: fresh == 1 ? _('1 new device') : _('%d new devices').format(fresh), card: 'security' } : null,
			tips ? { level: 'warn', text: tips == 1 ? _('1 Wi-Fi tip') : _('%d Wi-Fi tips').format(tips), card: 'wifi' } : null,
			...this.routerWarnings().map((text) => ({ level: 'warn', text, card: 'router' }))
		].filter((t) => t);
	},

	show(id) {
		this.el[id].scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
		this.el[id].setAttribute('tabindex', '-1');
		this.el[id].focus({ preventScroll: true });
	},

	renderTiles() {
		const { devices: list, routers, upstream } = this.data, fw = net.firewall(this.data);
		const tile = (value, label, path) => E(net.has(path) ? 'a' : 'div', { 'class': 'nx-card', 'href': net.has(path) ? L.url('admin', path) : null }, [ E('b', {}, [ String(value) ]), E('span', {}, [ label ]) ]);
		const online = list.filter((d) => d.online).length, boxes = routers.length + 1 + (upstream ? 1 : 0), open = fw?.outside.length ? fw.count : null;
		if (this.tiles.contains(document.activeElement))
			return;
		this.tiles.replaceChildren(
			tile(online, online == 1 ? _('Device connected') : _('Devices connected'), 'devices'),
			tile(boxes, boxes == 1 ? _('Router in the network') : _('Routers in the network'), 'netmap'),
			open == null ? '' : tile(open, open == 1 ? _('Opening to the internet') : _('Openings to the internet'), 'network/firewall'));
	},

	renderTraffic() {
		const value = (cls, label) => E('div', { 'class': 'nx-rate ' + cls }, [ E('span', {}, [ label ]), E('b', {}, [ '–' ]), E('small', {}, []) ]);
		this.rates = { rx: value('rx', _('Download')), tx: value('tx', _('Upload')) };
		this.plot = E('div', { 'class': 'nx-plot', 'tabindex': '0', 'role': 'img', 'aria-label': _('Internet traffic in the last 3 minutes') });
		this.tip = E('div', { 'class': 'nx-tip', 'hidden': '' });
		this.plot.addEventListener('pointermove', (ev) => {
			const box = this.plot.getBoundingClientRect();
			this.hover = Math.round((ev.clientX - box.left) / box.width * (SAMPLES - 1));
			this.drawPlot();
		});
		this.plot.addEventListener('pointerleave', () => { this.hover = null; this.drawPlot(); });
		this.plot.addEventListener('keydown', (ev) => {
			const step = { ArrowLeft: -1, ArrowRight: 1 }[ev.key];
			if (step) {
				ev.preventDefault();
				this.hover = Math.min(SAMPLES - 1, Math.max(0, (this.hover ?? SAMPLES - 1) + step));
				this.drawPlot();
			}
		});
		this.plot.addEventListener('blur', () => { this.hover = null; this.drawPlot(); });
		return E('section', { 'class': 'nx-card nx-wide' }, [
			E('h2', {}, [ _('Internet traffic') ]),
			E('div', { 'class': 'nx-rates' }, [ this.rates.rx, this.rates.tx ]),
			this.plot, this.total = E('p', { 'class': 'nx-note' }, [])
		]);
	},

	/* One question to the router feeds the graph and every speed on the map. */
	sample() {
		const data = this.data;
		return net.fetchLinks().then((links) => {
			const now = net.speeds(data, links), point = now.wan, s = links[data.wanDevice]?.statistics;
			this.topo.live(now);
			if (s)
				this.total.textContent = _('Since the router started: %s down, %s up').format('%1024.1mB'.format(s.rx_bytes), '%1024.1mB'.format(s.tx_bytes));
			if (!point)
				return;
			this.samples.push(point);
			if (this.samples.length > SAMPLES)
				this.samples.shift();
			for (const key of [ 'rx', 'tx' ]) {
				const [ number, unit ] = net.speed(point[key]);
				this.rates[key].querySelector('b').textContent = number;
				this.rates[key].querySelector('small').textContent = unit;
			}
			this.drawPlot();
		});
	},

	drawPlot() {
		const W = this.plot.clientWidth || 600, H = 190, pad = 22, data = this.samples;
		if (!data.length)
			return this.plot.replaceChildren(E('p', { 'class': 'nx-none' }, [ _('Measuring…') ]));

		const peak = Math.max(1e5, ...data.map((p) => Math.max(p.rx, p.tx)));
		const base = Math.pow(10, Math.floor(Math.log10(peak)));
		const top = [ 1, 2, 5, 10 ].map((n) => n * base).find((n) => n >= peak);
		const first = SAMPLES - data.length;
		const x = (i) => (first + i) / (SAMPLES - 1) * W;
		const y = (v) => H - pad - v / top * (H - pad - 10);
		const line = (key) => data.map((p, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(p[key]).toFixed(1)).join('');
		const parts = [];

		[ 0, .5, 1 ].forEach((f) => {
			const label = net.svg('text', { x: 0, y: y(top * f) - 4 });
			label.textContent = f ? net.speed(top * f).join(' ') : '';
			parts.push(net.svg('line', { x1: 0, x2: W, y1: y(top * f), y2: y(top * f), 'class': 'grid' }), label);
		});
		parts.push(net.svg('path', { d: line('rx') + 'L%s %sL%s %sZ'.format(x(data.length - 1), y(0), x(0), y(0)), 'class': 'rx fill' }));
		parts.push(net.svg('path', { d: line('rx'), 'class': 'rx line' }), net.svg('path', { d: line('tx'), 'class': 'tx line' }));
		/* one point is a dot at the right edge: say so until there is a line to see */
		if (data.length < 2) {
			const wait = net.svg('text', { x: W / 2, y: H / 2, 'text-anchor': 'middle', 'class': 'wait' });
			wait.textContent = _('Measuring…');
			parts.push(wait);
		}
		[ [ 0, 'start', _('3 min ago') ], [ W, 'end', _('now') ] ].forEach(([ at, anchor, text ]) => {
			const label = net.svg('text', { x: at, y: H - 4, 'text-anchor': anchor });
			label.textContent = text;
			parts.push(label);
		});

		const index = this.hover == null ? -1 : this.hover - first;
		const point = data[index];
		if (point) {
			parts.push(net.svg('line', { x1: x(index), x2: x(index), y1: 6, y2: y(0), 'class': 'cross' }));
			[ 'rx', 'tx' ].forEach((key) => parts.push(net.svg('circle', { cx: x(index), cy: y(point[key]), r: 4, 'class': key + ' dot' })));
			this.tip.replaceChildren(
				E('small', {}, [ _('%d seconds ago').format((data.length - 1 - index) * SAMPLE_SECONDS) ]),
				E('div', { 'class': 'rx' }, [ E('b', {}, [ net.speed(point.rx).join(' ') ]), ' ', _('Download') ]),
				E('div', { 'class': 'tx' }, [ E('b', {}, [ net.speed(point.tx).join(' ') ]), ' ', _('Upload') ]));
			this.tip.style.left = Math.min(Math.max(x(index), 80), W - 80) + 'px';
		}
		this.tip.hidden = !point;
		this.plot.replaceChildren(net.svg('svg', { viewBox: '0 0 %d %d'.format(W, H), width: W, height: H, 'aria-hidden': 'true' }, parts), this.tip);
	},

	usage() {
		const { info, cpu, flows, flowsMax } = this.data;
		const ratio = (part, whole) => whole ? Math.min(1, Math.max(0, part / whole)) : null;
		return { cpu, memory: info.memory ? ratio(info.memory.total - (info.memory.available ?? info.memory.free), info.memory.total) : null,
			disk: info.root ? ratio(info.root.used, info.root.total) : null, load: ratio(flows, flowsMax) };
	},

	routerWarnings() {
		const { cpu, memory, disk, load } = this.usage();
		return [ [ cpu, _('The processor is very busy') ], [ memory, _('Memory is nearly full') ], [ disk, _('Storage is nearly full') ], [ load, _('Very many connections are open') ] ].filter(([ v ]) => v > .9).map((v) => v[1]);
	},

	renderRouter() {
		const { info, flows, temp } = this.data, { cpu, memory, disk, load } = this.usage(), high = this.routerWarnings();
		const R = 15.9155;	/* a circle of length 100 */
		const ring = (label, used, text) => used == null ? '' : E('div', { 'class': 'nx-ring' + (used > .9 ? ' high' : ''), 'role': 'img', 'aria-label': '%s: %s'.format(label, text) }, [
			net.svg('svg', { viewBox: '0 0 36 36', 'aria-hidden': 'true' }, [ net.svg('circle', { cx: 18, cy: 18, r: R }), net.svg('circle', { cx: 18, cy: 18, r: R, 'class': 'on', 'stroke-dasharray': '%d 100'.format(Math.max(1, used * 100)), transform: 'rotate(-90 18 18)' }) ]),
			E('b', {}, [ text ]), E('span', {}, [ label ]) ]);
		const percent = (v) => '%d%%'.format(v * 100);
		this.el.router.replaceChildren(E('h2', {}, [ _('Router') ]), E('div', { 'class': 'nx-rings' + ([ cpu, memory, disk, load ].filter((v) => v != null).length == 3 ? ' three' : '') }, [
			ring(_('Processor'), cpu, percent(cpu || 0)), ring(_('Memory'), memory, percent(memory || 0)), ring(_('Storage'), disk, percent(disk || 0)), ring(_('Connections'), load, String(flows || 0)) ]),
			E('dl', { 'class': 'nx-facts' }, [ [ _('Running for'), info.uptime ? net.duration(info.uptime) : null ], [ _('Temperature'), temp ? '%d °C'.format(Math.round(temp)) : null ],
				[ _('Memory free'), info.memory ? '%1024.0mB'.format(info.memory.available ?? info.memory.free) : null ] ].filter((f) => f[1]).flatMap(([ k, v ]) => [ E('dt', {}, [ k ]), E('dd', {}, [ v ]) ])),
			high.length ? E('ul', { 'class': 'nx-checks' }, high.map((t) => E('li', { 'class': 'warn' }, [ E('span', { 'class': 'nx-mark', 'aria-hidden': 'true' }, [ '!' ]), E('span', {}, [ t ]) ]))) : '');
	},

	wifiAdvice() {
		const { radios, devices: list, routers } = this.data;
		const far = list.filter((d) => d.wifi?.signal < -76).map((d) => d.name || d.ip || d.mac);
		const loose = routers.filter((b) => b.links[0]?.signal < -70).map((b) => b.name);
		const full = radios.filter((r) => r.load >= .7).map((r) => r.band);
		return [
			loose.length ? _('The Wi-Fi link to %s is not strong. Move it closer, or use a cable.').format(loose.join(', ')) : null,
			far.length ? _('Weak signal: %s. A closer access point would help.').format(far.join(', ')) : null,
			full.length ? _('The %s channel is very busy. Neighbours may be using it too; another channel can help.').format(full.join(', ')) : null
		].filter((t) => t);
	},

	/* From the radios' own counters. Nothing here scans or changes the Wi-Fi. */
	renderWifi() {
		const { radios } = this.data, el = this.el.wifi, advice = this.wifiAdvice();
		el.hidden = !radios.length;
		if (el.hidden || (el != document.activeElement && el.contains(document.activeElement)))
			return;
		const word = (load) => load < .4 ? _('Quiet') : load < .7 ? _('Busy') : _('Very busy');
		el.replaceChildren(E('h2', {}, [ _('Wi-Fi health') ]), E('ul', { 'class': 'nx-radios' }, radios.map((r) => E('li', {}, [
			E('b', {}, [ r.band ]), E('span', {}, [ [ _('Channel %d').format(r.channel), r.width ? r.width + ' MHz' : null, r.users == 1 ? _('1 connected') : _('%d connected').format(r.users) ].filter((v) => v).join(', ') ]),
			r.load == null ? '' : E('div', { 'class': 'nx-meter' + (r.load >= .7 ? ' high' : '') }, [ E('div', { 'role': 'progressbar', 'aria-label': _('Channel in use, %s').format(r.band), 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(r.load * 100) }, [ E('i', { 'style': 'width:%d%%'.format(Math.max(2, r.load * 100)) }) ]),
				E('small', {}, [ _('%s, channel in use %d%% of the time').format(word(r.load), r.load * 100) ]) ])
		]))), advice.length ? E('ul', { 'class': 'nx-checks' }, advice.map((t) => E('li', { 'class': 'warn' }, [ E('span', { 'class': 'nx-mark', 'aria-hidden': 'true' }, [ '!' ]), E('span', {}, [ t ]) ])))
			: E('p', { 'class': 'nx-note' }, [ _('Every signal is fine.') ]));
	},

	renderQuality() {
		const ok = pings.filter((ms) => ms != null), lost = pings.length - ok.length;
		const top = Math.max(50, ...ok);
		this.el.quality.replaceChildren(E('h2', {}, [ _('Connection quality') ]),
			E('div', { 'class': 'nx-rate' }, [ E('b', {}, [ ok.length ? String(Math.round(ok.reduce((a, b) => a + b, 0) / ok.length)) : '–' ]), E('small', {}, [ _('ms average delay') ]) ]),
			E('div', { 'class': 'nx-pings', 'aria-hidden': 'true' }, Array.from({ length: PINGS }, (_x, i) => {
				const ms = pings[i - PINGS + pings.length];
				return E('i', ms === undefined ? { 'class': 'none' } : ms == null ? { 'class': 'lost', 'title': _('No answer') }
					: { 'style': 'height:%d%%'.format(Math.max(8, ms / top * 100)), 'title': '%d ms'.format(ms) });
			})),
			E('p', { 'class': 'nx-note' }, [ pings.length < 2 ? _('Checked every 30 seconds while this page is open.')
				: _('%d checks, %d without an answer. Slowest %d ms.').format(pings.length, lost, ok.length ? Math.max(...ok) : 0) ]));
	},

	/* Reads the firewall rules and the Wi-Fi encryption; changes nothing. */
	securityChecks() {
		const out = [], add = (level, text, path, details) => out.push({ level, text, path, details: details || [] });
		const fw = net.firewall(this.data), { upstream, wan } = this.data, address = wan?.['ipv4-address']?.[0]?.address;

		if (fw && (fw.outside.length || fw.unzoned)) {
			const off = net.services()?.firewall?.enabled === false, upnpOn = uci.get('upnpd', 'config', 'enabled') == '1';
			/* "good" only for what is known: not while the firewall is off, or the settings are not the ones in use */
			const sure = !off && !fw.pending && !fw.unzoned;
			if (off)
				add('bad', _('The firewall is switched off'), 'system/startup');
			if (fw.pending)
				add('warn', _('Firewall changes are saved but not applied yet. What is open now may differ from this list.'), 'network/firewall');
			if (fw.unzoned)
				add('warn', _('The internet connection is in no firewall zone'), 'network/firewall');
			if (fw.admin)
				add(fw.adminLimited ? 'warn' : 'bad', fw.adminLimited ? _('This router can be reached from some internet addresses') : _('This router can be reached from the internet'), 'network/firewall');
			else if (fw.routerPort)
				add('info', _('A port of this router itself is open to the internet. Check that it is not its login.'), 'network/firewall');
			else if (sure)
				add('good', _('Router login is closed to the internet'), 'network/firewall');
			fw.wide.forEach((name) => add('bad', _('The internet can reach your whole network "%s"').format(name), 'network/firewall'));
			const parts = [ fw.forwards.length ? (fw.forwards.length == 1 ? _('1 port forward') : _('%d port forwards').format(fw.forwards.length)) : null,
				fw.open.length ? (fw.open.length == 1 ? _('1 firewall rule') : _('%d firewall rules').format(fw.open.length)) : null ].filter((t) => t);
			if (parts.length) {
				add('info', _('Open to the internet: %s').format(parts.join(', ')), 'network/firewall', fw.list);
				/* Behind another router nothing arrives unless that one passes it on. */
				if (net.isShared(address))
					add('info', _('Your provider shares one internet address between customers. Over IPv4, ports opened here cannot be reached from the internet.'), '');
				else if (upstream && net.isPrivate(address))
					add('info', _('This router is behind %s. A port opened here must be forwarded there too.').format(upstream.name), '');
			}
			else if (sure && !fw.count && !upnpOn)
				add('good', _('No ports are opened in the firewall settings'), 'network/firewall');
			if (fw.includes)
				add('info', _('The firewall also loads rules from a file. They are not checked here.'), 'network/firewall');
		}

		/* Plain http to this router: what is typed here can be read by others on the same network. */
		if (!window.isSecureContext)
			add('info', _('This page is not encrypted. Open the router with https:// to protect your password.'), '');

		const aps = net.radios().filter((r) => !r.bridgeLink && r.info.mode == 'Master' && r.info.ssid);
		if (aps.length) {
			const name = (list) => [ ...new Set(list.map((ap) => ap.info.ssid)) ].join(', ');
			const open = aps.filter((ap) => ap.info.encryption && !ap.info.encryption.enabled);
			const old = aps.filter((ap) => ap.info.encryption?.enabled && (ap.info.encryption.wep || L.toArray(ap.info.encryption.wpa).includes(1)));
			if (open.length)
				add('warn', _('Wi-Fi without a password: %s').format(name(open)), 'network/wireless');
			if (old.length)
				add('warn', _('Wi-Fi with old, weak protection: %s').format(name(old)), 'network/wireless');
			if (!open.length && !old.length)
				add('good', _('All Wi-Fi uses WPA2 or WPA3'), 'network/wireless');
		}

		const upnp = uci.get('upnpd', 'config', 'enabled');
		if (upnp != null)
			add(upnp == '1' ? 'warn' : 'good', upnp == '1' ? _('UPnP is on: devices can open ports by themselves') : _('UPnP is off'), 'services/upnp');
		return out;
	},

	renderSecurity() {
		const checks = this.securityChecks(), bad = checks.filter((c) => c.level == 'bad' || c.level == 'warn').length;
		const fresh = this.data.devices.filter((d) => d.isNew), el = this.el.security;
		const mark = { good: '✓', info: 'i', warn: '!', bad: '!' }, word = { good: _('OK'), info: _('Note'), warn: _('Warning'), bad: _('Danger') };
		el.hidden = !checks.length && !fresh.length;
		if (el != document.activeElement && el.contains(document.activeElement))
			return;
		el.replaceChildren(E('h2', {}, [ _('Security check') ]),
			E('p', { 'class': 'nx-note' }, [ bad ? _('%d to look at').format(bad) : _('Nothing to fix') ]),
			fresh.length ? E('div', { 'class': 'nx-fresh' }, [ E('b', {}, [ fresh.length == 1 ? _('1 new device') : _('%d new devices').format(fresh.length) ]), E('p', {}, [ fresh.map((d) => d.name || d.ip || d.mac).join(', ') ]),
				E('button', { 'type': 'button', 'class': 'btn cbi-button', 'click': (ev) => { ev.target.blur(); net.learn(fresh); fresh.forEach((d) => { d.isNew = false; }); this.renderSecurity(); this.renderHero(); this.list.update(this.data); } }, [ _('I know them') ]) ]) : '',
			E('ul', { 'class': 'nx-checks' }, checks.map((c) => E('li', { 'class': c.level }, [
				E('span', { 'class': 'nx-mark', 'role': 'img', 'aria-label': word[c.level] }, [ mark[c.level] ]),
				E('div', {}, [ c.path && net.has(c.path) ? E('a', { 'href': L.url('admin', c.path) }, [ c.text ]) : E('span', {}, [ c.text ]),
					c.details.length ? E('ul', { 'class': 'nx-open' }, c.details.slice(0, OPEN_SHOWN).map((d) => E('li', {}, [ E('span', { 'class': 'nx-mono' }, [ d.text ]), d.name ? ' ' + d.name : '' ]))
						.concat(c.details.length > OPEN_SHOWN ? [ E('li', {}, [ _('and %d more').format(c.details.length - OPEN_SHOWN) ]) ] : [])) : '' ])
			]))));
	},

	renderShortcuts() {
		if (!this.el.shortcuts.firstChild)
			this.el.shortcuts.replaceChildren(E('h2', {}, [ _('Shortcuts') ]), E('div', { 'class': 'nx-links' },
				SHORTCUTS.filter(([ path ]) => net.has(path)).map(([ path, label ]) => E('a', { 'class': 'btn cbi-button', 'href': L.url('admin', path) }, [ label ]))));
	},

	renderServices() {
		const list = net.services() ? Object.keys(SERVICES).filter((name) => net.services()[name]) : [];
		this.el.services.hidden = !list.length;
		this.el.services.replaceChildren(E('h2', {}, [ _('Services') ]), E('ul', { 'class': 'nx-checks' }, list.map((name) => {
			const s = net.services()[name];
			/* Some services only set things up and stop; for them "on at start" is the whole answer. */
			const oneshot = s.running == null || [ 'firewall', 'sqm' ].includes(name);
			/* The ad blocker loads its list into the name server and exits: its own report says if it works. */
			const ads = name == 'adblock' ? this.data.adblock?.adblock_status : null;
			const on = ads ? ADS_ON.includes(ads) : oneshot ? s.enabled : s.running;
			return E('li', { 'class': on ? 'good' : s.enabled ? 'warn' : 'off' }, [
				E('span', { 'class': 'nx-mark', 'aria-hidden': 'true' }, [ on ? '✓' : s.enabled ? '!' : '–' ]),
				E('span', {}, [ SERVICES[name] ]), E('small', {}, [ on ? _('On') : s.enabled ? _('Stopped') : _('Off') ])
			]);
		})));
	},

	renderTools() {
		const tool = (title, text, actions) => E('section', { 'class': 'nx-card nx-tool' }, [ E('h2', {}, [ title ]), E('div', { 'class': 'nx-tooltext' }, text), E('div', { 'class': 'nx-actions' }, actions) ]);
		const open = (label, path) => E('a', { 'class': 'btn cbi-button', 'href': L.url('admin', path) }, [ label ]);
		const missing = (title, text, pkg) => tool(title, [ text ], [ E('a', { 'class': 'btn cbi-button', 'href': L.url('admin/system/package-manager') + '?query=' + pkg }, [ _('Find add-on') ]) ]);
		const out = [];

		const ads = this.data.adblock;
		if (net.has('services/adblock'))
			out.push(tool(_('Ad blocker'), ADS_ON.includes(ads?.adblock_status)
				? [ E('b', {}, [ ads.blocked_domains ]), ' ', _('ad and tracker addresses blocked') ]
				: [ _('Not blocking right now.') ], [ open(_('Open ad blocker'), 'services/adblock') ]));
		else
			out.push(missing(_('Ad blocker'), _('Blocks ads for every device on your networks.'), 'luci-app-adblock'));

		if (net.has('services/wol')) {
			const targets = [ ...uci.sections('luci-wol', 'target'), ...uci.sections('luci-wol', 'wol-target') ].filter((t) => t.mac);
			out.push(tool(_('Wake a computer'), [ targets.length ? _('Switch on a computer that is asleep or off.') : _('Add your servers once, then start them from here.') ], [
				...targets.map((t) => E('button', { 'class': 'btn cbi-button', 'click': ui.createHandlerFn(this, 'wake', t) }, [ t.name || t.mac ])),
				open(targets.length ? _('Edit list') : _('Add a computer'), 'services/wol')
			]));
		}
		else
			out.push(missing(_('Wake a computer'), _('Switches on servers over the network.'), 'luci-app-wol'));

		if (net.has('services/nlbw'))
			out.push(tool(_('Data use'), [ _('Counts how much data each device uses.') ], [ open(_('Open data use'), 'services/nlbw') ]));
		else
			out.push(missing(_('Data use'), _('Shows how much data each device uses.'), 'luci-app-nlbwmon'));

		if (net.has('services/ttyd'))
			out.push(tool(_('Terminal'), [ _('Command line for this router. Asks for the password.') ], [ open(_('Open terminal'), 'services/ttyd') ]));
		else
			out.push(missing(_('Terminal'), _('Command line for this router in the browser.'), 'luci-app-ttyd'));

		/* Do not redraw while someone is using a button here. */
		if (!this.el.tools.contains(document.activeElement))
			this.el.tools.replaceChildren(...out);
	},

	wake(target) {
		const args = target.iface ? [ '-i', target.iface, target.mac ] : [ target.mac ];
		return callWake('/usr/bin/etherwake', args).then((res) => {
			ui.addTimeLimitedNotification(null, E('p', {}, [ res?.code ? _('Could not send the wake signal to %s.').format(target.name || target.mac)
				: _('Wake signal sent to %s. It can take a minute to start.').format(target.name || target.mac) ]), 6000, res?.code ? 'error' : 'info');
		});
	}
});
