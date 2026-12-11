'use strict';
/* Home: the state of the whole network on one page.
 *
 * Compatibility rule: every source is optional. A call the router does not know, an add-on that is
 * not installed or a sensor it does not have gives null, and the card or line is left out.
 * Security rule: this page never reads Wi-Fi keys. Wi-Fi names and encryption come from iwinfo and
 * the network of each radio from the bridge it is in, not from the wireless configuration. */
'require view';
'require poll';
'require rpc';
'require fs';
'require uci';
'require ui';

const callBoard = rpc.declare({ object: 'system', method: 'board' });
const callInfo = rpc.declare({ object: 'system', method: 'info' });
const callInterfaces = rpc.declare({ object: 'network.interface', method: 'dump', expect: { interface: [] } });
const callDevices = rpc.declare({ object: 'network.device', method: 'status', expect: { '': {} } });
const callDevice = rpc.declare({ object: 'network.device', method: 'status', params: [ 'name' ] });
const callRadios = rpc.declare({ object: 'iwinfo', method: 'devices', expect: { devices: [] } });
const callRadio = rpc.declare({ object: 'iwinfo', method: 'info', params: [ 'device' ] });
const callServices = rpc.declare({ object: 'rc', method: 'list', expect: { '': {} } });
const callStations = rpc.declare({ object: 'iwinfo', method: 'assoclist', params: [ 'device' ], expect: { results: [] } });
const callLeases = rpc.declare({ object: 'luci-rpc', method: 'getDHCPLeases', expect: { dhcp_leases: [] } });
const callHints = rpc.declare({ object: 'luci-rpc', method: 'getHostHints', expect: { '': {} } });
const callWake = rpc.declare({ object: 'luci.wol', method: 'exec', params: [ 'name', 'args' ] });

const SAMPLE_SECONDS = 3, SAMPLES = 60;
const PING_SECONDS = 30, PINGS = 40;
const LAYOUT_KEY = 'nx-home';

/* Kept outside the view, so the history survives a visit to another page. */
const pings = [];

const CARDS = {
	networks: _('Networks'), traffic: _('Internet traffic'), router: _('Router'), quality: _('Connection quality'),
	ports: _('Cable ports'), security: _('Security check'), devices: _('Devices'), tools: _('Tools'),
	shortcuts: _('Shortcuts'), services: _('Services')
};
/* Only services people ask about, by what they do. */
const SERVICES = {
	dnsmasq: _('Addresses and names (DHCP, DNS)'), firewall: _('Firewall'), wpad: _('Wi-Fi'), adblock: _('Ad blocker'),
	sysntpd: _('Clock'), dropbear: _('Remote login (SSH)'), nlbwmon: _('Data use counter'), ttyd: _('Terminal'), miniupnpd: _('Automatic port opening (UPnP)'),
	openvpn: 'OpenVPN', sqm: _('Traffic shaping (SQM)')
};
const SHORTCUTS = [
	[ 'network/wireless', _('Wi-Fi names and passwords') ], [ 'network/network', _('Interfaces') ], [ 'network/dhcp', _('Fixed addresses') ],
	[ 'network/firewall', _('Firewall and port forwards') ], [ 'system/package-manager', _('Software') ], [ 'system/flash', _('Backup and update') ],
	[ 'status/logs', _('Logs') ], [ 'system/neodrics', _('Theme') ], [ 'system/reboot', _('Restart router') ]
];
const NS = 'http://www.w3.org/2000/svg';

const soft = (promise, fallback) => L.resolveDefault(promise, fallback);

function svg(tag, attrs, children) {
	const node = document.createElementNS(NS, tag);
	for (const key in attrs)
		node.setAttribute(key, attrs[key]);
	(children || []).forEach((child) => node.appendChild(child));
	return node;
}

function toNumber(ip) {
	return String(ip).split('.').reduce((sum, part) => sum * 256 + +part, 0);
}

function inSubnet(ip, net) {
	const size = Math.pow(2, 32 - net.mask);
	return Math.floor(toNumber(ip) / size) == Math.floor(toNumber(net.address) / size);
}

function speed(bits) {
	if (bits >= 1e9) return [ (bits / 1e9).toFixed(2), 'Gbps' ];
	if (bits >= 1e6) return [ (bits / 1e6).toFixed(bits >= 1e8 ? 0 : 1), 'Mbps' ];
	return [ (bits / 1e3).toFixed(0), 'kbps' ];
}

