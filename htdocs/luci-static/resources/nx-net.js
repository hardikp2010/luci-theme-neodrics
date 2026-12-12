'use strict';
'require baseclass';
'require rpc';
'require fs';
'require uci';
'require ui';
'require nx-brands as brands';

/* nx-net: what the router knows about the whole network, for Home, Network map and Devices.
 *
 * Compatibility rule: every source is optional. A call the router does not know, an add-on that is
 * not installed or a sensor it does not have gives an empty answer, and the pages leave that out.
 * Security rule: Wi-Fi keys are never read. Names and encryption come from iwinfo.
 *
 * How the map finds other routers, without logging in to them:
 *   - the box in front is the gateway of the internet connection;
 *   - everyone on a mesh (802.11s) interface is a router;
 *   - a Wi-Fi bridge (WDS) has its own interface here, phy1-ap1.sta1: who is on it is a router;
 *   - the bridge table says through which port or Wi-Fi bridge each device was last seen;
 *   - a repeater without WDS hides its devices behind its own address: the address table shows that;
 *   - on a plain access point the box in front is the main router, reached over its own network;
 *   - anything else the reader can mark as a router (uci neodrics, section type "node"). */

const callInfo = rpc.declare({ object: 'system', method: 'info' });
const callBoard = rpc.declare({ object: 'system', method: 'board' });
const callInterfaces = rpc.declare({ object: 'network.interface', method: 'dump', expect: { interface: [] } });
const callLinks = rpc.declare({ object: 'network.device', method: 'status', expect: { '': {} } });
const callRadios = rpc.declare({ object: 'iwinfo', method: 'devices', expect: { devices: [] } });
const callRadio = rpc.declare({ object: 'iwinfo', method: 'info', params: [ 'device' ] });
const callSurvey = rpc.declare({ object: 'iwinfo', method: 'survey', params: [ 'device' ], expect: { results: [] } });
const callStations = rpc.declare({ object: 'iwinfo', method: 'assoclist', params: [ 'device' ], expect: { results: [] } });
const callLeases = rpc.declare({ object: 'luci-rpc', method: 'getDHCPLeases', expect: { dhcp_leases: [] } });
const callHints = rpc.declare({ object: 'luci-rpc', method: 'getHostHints', expect: { '': {} } });
const callServices = rpc.declare({ object: 'rc', method: 'list', expect: { '': {} } });
const callUci = rpc.declare({ object: 'uci', method: 'get', params: [ 'config' ], expect: { values: {} }, reject: true });
const callAdd = rpc.declare({ object: 'uci', method: 'add', params: [ 'config', 'type', 'name', 'values' ], reject: true });
const callDelete = rpc.declare({ object: 'uci', method: 'delete', params: [ 'config', 'section' ], reject: true });
const callCommit = rpc.declare({ object: 'uci', method: 'commit', params: [ 'config' ], reject: true });

const NS = 'http://www.w3.org/2000/svg';
/* A Wi-Fi client silent this long, in ms, may be an old entry of a device that moved on. */
const STALE_MS = 30000;
const soft = (promise, fallback) => L.resolveDefault(promise, fallback);
const run = (command, args) => soft(fs.exec(command, args), {}).then((res) => (res.code === 0 && res.stdout) || '');

/* 24x24 line drawings, one per kind of device. */
const ICONS = {
	internet: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M3 12h18M12 3c3 3 3.5 6 3.5 9s-.5 6-3.5 9c-3-3-3.5-6-3.5-9S9 6 12 3',
	box: 'M4 14h16v5H4zM7.5 16.5h.01M10.5 16.5h.01M15 16.5h2M12 14V9M9 6.5a4.2 4.2 0 0 1 6 0',
	router: 'M4 13h16v6H4zM7.5 16h.01M10.5 16h.01M7 13V6M17 13V6',
	network: 'M9 4h6v5H9zM3 15h6v5H3zM15 15h6v5h-6zM12 9v3M6 15v-3h12v3',
	phone: 'M8 3h8a1.5 1.5 0 0 1 1.5 1.5v15A1.5 1.5 0 0 1 16 21H8a1.5 1.5 0 0 1-1.5-1.5v-15A1.5 1.5 0 0 1 8 3M11 18h2',
	laptop: 'M5 6h14v9H5zM3 18.5h18',
	computer: 'M4 5h16v11H4zM9 20h6M12 16v4',
	tv: 'M3 6h18v11H3zM8 20h8',
	camera: 'M4 8h10v8H4zM14 11l6-3v8l-6-3zM9 16v4',
	printer: 'M7 9V4h10v5M5 9h14v7h-2M7 16H5V9M7 13h10v7H7z',
	speaker: 'M7 3h10v18H7zM12 7h.01M12 11.5a3 3 0 1 0 0 6 3 3 0 0 0 0-6',
	server: 'M4 4h16v7H4zM4 13h16v7H4zM7.5 7.5h.01M7.5 16.5h.01M11 7.5h5M11 16.5h5',
	game: 'M7 8h10a4 4 0 0 1 4 4l-.5 4a2 2 0 0 1-3.5 1l-2-2H9l-2 2a2 2 0 0 1-3.5-1L3 12a4 4 0 0 1 4-4M8 10.5v3M6.5 12h3M16 11h.01M17.5 13h.01',
	device: 'M6 6h12v12H6zM9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3',
	wifi: 'M4 10a11.5 11.5 0 0 1 16 0M7 13.5a7 7 0 0 1 10 0M10 17a3 3 0 0 1 4 0',
	cable: 'M8 4h8v7H8zM10 4v3M14 4v3M12 11v9',
	edit: 'M5 19l1-4L16 5l3 3L9 18zM14 7l3 3'
};
const KINDS = [
	[ 'camera', /cam(era)?\b|doorbell|ipc\b/i ], [ 'tv', /\btv\b|-tv|tv-|chromecast|roku|fire-?stick|bravia|webos/i ], [ 'printer', /print|laserjet|deskjet|epson|brother|canon/i ],
	[ 'server', /server|nas\b|synology|diskstation|raspberry|proxmox|homeassistant/i ], [ 'game', /playstation|\bps[45]\b|xbox|nintendo|switch-/i ],
	[ 'speaker', /echo|homepod|sonos|alexa|speaker|google-home|nest-/i ], [ 'laptop', /macbook|laptop|notebook|thinkpad|chromebook/i ],
	[ 'phone', /iphone|ipad|android|galaxy|pixel|oneplus|redmi|oppo|vivo|huawei|realme|phone|nord/i ], [ 'computer', /desktop|imac|\bpc\b|-pc|workstation/i ]
];