function duration(seconds) {
	const d = Math.floor(seconds / 86400), h = Math.floor(seconds % 86400 / 3600), m = Math.floor(seconds % 3600 / 60);
	return d ? _('%d d %d h').format(d, h) : h ? _('%d h %d min').format(h, m) : _('%d min').format(m);
}

function pretty(name) {
	return name.charAt(0).toUpperCase() + name.slice(1);
}

function band(mhz) {
	return mhz > 5900 ? '6 GHz' : mhz > 4900 ? '5 GHz' : mhz ? '2.4 GHz' : '';
}

function readLayout() {
	let saved = {};
	try { saved = JSON.parse(localStorage.getItem(LAYOUT_KEY)) || {}; } catch (e) { /* blocked storage: built-in order */ }
	const all = Object.keys(CARDS);
	const order = L.toArray(saved.order).filter((id) => all.includes(id));
	return { order: order.concat(all.filter((id) => !order.includes(id))), hidden: L.toArray(saved.hidden).filter((id) => all.includes(id)) };
}

function saveLayout(layout) {
	try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout)); } catch (e) { /* kept for this visit only */ }
}

/* Does a firewall port list ("22", "80 443", "1-1000", empty for all) include one of these? */
function portsInclude(list, wanted) {
	const parts = L.toArray(list).join(' ').split(/[\s,]+/).filter((p) => p);
	return !parts.length || parts.some((p) => {
		const [ from, to ] = p.split(/[-:]/).map(Number);
		return wanted.some((w) => w >= from && w <= (to || from));
	});
}

function strength(dbm) {
	return dbm >= -60 ? [ 4, _('Excellent') ] : dbm >= -68 ? [ 3, _('Good') ] : dbm >= -76 ? [ 2, _('Fair') ] : [ 1, _('Weak') ];
}

function bars(level) {
	return svg('svg', { viewBox: '0 0 18 14', 'class': 'nx-bars', 'aria-hidden': 'true' }, [ 1, 2, 3, 4 ].map((n) =>
		svg('rect', { x: (n - 1) * 5, y: 14 - n * 3.5, width: 3, height: n * 3.5, rx: 1, 'class': n <= level ? 'on' : '' })));
}

/* Answers the question that matters: does the internet itself reply, not only the cable? */
function checkInternet() {
	const ask = (host) => soft(fs.exec('/bin/ping', [ '-c', '1', '-W', '2', host ]), { code: 1 });
	const read = (res) => res.code === 0 ? +(/time=([\d.]+)/.exec(res.stdout || '')?.[1] ?? 0) : null;
	return ask('1.1.1.1').then((res) => read(res) ?? ask('8.8.8.8').then(read));
}

return view.extend({
	handleSave: null,
	handleSaveApply: null,
	handleReset: null,

	load() {
		uci.unload([ 'firewall', 'upnpd', 'luci-wol' ]);
		return Promise.all([
			soft(callBoard(), {}), ui.menu.load(),
			...[ 'firewall', 'upnpd', 'luci-wol' ].map((name) => soft(uci.load(name)))
		]);
	},

	/* Wi-Fi names and encryption change rarely: ask once a minute. */
	fetchSlow() {
		return Promise.all([ soft(callRadios(), []), soft(callServices()) ]).then(([ names, services ]) => {
			const aps = names.filter((name) => !name.includes('.sta'));
			return Promise.all(aps.map((name) => soft(callRadio(name)))).then((infos) => {
				this.services = services;
				this.aps = aps.map((name, i) => ({ ifname: name, info: infos[i] || {} })).filter((ap) => ap.info.mode == 'Master' && ap.info.ssid);
			});
		});
	},

	fetchStatus() {
		const aps = this.aps || [];
		return Promise.all([
			soft(callInfo(), {}), soft(callInterfaces(), []), soft(callDevices(), {}), soft(callLeases(), []), soft(callHints(), {}),
			Promise.all(aps.map((ap) => soft(callStations(ap.ifname), []))),
			soft(fs.read('/sys/class/thermal/thermal_zone0/temp')),
			soft(fs.read('/proc/sys/net/netfilter/nf_conntrack_count')),
			soft(fs.read('/proc/sys/net/netfilter/nf_conntrack_max')),
			this.has('services/adblock') ? soft(fs.read('/var/run/adblock/adblock.runtime.json')) : null,
			this.has('services/nlbw') ? soft(fs.exec('/usr/libexec/nlbwmon-action', [ 'download', '-g', 'mac', '-o', '-rx_bytes,-tx_bytes' ])) : null
		]).then(([ info, ifaces, links, leases, hints, stations, temp, flows, flowsMax, adblock, usage ]) => ({
			info, ifaces, links, leases, hints, stations, temp: temp ? +temp / 1000 : null, flows: +flows || null, flowsMax: +flowsMax || null,
			adblock: this.json(adblock), usage: this.json(usage?.stdout)
		}));
	},

	json(text) {
		try { return text ? JSON.parse(text) : null; } catch (e) { return null; }
	},

	has(path) {
		let node = this.tree?.children?.admin;
		for (const part of path.split('/'))
			node = node?.children?.[part];
		return !!node;
	},

	/* Sort the raw answers into networks and devices. */
	digest(raw) {
		const aps = (this.aps || []).map((ap, i) => ({
			ssid: ap.info.ssid, band: band(ap.info.frequency), stations: raw.stations[i] || [],
			bridge: Object.keys(raw.links).find((name) => L.toArray(raw.links[name]['bridge-members']).includes(ap.ifname)) || ap.ifname
		}));
		const wan = raw.ifaces.find((i) => (i.route || []).some((r) => r.target == '0.0.0.0' && r.mask === 0));
		const networks = raw.ifaces
			.filter((i) => i.interface != 'loopback' && i.proto == 'static' && i != wan && i['ipv4-address']?.length)
			.map((i, index) => ({
				id: i.interface, name: pretty(i.interface), device: i.l3_device || i.device, up: i.up, net: i['ipv4-address'][0], slot: index % 3 + 1,
				ssids: [ ...new Set(aps.filter((ap) => ap.bridge == (i.l3_device || i.device)).map((ap) => ap.ssid)) ], devices: []
			}));

		const used = {};
		if (Array.isArray(raw.usage?.columns) && Array.isArray(raw.usage.data)) {
			const col = (name) => raw.usage.columns.indexOf(name);
			raw.usage.data.forEach((row) => {
				const mac = String(row[col('mac')]).toUpperCase();
				used[mac] = (used[mac] || 0) + row[col('rx_bytes')] + row[col('tx_bytes')];
			});
		}

		const wifi = {};
		aps.forEach((ap) => ap.stations.forEach((st) => { wifi[st.mac.toUpperCase()] = { signal: st.signal, band: ap.band, ssid: ap.ssid, bridge: ap.bridge }; }));

		const devices = {};
		raw.leases.forEach((lease) => {
			const mac = lease.macaddr.toUpperCase();
			devices[mac] = { mac, ip: lease.ipaddr, name: lease.hostname || raw.hints[mac]?.name };
		});
		Object.keys(wifi).forEach((mac) => {
			devices[mac] = devices[mac] || { mac, ip: L.toArray(raw.hints[mac]?.ipaddrs)[0], name: raw.hints[mac]?.name };
		});

		const list = Object.values(devices).map((dev) => {
			dev.wifi = wifi[dev.mac];
			dev.used = used[dev.mac];
			dev.network = networks.find((n) => dev.ip && inSubnet(dev.ip, n.net)) || networks.find((n) => n.device == dev.wifi?.bridge);
			dev.network?.devices.push(dev);
			return dev;
		}).filter((dev) => dev.network);

		list.sort((a, b) => a.network.slot - b.network.slot || (toNumber(a.ip || 0) - toNumber(b.ip || 0)));
		return { wan, networks, devices: list, hasUsage: !!raw.usage?.columns };
	},

	render([ board, tree ]) {
		this.tree = tree;
		this.board = board;
		this.samples = [];
		this.filter = 'all';
		this.query = '';
		this.layout = readLayout();

		/* The menu entry has no title (see menu-neodrics.js), so the page names itself. */
		document.title = [ board.hostname || 'OpenWrt', _('Home') ].join(' | ');
		const heading = document.querySelector('.fs-title-main');
		if (heading)
			heading.textContent = _('Home');

		const card = (cls) => E('section', { 'class': 'nx-card ' + cls });
		this.el = {
			networks: E('section', { 'class': 'nx-map nx-full', 'aria-label': _('Networks') }),
			traffic: this.renderTraffic(),
			router: card(''), quality: card(''), ports: card(''), security: card(''),
			devices: this.renderDeviceFrame(),
			tools: E('section', { 'class': 'nx-tools nx-full', 'aria-label': _('Tools') }),
			shortcuts: card('nx-wide'), services: card('')
		};
		this.status = E('section', { 'class': 'nx-status' });
		this.grid = E('div', { 'class': 'nx-grid' });
		this.editor = E('section', { 'class': 'nx-card nx-editor', 'id': 'nx-editor', 'hidden': '' });
		this.editButton = E('button', { 'type': 'button', 'class': 'btn cbi-button', 'aria-expanded': 'false', 'aria-controls': 'nx-editor', 'click': () => {
			this.editor.hidden = !this.editor.hidden;
			this.editButton.setAttribute('aria-expanded', String(!this.editor.hidden));
		} }, [ _('Change layout') ]);

		return this.fetchSlow().then(() => Promise.all([ this.fetchStatus(), this.ping() ])).then(([ raw ]) => {
			this.update(raw);
			this.renderEditor();
			this.arrange();
			poll.add(() => this.sample(), SAMPLE_SECONDS);
			poll.add(() => this.fetchStatus().then((next) => this.update(next)), 10);
			poll.add(() => this.ping().then(() => { this.renderStatus(); this.renderQuality(); }), PING_SECONDS);
			poll.add(() => this.fetchSlow(), 60);
			return E('div', { 'class': 'nx-home' }, [ E('div', { 'class': 'nx-hero' }, [ this.status, this.editButton ]), this.editor, this.grid ]);
		});
	},

	ping() {
		return checkInternet().then((ms) => {
			pings.push(ms);
			if (pings.length > PINGS)
				pings.shift();
		});
	},

	update(raw) {
		this.raw = raw;
		this.data = this.digest(raw);
		this.renderStatus();
		this.renderMap();
		this.renderRouter();
		this.renderQuality();
		this.renderPorts();
		this.renderSecurity();
		this.renderDevices();
		this.renderTools();
		this.renderShortcuts();
		this.renderServices();
	},

	/* ---- the reader's own choice of cards ---- */
	arrange() {
		this.grid.replaceChildren(...this.layout.order.filter((id) => !this.layout.hidden.includes(id)).map((id) => this.el[id]));
		this.drawPlot();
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
				E('label', {}, [ E('input', { 'type': 'checkbox', 'checked': hidden.includes(id) ? null : '', 'change': (ev) => {
					this.layout.hidden = ev.target.checked ? hidden.filter((h) => h != id) : hidden.concat(id);
					apply(id);
				}, 'data-key': id }), ' ', CARDS[id] ]),
				E('button', { 'type': 'button', 'class': 'btn cbi-button', 'data-key': id + 'up', 'disabled': i ? null : '', 'aria-label': _('Move %s up').format(CARDS[id]), 'click': () => move(i, -1, 'up') }, [ '↑' ]),
				E('button', { 'type': 'button', 'class': 'btn cbi-button', 'data-key': id + 'down', 'disabled': i < order.length - 1 ? null : '', 'aria-label': _('Move %s down').format(CARDS[id]), 'click': () => move(i, 1, 'down') }, [ '↓' ])
			]))),
			E('button', { 'type': 'button', 'class': 'btn cbi-button', 'data-key': 'reset', 'click': () => { this.layout = { order: Object.keys(CARDS), hidden: [] }; apply('reset'); } }, [ _('Back to the standard layout') ]));
		if (focus)
			this.editor.querySelector('[data-key="%s"]'.format(focus))?.focus();
	},

	renderStatus() {
		const wan = this.data?.wan;
		const address = wan?.['ipv4-address']?.[0]?.address;
		const delay = pings[pings.length - 1];
		let state, title, text;

		if (!wan?.up)
			[ state, title, text ] = [ 'bad', _('No internet connection'), _('The router has no link to your provider. Check the cable in the WAN port and that the provider\'s box is on.') ];
		else if (delay == null)
			[ state, title, text ] = [ 'warn', _('Connected, but the internet is not answering'), _('The cable and address are fine, so the fault is probably at your provider.') ];
		else
			[ state, title, text ] = [ 'good', _('Internet is working'), _('Answers in %d ms. Connected for %s. Address %s.').format(Math.round(delay), duration(wan.uptime), address || '-') ];

		if (this.shown == title + text)
			return;
		/* Only a change of state is read out, not every new delay. */
		this.status.setAttribute('aria-live', this.state && this.state != state ? 'polite' : 'off');
		this.state = state;
		this.shown = title + text;
		this.status.className = 'nx-status ' + state;
		this.status.replaceChildren(E('span', { 'class': 'nx-mark', 'aria-hidden': 'true' }, [ state == 'good' ? '✓' : '!' ]),
			E('div', {}, [ E('h2', {}, [ title ]), E('p', {}, [ text ]) ]));
	},

	renderMap() {
		const focus = [ ...this.el.networks.children ].indexOf(document.activeElement);
		this.el.networks.replaceChildren(...this.data.networks.map((n) => E('button', {
			'type': 'button',
			'class': 'nx-net n%d'.format(n.slot),
			'aria-pressed': String(this.filter == n.id),
			'click': () => this.setFilter(this.filter == n.id ? 'all' : n.id)
		}, [
			E('span', { 'class': 'nx-netname' }, [ n.name ]),
			E('span', { 'class': 'nx-count' }, [ String(n.devices.length) ]),
			E('span', { 'class': 'nx-sub' }, [ n.devices.length == 1 ? _('device') : _('devices') ]),
			E('span', { 'class': 'nx-ssid' }, [ n.ssids.length ? _('Wi-Fi: %s').format(n.ssids.join(', ')) : _('Cable only') ]),
			E('span', { 'class': 'nx-ssid nx-mono' }, [ '%s/%d'.format(n.net.address, n.net.mask) ])
		])));
		this.el.networks.children[focus]?.focus();
	},

	setFilter(id) {
		this.filter = id;
		this.renderMap();
		this.renderDevices();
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
			this.plot
		]);
	},

	sample() {
		const dev = this.data?.wan?.l3_device;
		if (!dev)
			return;
		return soft(callDevice(dev), {}).then((res) => {
			const now = performance.now() / 1000, s = res.statistics || {}, last = this.last;
			this.last = { now, rx: s.rx_bytes, tx: s.tx_bytes };
			if (s.rx_bytes == null || last?.rx == null || s.rx_bytes < last.rx || s.tx_bytes < last.tx)
				return;
			const span = now - last.now;
			const point = { rx: Math.max(0, (s.rx_bytes - last.rx) * 8 / span), tx: Math.max(0, (s.tx_bytes - last.tx) * 8 / span) };
			this.samples.push(point);
			if (this.samples.length > SAMPLES)
				this.samples.shift();
			for (const key of [ 'rx', 'tx' ]) {
				const [ number, unit ] = speed(point[key]);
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
			const label = svg('text', { x: 0, y: y(top * f) - 4 });
			label.textContent = f ? speed(top * f).join(' ') : '';
			parts.push(svg('line', { x1: 0, x2: W, y1: y(top * f), y2: y(top * f), 'class': 'grid' }), label);
		});
		parts.push(svg('path', { d: line('rx') + 'L%s %sL%s %sZ'.format(x(data.length - 1), y(0), x(0), y(0)), 'class': 'rx fill' }));
		parts.push(svg('path', { d: line('rx'), 'class': 'rx line' }), svg('path', { d: line('tx'), 'class': 'tx line' }));
		[ [ 0, 'start', _('3 min ago') ], [ W, 'end', _('now') ] ].forEach(([ at, anchor, text ]) => {
			const label = svg('text', { x: at, y: H - 4, 'text-anchor': anchor });
			label.textContent = text;
			parts.push(label);
		});

		const index = this.hover == null ? -1 : this.hover - first;
		const point = data[index];
		if (point) {
			parts.push(svg('line', { x1: x(index), x2: x(index), y1: 6, y2: y(0), 'class': 'cross' }));
			[ 'rx', 'tx' ].forEach((key) => parts.push(svg('circle', { cx: x(index), cy: y(point[key]), r: 4, 'class': key + ' dot' })));
			this.tip.replaceChildren(
				E('small', {}, [ _('%d seconds ago').format((data.length - 1 - index) * SAMPLE_SECONDS) ]),
				E('div', { 'class': 'rx' }, [ E('b', {}, [ speed(point.rx).join(' ') ]), ' ', _('Download') ]),
				E('div', { 'class': 'tx' }, [ E('b', {}, [ speed(point.tx).join(' ') ]), ' ', _('Upload') ]));
			this.tip.style.left = Math.min(Math.max(x(index), 80), W - 80) + 'px';
		}
		this.tip.hidden = !point;
		this.plot.replaceChildren(svg('svg', { viewBox: '0 0 %d %d'.format(W, H), width: W, height: H, 'aria-hidden': 'true' }, parts), this.tip);
	},

	renderRouter() {
		const { info, temp } = this.raw;
		const meter = (label, used, text) => E('div', { 'class': 'nx-meter' + (used > .9 ? ' high' : '') }, [
			E('span', {}, [ label ]), E('b', {}, [ text ]),
			E('div', { 'role': 'progressbar', 'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(used * 100) }, [
				E('i', { 'style': 'width:%d%%'.format(Math.min(100, Math.max(2, used * 100))) }) ])
		]);
		const ratio = (part, whole) => whole ? Math.min(1, Math.max(0, part / whole)) : null;
		const memory = info.memory ? ratio(info.memory.total - (info.memory.available ?? info.memory.free), info.memory.total) : null;
		const disk = info.root ? ratio(info.root.used, info.root.total) : null;
		const flows = ratio(this.raw.flows, this.raw.flowsMax);
		const facts = [
			[ _('Running for'), info.uptime ? duration(info.uptime) : null ],
			[ _('Temperature'), temp ? '%d °C'.format(temp) : null ],
			[ _('Version'), this.board.release?.version ],
			[ _('Model'), this.board.model ]
		].filter((f) => f[1]);

		this.el.router.replaceChildren(E('h2', {}, [ _('Router') ]),
			memory != null ? meter(_('Memory'), memory, '%d%%'.format(memory * 100)) : '',
			disk != null ? meter(_('Storage'), disk, '%d%%'.format(disk * 100)) : '',
			flows != null ? meter(_('Open connections'), flows, '%d'.format(this.raw.flows)) : '',
			E('dl', { 'class': 'nx-facts' }, facts.flatMap(([ k, v ]) => [ E('dt', {}, [ k ]), E('dd', {}, [ v ]) ])));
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

	renderPorts() {
		const { links } = this.raw, { networks, wan } = this.data;
		const ports = Object.keys(links).filter((name) => /^(wan|lan|eth|sfp|port)\d*$/.test(name)
			&& (links[name]['link-supported']?.length || links[name].speed) && !(name == 'eth0' && links.wan))
			.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
		const known = ports.length > 0;
		this.el.ports.hidden = !known;
		if (!known)
			return;
		this.el.ports.replaceChildren(E('h2', {}, [ _('Cable ports') ]), E('ul', { 'class': 'nx-ports' }, ports.map((name) => {
			const link = links[name], rate = parseInt(link.speed);
			const net = networks.find((n) => n.device == name || L.toArray(links[n.device]?.['bridge-members']).includes(name));
			const isWan = wan && (wan.device == name || wan.l3_device == name);
			return E('li', { 'class': (net ? 'n' + net.slot : '') + (link.carrier ? ' up' : '') }, [
				E('b', {}, [ name.toUpperCase() ]),
				E('span', {}, [ isWan ? _('Internet') : net ? net.name : _('Not used') ]),
				E('small', {}, [ !link.carrier ? _('No cable') : rate >= 1000 ? '%s Gbps'.format(rate / 1000) : rate > 0 ? '%d Mbps'.format(rate) : _('Connected') ])
			]);
		})));
	},

	/* Reads the firewall rules and the Wi-Fi encryption; changes nothing. */
	securityChecks() {
		const out = [], yes = (v) => v == null || v == '1' || v == 'on' || v == 'true' || v == 'yes';
		const add = (level, text, path) => out.push({ level, text, path });
		const zones = uci.sections('firewall', 'zone');
		const outside = zones.filter((z) => L.toArray(z.network).some((n) => /^wan/.test(n) || n == this.data.wan?.interface)).map((z) => z.name);

		if (outside.length) {
			const fromOutside = (s) => yes(s.enabled) && (outside.includes(s.src) || s.src == '*');
			const admin = zones.some((z) => outside.includes(z.name) && (z.input || uci.get_first('firewall', 'defaults', 'input')) == 'ACCEPT')
				|| uci.sections('firewall', 'rule').some((r) => fromOutside(r) && !r.dest && r.target == 'ACCEPT'
					&& /tcp|all|any|^$/.test(L.toArray(r.proto).join(' ')) && portsInclude(r.dest_port, [ 22, 80, 443 ]));
			add(admin ? 'bad' : 'good', admin ? _('This router can be reached from the internet') : _('Router login is closed to the internet'), 'network/firewall');
			const open = uci.sections('firewall', 'redirect').filter((r) => fromOutside(r) && r.target != 'SNAT').length;
			add(open ? 'info' : 'good', open ? (open == 1 ? _('Open to the internet: 1 port forward') : _('Open to the internet: %d port forwards').format(open)) : _('No ports are open to the internet'), 'network/firewall');
		}

		if (this.aps?.length) {
			const name = (list) => [ ...new Set(list.map((ap) => ap.info.ssid)) ].join(', ');
			const open = this.aps.filter((ap) => ap.info.encryption && !ap.info.encryption.enabled);
			const old = this.aps.filter((ap) => ap.info.encryption?.enabled && (ap.info.encryption.wep || L.toArray(ap.info.encryption.wpa).includes(1)));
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
		const mark = { good: '✓', info: 'i', warn: '!', bad: '!' }, word = { good: _('OK'), info: _('Note'), warn: _('Warning'), bad: _('Danger') };
		this.el.security.hidden = !checks.length;
		if (this.el.security.contains(document.activeElement))
			return;
		this.el.security.replaceChildren(E('h2', {}, [ _('Security check') ]),
			E('p', { 'class': 'nx-note' }, [ bad ? _('%d to look at').format(bad) : _('Nothing to fix') ]),
			E('ul', { 'class': 'nx-checks' }, checks.map((c) => E('li', { 'class': c.level }, [
				E('span', { 'class': 'nx-mark', 'role': 'img', 'aria-label': word[c.level] }, [ mark[c.level] ]),
				this.has(c.path) ? E('a', { 'href': L.url('admin', c.path) }, [ c.text ]) : E('span', {}, [ c.text ])
			]))));
	},

	renderShortcuts() {
		if (this.el.shortcuts.firstChild)
			return;
		this.el.shortcuts.replaceChildren(E('h2', {}, [ _('Shortcuts') ]), E('div', { 'class': 'nx-links' },
			SHORTCUTS.filter(([ path ]) => this.has(path)).map(([ path, label ]) => E('a', { 'class': 'btn cbi-button', 'href': L.url('admin', path) }, [ label ]))));
	},

	renderServices() {
		const list = this.services ? Object.keys(SERVICES).filter((name) => this.services[name]) : [];
		this.el.services.hidden = !list.length;
		this.el.services.replaceChildren(E('h2', {}, [ _('Services') ]), E('ul', { 'class': 'nx-checks' }, list.map((name) => {
			const s = this.services[name];
			/* Some services only set things up and stop; for them "on at start" is the whole answer. */
			const oneshot = s.running == null || [ 'firewall', 'sqm' ].includes(name);
			const on = oneshot ? s.enabled : s.running;
			return E('li', { 'class': on ? 'good' : s.enabled ? 'warn' : 'off' }, [
				E('span', { 'class': 'nx-mark', 'aria-hidden': 'true' }, [ on ? '✓' : s.enabled ? '!' : '–' ]),
				E('span', {}, [ SERVICES[name] ]), E('small', {}, [ on ? _('On') : s.enabled ? _('Stopped') : _('Off') ])
			]);
		})));
	},

	renderDeviceFrame() {
		this.chips = E('div', { 'class': 'nx-chips' });
		this.list = E('div', {});
		return E('section', { 'class': 'nx-card nx-devices nx-full' }, [
			E('div', { 'class': 'nx-head' }, [ E('h2', {}, [ _('Devices') ]), this.chips,
				E('input', { 'type': 'search', 'class': 'cbi-input-text', 'placeholder': _('Find a name or address'), 'aria-label': _('Find a name or address'), 'input': (ev) => {
					this.query = ev.target.value.trim().toLowerCase();
					this.renderDevices();
				} }) ]),
			this.list,
			E('p', { 'class': 'nx-note' }, [ _('A device stays on this list until its address expires, even after it is switched off.') ])
		]);
	},

	renderDevices() {
		const { networks, devices, hasUsage } = this.data;
		const shown = devices.filter((d) => (this.filter == 'all' || d.network.id == this.filter)
			&& (!this.query || [ d.name, d.ip, d.mac ].some((v) => String(v || '').toLowerCase().includes(this.query))));
		const chip = (id, label, count, slot) => E('button', {
			'type': 'button', 'class': 'nx-chip' + (slot ? ' n' + slot : ''), 'aria-pressed': String(this.filter == id), 'click': () => this.setFilter(id)
		}, [ label, ' ', E('span', {}, [ String(count) ]) ]);

		const rows = shown.map((d) => {
			const level = d.wifi ? strength(d.wifi.signal) : null;
			return E('tr', {}, [
				E('td', {}, [ E('b', {}, [ d.name || _('Unnamed device') ]), E('small', { 'class': 'nx-mono' }, [ d.mac ]) ]),
				E('td', { 'data-title': _('Network') }, [ E('span', { 'class': 'nx-tag n' + d.network.slot }, [ d.network.name ]) ]),
				E('td', { 'class': 'nx-mono', 'data-title': _('Address') }, [ d.ip || '–' ]),
				E('td', { 'data-title': _('Connection') }, level
					? [ bars(level[0]), E('span', { 'title': '%d dBm'.format(d.wifi.signal) }, [ '%s, %s'.format(level[1], d.wifi.band) ]) ]
					: [ _('Cable or another access point') ]),
				hasUsage ? E('td', { 'class': 'nx-num', 'data-title': _('Data this month') }, [ d.used ? '%1024.1mB'.format(d.used) : '–' ]) : ''
			]);
		});

		const focus = [ ...this.chips.children ].indexOf(document.activeElement);
		this.chips.replaceChildren(chip('all', _('All'), devices.length), ...networks.map((n) => chip(n.id, n.name, n.devices.length, n.slot)));
		this.chips.children[focus]?.focus();
		this.list.replaceChildren(rows.length ? E('table', {}, [
			E('thead', {}, [ E('tr', {}, [ _('Name'), _('Network'), _('Address'), _('Connection'), hasUsage ? _('Data this month') : null ].filter((t) => t)
				.map((t, i) => E('th', { 'scope': 'col', 'class': i == 4 ? 'nx-num' : '' }, [ t ]))) ]),
			E('tbody', {}, rows)
		]) : E('p', { 'class': 'nx-none' }, [ this.query ? _('No device matches.') : _('No devices here right now.') ]));
	},

	renderTools() {
		const tool = (title, text, actions) => E('section', { 'class': 'nx-card nx-tool' }, [ E('h2', {}, [ title ]), E('div', { 'class': 'nx-tooltext' }, text), E('div', { 'class': 'nx-actions' }, actions) ]);
		const open = (label, path) => E('a', { 'class': 'btn cbi-button', 'href': L.url('admin', path) }, [ label ]);
		const missing = (title, text, pkg) => tool(title, [ text ], [ E('a', { 'class': 'btn cbi-button', 'href': L.url('admin/system/package-manager') + '?query=' + pkg }, [ _('Find add-on') ]) ]);
		const out = [];

		const ads = this.raw.adblock;
		if (this.has('services/adblock'))
			out.push(tool(_('Ad blocker'), ads?.adblock_status == 'enabled'
				? [ E('b', {}, [ ads.blocked_domains ]), ' ', _('ad and tracker addresses blocked') ]
				: [ _('Not blocking right now.') ], [ open(_('Open ad blocker'), 'services/adblock') ]));
		else
			out.push(missing(_('Ad blocker'), _('Blocks ads for every device on your networks.'), 'luci-app-adblock'));

		if (this.has('services/wol')) {
			const targets = uci.sections('luci-wol', 'wol-target').filter((t) => t.mac);
			out.push(tool(_('Wake a computer'), [ targets.length ? _('Switch on a computer that is asleep or off.') : _('Add your servers once, then start them from here.') ], [
				...targets.map((t) => E('button', { 'class': 'btn cbi-button', 'click': ui.createHandlerFn(this, 'wake', t) }, [ t.name || t.mac ])),
				open(targets.length ? _('Edit list') : _('Add a computer'), 'services/wol')
			]));
		}
		else
			out.push(missing(_('Wake a computer'), _('Switches on servers over the network.'), 'luci-app-wol'));

		if (this.has('services/nlbw'))
			out.push(tool(_('Data use'), [ _('Counts how much data each device uses.') ], [ open(_('Open data use'), 'services/nlbw') ]));
		else
			out.push(missing(_('Data use'), _('Shows how much data each device uses.'), 'luci-app-nlbwmon'));

		if (this.has('services/ttyd'))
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