function svg(tag, attrs, children) {
	const node = document.createElementNS(NS, tag);
	for (const key in attrs)
		node.setAttribute(key, attrs[key]);
	(children || []).forEach((child) => node.appendChild(child));
	return node;
}

function icon(name, cls) {
	return svg('svg', { viewBox: '0 0 24 24', 'class': 'nx-ico ' + (cls || ''), 'aria-hidden': 'true' }, [ svg('path', { d: ICONS[name] || ICONS.device }) ]);
}

function bars(level) {
	return svg('svg', { viewBox: '0 0 18 14', 'class': 'nx-bars', 'aria-hidden': 'true' }, [ 1, 2, 3, 4 ].map((n) =>
		svg('rect', { x: (n - 1) * 5, y: 14 - n * 3.5, width: 3, height: n * 3.5, rx: 1, 'class': n <= level ? 'on' : '' })));
}

function strength(dbm) {
	return dbm >= -60 ? [ 4, _('Excellent') ] : dbm >= -68 ? [ 3, _('Good') ] : dbm >= -76 ? [ 2, _('Fair') ] : [ 1, _('Weak') ];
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

function band(mhz) {
	return mhz > 5900 ? '6 GHz' : mhz > 4900 ? '5 GHz' : mhz ? '2.4 GHz' : '';
}

function toNumber(ip) {
	return String(ip).split('.').reduce((sum, part) => sum * 256 + +part, 0);
}

function inSubnet(ip, net) {
	const size = Math.pow(2, 32 - net.mask);
	return Math.floor(toNumber(ip) / size) == Math.floor(toNumber(net.address) / size);
}

function isPrivate(ip) {
	return (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/).test(ip || '');
}

/* One box has several addresses: cable, 2.4 GHz, 5 GHz. They differ in the last digits, and extra
 * Wi-Fi names also in the first pair. */
function sameBox(a, b) {
	if (!a || !b)
		return false;
	return a.slice(3, 14) == b.slice(3, 14) && Math.abs(parseInt(a.slice(15), 16) - parseInt(b.slice(15), 16)) < 8;
}

function kindOf(name) {
	return KINDS.find(([ , re ]) => re.test(name || ''))?.[0] || 'device';
}

/* What to call a device the reader has not named: its own name, else its brand. */
function label(dev) {
	if (dev.name)
		return dev.name;
	if (dev.brand == 'private')
		return _('Device with a private address');
	return dev.brand ? _('%s device').format(dev.brand) : _('Unnamed device');
}

/* One line on where a device's name comes from, for the list and the Edit window. */
function brandNote(dev) {
	return dev.brand == 'private' ? _('Phones and laptops make up an address for each Wi-Fi network. Give it a name to know it again.')
		: dev.brand ? _('Made by %s, going by its hardware address.').format(dev.brand) : '';
}

function json(text) {
	try { return text ? JSON.parse(text) : null; } catch (e) { return null; }
}

/* Counters become speeds by comparing with the reading before. rx and tx as the reader sees them:
 * rx is towards the device. */
const _last = new Map();
function rate(key, rx, tx) {
	const now = performance.now() / 1000, last = _last.get(key);
	if (rx == null || tx == null)
		return null;
	if (last && now - last.now < 1.5)
		return last.speed;
	const span = last ? now - last.now : 0;
	const good = last && rx >= last.rx && tx >= last.tx && span < 60;
	const result = good ? { rx: (rx - last.rx) * 8 / span, tx: (tx - last.tx) * 8 / span } : null;
	_last.set(key, { now, rx, tx, speed: result });
	return result;
}

let _tree = null, _board = {}, _radios = [], _services = null, _cpu = null;

function has(path) {
	let node = _tree?.children?.admin;
	for (const part of path.split('/'))
		node = node?.children?.[part];
	return !!node;
}

/* The reader's own names for devices and routers. */
function notes() {
	return uci.sections('neodrics', 'node').filter((n) => n.mac).map((n) => ({
		mac: n.mac.toUpperCase(), name: n.name || '', place: n.place || '', router: n.router == '1',
		/* Only web addresses: this becomes a link. */
		url: /^https?:\/\/[^\s"'<>]+$/i.test(n.url || '') ? n.url : ''
	}));
}

function loadNotes() {
	uci.unload('neodrics');
	return soft(uci.load('neodrics'));
}

function saveNote(note) {
	const section = 'n' + note.mac.toLowerCase().replace(/[^0-9a-f]/g, '');
	const old = uci.sections('neodrics', 'node').filter((n) => (n.mac || '').toUpperCase() == note.mac || n['.name'] == section);
	const values = { mac: note.mac };
	[ 'name', 'place', 'url' ].forEach((key) => { if (note[key]) values[key] = note[key]; });
	if (note.router)
		values.router = '1';
	return old.reduce((p, n) => p.then(() => callDelete('neodrics', n['.name'])), Promise.resolve())
		.then(() => Object.keys(values).length > 1 ? callAdd('neodrics', 'node', section, values) : null)
		.then(() => callCommit('neodrics')).then(loadNotes);
}

/* Does the internet itself reply, not only the cable? */
function ping() {
	const ask = (host) => soft(fs.exec('/bin/ping', [ '-c', '1', '-W', '2', host ]), { code: 1 });
	const read = (res) => res.code === 0 ? +(/time=([\d.]+)/.exec(res.stdout || '')?.[1] ?? 0) : null;
	return ask('1.1.1.1').then((res) => read(res) ?? ask('8.8.8.8').then(read));
}

/* Rarely changing things. Channel load is read from the radio's own counters: nothing is scanned,
 * so this never interrupts Wi-Fi. */
const _survey = {};
function fetchSlow() {
	return Promise.all([ soft(callRadios(), []), soft(callServices()), _wall ? readWall() : null ]).then(([ names, services ]) =>
		Promise.all(names.map((name) => soft(callRadio(name)))).then((infos) => {
			_services = services;
			_radios = names.map((name, i) => ({ ifname: name, info: infos[i] || {}, bridgeLink: /\.sta\d+$/.test(name) || /mesh/i.test(infos[i]?.mode || '') }));
			const first = _radios.filter((r, i) => r.info.phy && !r.bridgeLink && _radios.findIndex((o) => o.info.phy == r.info.phy && !o.bridgeLink) == i);
			return Promise.all(first.map((r) => soft(callSurvey(r.ifname), []).then((list) => {
				const now = list.find((c) => c.mhz == r.info.frequency && c.active_time > 0), last = _survey[r.info.phy];
				const fresh = now && last?.mhz == now.mhz && now.active_time > last.active ? (now.busy_time - last.busy) / (now.active_time - last.active) : null;
				_survey[r.info.phy] = now ? { mhz: now.mhz, active: now.active_time, busy: now.busy_time, load: Math.min(1, Math.max(0, fresh ?? now.busy_time / now.active_time)) } : null;
			})));
		}));
}

function fetchLinks() {
	return soft(callLinks(), {});
}

function fetchAll() {
	const radios = _radios;
	return fetchLinks().then((links) => {
		const bridges = Object.keys(links).filter((name) => links[name]['bridge-members']?.length);
		return Promise.all([
			soft(callInfo(), {}), soft(callInterfaces(), []), soft(callLeases(), []), soft(callHints(), {}),
			Promise.all(radios.map((r) => soft(callStations(r.ifname), []))),
			Promise.all(bridges.map((name) => Promise.all([ run('/usr/sbin/brctl', [ 'showmacs', name ]), run('/usr/sbin/brctl', [ 'showstp', name ]) ]))),
			run('/sbin/ip', [ '-4', 'neigh', 'show' ]),
			soft(fs.read('/proc/stat')), soft(fs.read('/sys/class/thermal/thermal_zone0/temp')),
			soft(fs.read('/proc/sys/net/netfilter/nf_conntrack_count')), soft(fs.read('/proc/sys/net/netfilter/nf_conntrack_max')),
			has('services/adblock') ? soft(fs.read('/var/run/adblock/adblock.runtime.json')) : null,
			has('services/nlbw') ? run('/usr/libexec/nlbwmon-action', [ 'download', '-g', 'mac', '-o', '-rx_bytes,-tx_bytes' ]) : null
		]).then(([ info, ifaces, leases, hints, stations, tables, neigh, stat, temp, flows, flowsMax, adblock, usage ]) => digest({
			links, info, ifaces, leases, hints, stations, radios, neigh, stat, temp: temp ? +temp / 1000 : null,
			flows: +flows || null, flowsMax: +flowsMax || null, adblock: json(adblock), usage: json(usage),
			tables: bridges.map((name, i) => ({ name, macs: tables[i][0], ports: tables[i][1] }))
		}));
	});
}

/* device address -> interface it was last seen on, from the bridge tables */
function readBridges(tables) {
	const seen = {};
	tables.forEach((t) => {
		const ports = {};
		t.ports.split('\n').forEach((line) => { const m = /^(\S+) \((\d+)\)/.exec(line); if (m) ports[m[2]] = m[1]; });
		t.macs.split('\n').forEach((line) => {
			const m = /^\s*(\d+)\s+([0-9a-f:]{17})\s+(yes|no)/i.exec(line);
			if (m && m[3] == 'no' && ports[m[1]])
				seen[m[2].toUpperCase()] = { bridge: t.name, port: ports[m[1]] };
		});
	});
	return seen;
}

const KNOWN_KEY = 'nx-known';
function knownDevices(list) {
	let known = null;
	try { known = JSON.parse(localStorage.getItem(KNOWN_KEY)); } catch (e) { /* no storage: nothing is ever new */ }
	if (!Array.isArray(known)) {
		known = list.map((d) => d.mac);
		if (known.length)
			saveKnown(known);
	}
	return known;
}

function saveKnown(macs) {
	try { localStorage.setItem(KNOWN_KEY, JSON.stringify([ ...new Set(macs) ].slice(-500))); } catch (e) { /* nothing to keep it in */ }
}

function readCpu(stat) {
	const n = /^cpu\s+(.+)$/m.exec(stat || '')?.[1].trim().split(/\s+/).map(Number);
	if (!n)
		return null;
	const idle = n[3] + (n[4] || 0), total = n.slice(0, 8).reduce((a, b) => a + b, 0), last = _cpu;
	_cpu = { idle, total };
	/* the first time: the average since the router started */
	return last && total > last.total ? 1 - (idle - last.idle) / (total - last.total) : total ? 1 - idle / total : null;
}

function digest(raw) {
	const marks = notes();
	const markFor = (mac) => marks.find((n) => n.mac == mac);
	const seen = readBridges(raw.tables), seenKnown = Object.keys(seen).length > 0;

	const wan = raw.ifaces.find((i) => (i.route || []).some((r) => r.target == '0.0.0.0' && r.mask === 0)) || raw.ifaces.find((i) => /^wan/.test(i.interface));
	const gateway = wan?.route?.find((r) => r.target == '0.0.0.0')?.nexthop;
	const wanBase = wan?.l3_device || wan?.device;
	/* The way out is one of its own bridges: this is an access point behind the main router. */
	const accessPoint = !!raw.links[wanBase]?.['bridge-members']?.length && !/^wan/.test(wan.interface);
	const gatewayMac = raw.neigh.split('\n').map((line) => /^(\S+) dev \S+ lladdr (\S+)/.exec(line)).find((m) => m && m[1] == gateway)?.[2].toUpperCase() || null;
	const wanDevice = (accessPoint && seen[gatewayMac]?.port) || wanBase;
	const networks = raw.ifaces
		.filter((i) => i.interface != 'loopback' && (i.proto == 'static' || (accessPoint && i == wan)) && (i != wan || accessPoint) && i['ipv4-address']?.length)
		.map((i, index) => ({
			id: i.interface, name: i.interface.charAt(0).toUpperCase() + i.interface.slice(1), device: i.l3_device || i.device, up: i.up,
			net: i['ipv4-address'][0], slot: index % 3 + 1, wifi: [], ports: [], devices: [], routers: []
		}));
	const members = (n) => L.toArray(raw.links[n.device]?.['bridge-members']).concat(n.device);

	/* Wi-Fi names and cable ports of each network */
	const radios = raw.radios.map((r, i) => Object.assign({ stations: raw.stations[i] || [], band: band(r.info.frequency) }, r));
	networks.forEach((n) => {
		const own = members(n);
		radios.filter((r) => !r.bridgeLink && r.info.ssid && r.info.mode == 'Master' && own.includes(r.ifname)).forEach((r) => {
			let wifi = n.wifi.find((w) => w.ssid == r.info.ssid);
			if (!wifi)
				n.wifi.push(wifi = { ssid: r.info.ssid, bands: [], encryption: r.info.encryption });
			if (!wifi.bands.includes(r.band))
				wifi.bands.push(r.band);
		});
		n.ports = own.filter((name) => /^(lan|eth|sfp|port)\d*$/.test(name) && raw.links[name]).sort().map((name) => port(name, raw.links[name]));
	});

	/* every address the router knows, as a device */
	const devices = {}, hidden = {};
	raw.leases.forEach((lease) => {
		const mac = lease.macaddr.toUpperCase();
		devices[mac] = { mac, ip: lease.ipaddr, name: lease.hostname || raw.hints[mac]?.name, expires: lease.expires };
	});
	raw.neigh.split('\n').forEach((line) => {
		const m = /^(\S+) dev (\S+) lladdr (\S+).*?(\S+)\s*$/.exec(line);
		if (!m)
			return;
		const [ , ip, dev ] = m, mac = m[3].toUpperCase();
		if (ip == gateway || (dev == wanBase && !accessPoint) || (accessPoint && seen[mac]?.port == wanDevice))
			return;
		const lease = Object.values(devices).find((d) => d.ip == ip);
		if (lease && lease.mac != mac)
			hidden[lease.mac] = mac;
		else if (!lease && !devices[mac] && (seen[mac] || markFor(mac)))
			devices[mac] = { mac, ip, name: raw.hints[mac]?.name };
		else if (devices[mac] && !devices[mac].ip)
			devices[mac].ip = ip;
	});

	const wifi = {}, routers = [];
	radios.forEach((r) => r.stations.forEach((st) => {
		const mac = st.mac.toUpperCase(), link = { signal: st.signal, band: r.band, ssid: r.info.ssid, ifname: r.ifname, rate: Math.max(st.rx?.rate || 0, st.tx?.rate || 0),
			speed: rate('st' + r.ifname + mac, st.tx?.bytes, st.rx?.bytes) };
		if (!r.bridgeLink) {
			/* A device that moved, say a repeater carried to another floor, stays in this radio's list for minutes.
			 * When it has been silent here and the bridge already hears it elsewhere, the bridge is right. */
			const at = seen[mac]?.port;
			if (at && at != r.ifname && st.inactive > STALE_MS)
				return;
			wifi[mac] = link;
			devices[mac] = devices[mac] || { mac, ip: L.toArray(raw.hints[mac]?.ipaddrs)[0], name: raw.hints[mac]?.name };
			return;
		}
		let box = routers.find((b) => sameBox(b.mac, mac));
		if (!box)
			routers.push(box = { mac, links: [], auto: true });
		link.alone = r.stations.length == 1;
		box.links.push(link);
	}));
	/* several devices' addresses answering from one Wi-Fi client: that client is a repeater */
	Object.values(hidden).filter((mac) => wifi[mac] && !routers.some((b) => sameBox(b.mac, mac))).forEach((mac) => {
		if (!routers.some((b) => b.mac == mac))
			routers.push({ mac, links: [], auto: true });
	});
	marks.filter((n) => n.router && n.mac != gatewayMac && !routers.some((b) => sameBox(b.mac, n.mac))).forEach((n) => routers.push({ mac: n.mac, links: [] }));

	/* a router's own addresses are not devices of their own */
	routers.forEach((box) => {
		const own = Object.values(devices).filter((d) => d.mac == box.mac || sameBox(d.mac, box.mac));
		const main = own.find((d) => d.ip) || own[0] || {};
		own.forEach((d) => {
			if (wifi[d.mac] && !box.links.some((l) => l.band == wifi[d.mac].band))
				box.links.push(wifi[d.mac]);
			delete devices[d.mac];
		});
		box.port = [ main.mac, box.mac ].map((mac) => seen[mac]).find((s) => s)?.port;
		box.links.sort((a, b) => (b.ifname == box.port) - (a.ifname == box.port) || b.rate - a.rate);
		const mark = marks.find((n) => n.mac == main.mac || sameBox(n.mac, box.mac));
		Object.assign(box, {
			key: mark?.mac || main.mac || box.mac, ip: main.ip, name: mark?.name || main.name || _('Linked router'), named: !!mark?.name, place: mark?.place || '', url: mark?.url || '',
			router: true, online: !!(box.links.length || box.port) || (!seenKnown && !!main.ip), devices: []
		});
		box.network = networks.find((n) => box.ip && inSubnet(box.ip, n.net)) || networks.find((n) => members(n).includes(box.port || box.links[0]?.ifname));
		box.network?.routers.push(box);
	});
	const viaRouter = (mac, self) => {
		const at = seen[mac]?.port, real = hidden[mac];
		return routers.find((b) => b != self && ((at && b.links.some((l) => l.ifname == at && l.alone))
			|| (real && (b.mac == real || sameBox(b.mac, real))) || (at && !b.links.length && b.port == at && /^(lan|eth|sfp|port)\d*$/.test(at))));
	};
	routers.forEach((box) => { if (!box.links.length) box.via = viaRouter(box.key, box); });

	const used = {};
	if (Array.isArray(raw.usage?.columns) && Array.isArray(raw.usage.data)) {
		const col = (name) => raw.usage.columns.indexOf(name);
		raw.usage.data.forEach((row) => {
			const mac = String(row[col('mac')]).toUpperCase();
			used[mac] = (used[mac] || 0) + row[col('rx_bytes')] + row[col('tx_bytes')];
		});
	}

	const list = Object.values(devices).map((dev) => {
		const mark = markFor(dev.mac);
		dev.key = dev.mac;
		dev.wifi = wifi[dev.mac];
		dev.via = dev.wifi ? null : viaRouter(dev.mac);
		dev.port = !dev.via && !dev.wifi && /^(lan|eth|sfp|port)\d*$/.test(seen[dev.mac]?.port || '') ? seen[dev.mac].port : null;
		dev.online = !!(dev.wifi || seen[dev.mac] || hidden[dev.mac]) || (!seenKnown && !!dev.ip);
		dev.used = used[dev.mac];
		dev.place = mark?.place || '';
		dev.url = mark?.url || '';
		dev.brand = brands.of(dev.mac);
		dev.kind = kindOf(mark?.name || dev.name);
		if (dev.kind == 'device' && !mark?.name)
			dev.kind = brands.kindOf(dev.brand) || 'device';
		dev.name = mark?.name || dev.name || '';
		dev.network = networks.find((n) => dev.ip && inSubnet(dev.ip, n.net)) || networks.find((n) => members(n).includes(seen[dev.mac]?.port || dev.wifi?.ifname));
		return dev;
	}).filter((dev) => dev.network);
	list.sort((a, b) => b.online - a.online || networks.indexOf(a.network) - networks.indexOf(b.network) || toNumber(a.ip || 0) - toNumber(b.ip || 0));
	list.forEach((dev) => { dev.network.devices.push(dev); dev.via?.devices.push(dev); });

	/* Who is new since this browser last said "I know these"? Kept in the browser only. */
	const known = knownDevices(list);
	list.forEach((dev) => { dev.isNew = !known.includes(dev.mac); });

	const radiosOut = radios.filter((r, i) => !r.bridgeLink && r.info.phy && radios.findIndex((o) => o.info.phy == r.info.phy && !o.bridgeLink) == i).map((r) => ({
		band: r.band, channel: r.info.channel, width: /(\d+)$/.exec(r.info.htmode || '')?.[1], noise: r.info.noise, load: _survey[r.info.phy]?.load ?? null,
		users: radios.filter((o) => o.info.phy == r.info.phy && !o.bridgeLink).reduce((n, o) => n + o.stations.length, 0)
	})).sort((a, b) => a.band.localeCompare(b.band));

	const upMark = marks.find((n) => n.mac == gatewayMac);
	const upstream = gateway && (isPrivate(gateway) || upMark) ? {
		key: gatewayMac, ip: gateway, name: upMark?.name || (accessPoint ? _('Main router') : _('Internet box')), named: !!upMark?.name, place: upMark?.place || '', url: upMark?.url || '', upstream: true
	} : null;

	return {
		addresses: raw.ifaces.flatMap((i) => [ ...(i['ipv4-address'] || []), ...(i['ipv6-address'] || []) ].map((x) => x.address)),
		wan, wanDevice, networks, devices: list, routers, upstream, radios: radiosOut, hasUsage: !!raw.usage?.columns, links: raw.links,
		accessPoint,
		wanPort: [ accessPoint ? wanDevice : wan?.device ].filter((name) => /^(wan|lan|eth|sfp|port)\d*$/.test(name || '') && raw.links[name]).map((name) => port(name, raw.links[name]))[0] || null,
		ipv6: raw.ifaces.flatMap((i) => /^wan/.test(i.interface) ? i['ipv6-address'] || [] : [])[0]?.address,
		info: raw.info, cpu: readCpu(raw.stat), temp: raw.temp, flows: raw.flows, flowsMax: raw.flowsMax, adblock: raw.adblock
	};
}

/* The firewall settings as last read, and whether some of them wait for "Save & Apply". Read again with
 * the slow data, so a page left open does not go on showing an old answer. */
let _wall = null;

function readWall() {
	return Promise.all([ soft(callUci('firewall')), soft(uci.changes(), {}) ]).then(([ values, changes ]) => {
		if (values)
			_wall = { list: Object.values(values).sort((a, b) => a['.index'] - b['.index']), pending: !!changes?.firewall?.length };
	});
}

/* Does a firewall port list ("22", "80 443", "1-1000", "!25", empty for all) include one of these? */
function portsInclude(list, wanted) {
	const parts = L.toArray(list).join(' ').split(/[\s,]+/).filter((p) => p);
	const hit = (p, w) => { const [ from, to ] = p.split(/[-:]/).map(Number); return w >= from && w <= (to || from); };
	const yes = parts.filter((p) => p[0] != '!'), no = parts.filter((p) => p[0] == '!').map((p) => p.slice(1));
	return wanted.some((w) => (!yes.length || yes.some((p) => hit(p, w))) && !no.some((p) => hit(p, w)));
}

/* What the firewall lets through, for the security check and the map. Reads the settings only. Null
 * when they are not loaded (start([ 'firewall' ])) or the reader may not see them.
 * It follows fw4: zones, forwardings, port forwards, rules that allow, and the policy for what no zone
 * covers. A rule that forbids a part of what a forwarding allows is not looked at, so "can reach" is
 * the widest the network can go. Not seen at all: ports opened by UPnP, and rules kept in files. */
function firewall(data) {
	const sections = (type) => (_wall?.list || []).filter((s) => s['.type'] == type);
	const on = (v) => v == null || !(/^(0|off|false|no)$/).test(v);
	const zones = sections('zone').filter((z) => on(z.enabled));
	if (!zones.length)
		return null;
	const defaults = sections('defaults')[0] || {};
	const policy = (z, key) => String(z[key] || defaults[key] || 'DROP').toUpperCase();
	/* On an access point the way to the internet is the home network itself, not the outside. */
	const uplink = data.accessPoint ? null : data.wan?.interface;
	const outside = zones.filter((z) => L.toArray(z.network).some((n) => (/^wan/).test(n) || n == uplink)).map((z) => z.name);
	const carries = (proto, re) => { const p = L.toArray(proto).join(' ').toLowerCase(); return !p || (/\b(all|any|tcpudp)\b|\*/).test(p) || re.test(p); };
	const tcp = (/\b(tcp|6)\b/), any = (/\b(tcp|udp|6|17)\b/), LOGIN = [ 22, 80, 443 ];
	const fromOutside = (s) => outside.includes(s.src) || s.src == '*';
	const inside = (dest) => !!dest && !outside.includes(dest);
	const accepts = sections('rule').filter((r) => on(r.enabled) && String(r.target).toUpperCase() == 'ACCEPT' && carries(r.proto, any));
	const forwardings = sections('forwarding').filter((f) => on(f.enabled));
	/* A zone's own "forward" is only for traffic that leaves by the same zone; the rest falls to this one. */
	if (policy({}, 'forward') == 'ACCEPT')
		forwardings.push({ src: '*', dest: '*' });

	const rules = accepts.filter(fromOutside);
	const redirects = sections('redirect').filter((r) => on(r.enabled) && String(r.target || 'DNAT').toUpperCase() != 'SNAT');
	const forwards = redirects.filter(fromOutside);
	/* A forward without a device behind it, or to one of the router's own addresses, ends at the router. */
	const toRouter = (r) => !r.dest_ip || data.addresses.includes(r.dest_ip);
	const policyOpen = zones.some((z) => outside.includes(z.name) && policy(z, 'input') == 'ACCEPT');
	const atRouter = [ ...rules.filter((r) => !r.dest && carries(r.proto, tcp)).map((r) => ({ r, ports: r.dest_port })),
		...forwards.filter((r) => toRouter(r) && carries(r.proto, tcp)).map((r) => ({ r, ports: r.dest_port || r.src_dport })) ];
	const login = atRouter.filter((x) => portsInclude(x.ports, LOGIN));
	/* Ports 68 and 546 are how the router itself gets its address from the provider. */
	const open = rules.filter((r) => inside(r.dest) || (!r.dest && !(/^(68|546)$/).test(L.toArray(r.dest_port).join(' '))));
	const proto = (s) => (L.toArray(s.proto).join(' ').toUpperCase() || 'TCP UDP').trim().replace(/\s+/g, '+');
	const only = (r) => r.src_ip ? ' ' + _('(only from %s)').format(L.toArray(r.src_ip).join(', ')) : '';
	const list = [
		...forwards.map((r) => ({ name: r.name || '', text: '%s %s → %s'.format(proto(r), r.src_dport || _('all ports'),
			(toRouter(r) ? _('this router') : r.dest_ip) + (r.dest_port && r.dest_port != r.src_dport ? ':' + r.dest_port : '')) + only(r) })),
		...open.map((r) => ({ name: r.name || '', text: '%s %s → %s'.format(proto(r), L.toArray(r.dest_port).join(' ') || _('all ports'),
			r.dest ? (r.dest_ip ? L.toArray(r.dest_ip).join(', ') : r.dest == '*' ? _('all networks') : _('network %s').format(r.dest)) : _('this router')) + only(r) }))
	];
	const wide = [ ...new Set(forwardings.filter((f) => fromOutside(f) && inside(f.dest)).flatMap((f) => f.dest == '*' ? zones.map((z) => z.name).filter(inside) : [ f.dest ])) ];

	const zoneOf = (id) => zones.find((z) => L.toArray(z.network).includes(id));
	const reach = {};
	if (outside.length)
		data.networks.forEach((n) => {
			const z = zoneOf(n.id);
			if (!z)
				return;
			const from = (s) => s.src == z.name || s.src == '*';
			const to = forwardings.filter(from).map((f) => f.dest), all = to.includes('*');
			const internet = all || to.some((d) => outside.includes(d));
			/* zones without a network on this map, such as a VPN */
			const hidden = zones.filter((o) => o != z && inside(o.name) && (all || to.includes(o.name)) && !data.networks.some((x) => zoneOf(x.id) == o));
			reach[n.id] = {
				internet,
				networks: data.networks.filter((o) => { const oz = zoneOf(o.id); return o != n && oz && (all || to.includes(oz.name) || (oz == z && policy(z, 'forward') == 'ACCEPT')); }).map((o) => o.name)
					.concat(hidden.map((o) => o.name)),
				router: policy(z, 'input') == 'ACCEPT' || accepts.some((r) => from(r) && !r.dest && carries(r.proto, tcp) && portsInclude(r.dest_port, LOGIN)),
				/* single doors into what it cannot reach otherwise */
				extra: all ? 0 : accepts.filter((r) => from(r) && r.dest && r.dest != z.name && !to.includes(r.dest) && !(internet && outside.includes(r.dest))).length
					+ redirects.filter((r) => from(r) && !toRouter(r)).length
			};
		});

	return {
		outside, forwards, open, list, reach, wide,
		admin: policyOpen || login.length > 0,
		/* the login is open, but only for addresses named in the rule */
		adminLimited: !policyOpen && login.length > 0 && login.every((x) => x.r.src_ip),
		/* a port of the router itself is open that is not one of the usual login ports */
		routerPort: atRouter.length > login.length,
		/* an internet connection that no zone covers gets the policy for everything else */
		unzoned: !!uplink && !zoneOf(uplink),
		includes: sections('include').some((s) => on(s.enabled) && (s.type == 'nftables' || s.fw4_compatible == '1')),
		pending: _wall.pending,
		count: list.length + wide.length + (policyOpen ? 1 : 0)
	};
}

function port(name, link) {
	const mbps = parseInt(link.speed);
	return { name, up: !!link.carrier, text: !link.carrier ? _('No cable') : mbps >= 1000 ? '%s Gbps'.format(mbps / 1000) : mbps > 0 ? '%d Mbps'.format(mbps) : _('Connected') };
}

/* live speed of the internet link and of each network; counters of a network count from the router's
 * side, so what the router sends is what its devices download */
function speeds(data, links) {
	const out = {};
	const read = (name) => links[name]?.statistics || {};
	const s = read(data.wanDevice);
	out.wan = rate('wan', s.rx_bytes, s.tx_bytes);
	data.networks.forEach((n) => { const t = read(n.device); out[n.id] = rate('net' + n.id, t.tx_bytes, t.rx_bytes); });
	return out;
}

/* Name, floor, "this is a router". Opens for a device, another router or the box in front. */
function edit(node, done) {
	const old = notes().find((n) => n.mac == node.key) || {};
	const field = (id, label, value, hint) => E('div', { 'class': 'nx-field' }, [
		E('label', { 'for': id }, [ label ]), E('input', { 'type': 'text', 'class': 'cbi-input-text', 'id': id, 'value': value || '', 'maxlength': '64' }), hint ? E('small', {}, [ hint ]) : '' ]);
	const form = E('form', { 'class': 'nx-form' }, [
		field('nx-e-name', _('Name'), old.name || (node.named === false ? '' : node.name)),
		field('nx-e-place', _('Place'), old.place, _('For example: ground floor, office')),
		field('nx-e-url', _('Its own settings page'), old.url, _('A web address, such as http://192.168.1.1. Leave empty if you do not need a link.')),
		node.upstream || node.auto ? '' : E('label', { 'class': 'nx-check' }, [ E('input', { 'type': 'checkbox', 'id': 'nx-e-router', 'checked': old.router ? '' : null }), ' ', _('This is a router, repeater or access point') ])
	]);
	const save = () => {
		const get = (id) => form.querySelector('#' + id)?.value.trim() || '';
		const url = get('nx-e-url');
		if (url && !/^https?:\/\/[^\s"'<>]+$/i.test(url)) {
			form.querySelector('#nx-e-url').setAttribute('aria-invalid', 'true');
			form.querySelector('#nx-e-url').focus();
			return Promise.resolve();
		}
		return saveNote({ mac: node.key, name: get('nx-e-name'), place: get('nx-e-place'), url, router: !!form.querySelector('#nx-e-router')?.checked })
			.then(() => { ui.hideModal(); return done?.(); })
			.catch((e) => { ui.hideModal(); ui.addNotification(null, E('p', {}, [ _('Could not save: %s').format(e.message) ]), 'error'); });
	};
	form.addEventListener('submit', (ev) => { ev.preventDefault(); save(); });
	/* The title in an array: LuCI reads a bare string as HTML, and a device chooses its own name. */
	ui.showModal([ _('Edit %s').format(node.router ? node.name || node.key : label(node)) ], [ E('p', { 'class': 'nx-note nx-mono nx-modal-sub' }, [ [ node.ip, node.key ].filter((v) => v).join('  ·  ') ]),
		form, brandNote(node) ? E('p', { 'class': 'nx-note' }, [ brandNote(node) ]) : '',
		E('div', { 'class': 'right' }, [ E('button', { 'class': 'btn cbi-button', 'click': ui.hideModal }, [ _('Cancel') ]), ' ',
			E('button', { 'class': 'btn cbi-button cbi-button-positive important', 'click': ui.createHandlerFn(this, save) }, [ _('Save') ]) ]) ]);
	form.querySelector('input').focus();
}

return baseclass.extend({
	svg, icon, bars, strength, speed, duration, label, brandNote, has, ping, fetchAll, fetchSlow, fetchLinks, speeds, edit, rate, firewall, isPrivate,
	/* 100.64.0.0/10: the provider shares one internet address between customers */
	isShared: (ip) => (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./).test(ip || ''),
	board: () => _board,
	services: () => _services,
	radios: () => _radios,
	learn(list) { saveKnown(knownDevices(list).concat(list.map((d) => d.mac))); },
	/* Call once per page. `configs`: further settings the page wants to read. */
	start(configs) {
		const names = [ 'neodrics' ].concat((configs || []).filter((name) => name != 'firewall'));
		_wall = null;
		uci.unload(names);
		return Promise.all([ soft(callBoard(), {}), ui.menu.load(), fetchSlow(), (configs || []).includes('firewall') ? readWall() : null, ...names.map((name) => soft(uci.load(name))) ]).then(([ board, tree ]) => {
			_board = board;
			_tree = tree;
		});
	},
	/* The menu entries carry no title (menu-neodrics.js gives it), so these pages name themselves. */
	title(text) {
		document.title = [ _board.hostname || 'OpenWrt', text ].join(' | ');
		const heading = document.querySelector('.fs-title-main');
		if (heading)
			heading.textContent = text;
	}
});
