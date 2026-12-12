'use strict';
'require baseclass';
'require nx-net as net';

/* nx-map: internet -> box in front -> this router -> its networks -> other routers, with live speeds.
 * `full` also lists every device under the router it is connected to. */

const FLOW_FROM = 20000;	/* bits per second; below this a link counts as quiet */
const DOT_SPEED = 55, DOT_EVERY = 90, DOTS_MAX = 4;	/* pixels per second, pixels between dots, dots on one line */

/* The moving dots of one line. Only `transform` is animated, along points taken from the drawn line: the
 * browser hands that to the graphics chip. Moving the dash of an SVG line, the usual way, redraws the
 * map 60 times a second and kept a slow phone more than half busy. */
function dots(path, cls) {
	const length = path.getTotalLength(), n = Math.min(DOTS_MAX, Math.max(1, Math.round(length / DOT_EVERY))), steps = Math.max(2, Math.min(24, Math.round(length / 12)));
	const way = Array.from({ length: steps + 1 }, (_x, i) => { const p = path.getPointAtLength(length * i / steps); return { transform: 'translate(%fpx, %fpx)'.format(p.x, p.y) }; });
	const duration = Math.max(600, length / DOT_SPEED * 1000);
	const runs = [];
	const node = E('div', { 'class': 'nx-dots' + cls }, Array.from({ length: n }, (_x, i) => {
		const dot = E('i'), run = dot.animate(way, { duration, iterations: Infinity });
		/* counted from the opening of the page, so a redraw does not make the dots jump */
		run.startTime = -duration * i / n;
		runs.push(run);
		return dot;
	}));
	/* An endless animation goes on after its element has left the page, at full cost: it has to be ended. */
	return { node, stop() { runs.forEach((run) => run.cancel()); node.remove(); } };
}

function create({ full, onPick, onChange }) {
	const root = E('div', { 'class': 'nx-topo' + (full ? ' nx-topofull' : '') });
	const lines = net.svg('svg', { 'class': 'nx-wires', 'aria-hidden': 'true' }), moving = E('div', { 'class': 'nx-moving', 'aria-hidden': 'true' });
	const still = matchMedia('(prefers-reduced-motion: reduce)');
	let data = null, live = {}, wires = [], selected = 'all';

	const rateText = (key) => E('span', { 'class': 'nx-flow', 'data-flow': key }, [ '' ]);
	const count = (n) => n == 1 ? _('1 device') : _('%d devices').format(n);
	const online = (list) => list.filter((d) => d.online).length;

	const editButton = (node) => node.key ? E('button', { 'type': 'button', 'class': 'nx-edit', 'data-key': 'edit' + node.key, 'aria-label': _('Edit %s').format(node.name), 'title': _('Edit name and place'),
		'click': () => net.edit(node, onChange) }, [ net.icon('edit') ]) : '';
	const pick = (id, label, text) => E('button', { 'type': 'button', 'class': 'nx-pick', 'data-key': id, 'aria-pressed': String(selected == id), 'aria-label': '%s: %s'.format(label, text), 'click': () => onPick?.(id) }, [ text ]);
	const own = (node) => node.url ? E('a', { 'href': node.url, 'target': '_blank', 'rel': 'noreferrer noopener' }, [ _('Open settings') ]) : '';
	const how = (d) => !d.online ? _('Not connected') : d.wifi ? '%s, %s, %d dBm'.format(net.strength(d.wifi.signal)[1], d.wifi.band, d.wifi.signal) : d.port ? _('Cable, %s').format(d.port.toUpperCase()) : null;
	const people = (list) => !full || !list.length ? '' : E('ul', { 'class': 'nx-people' }, list.map((d) => {
		const name = d.name || (d.brand && d.brand != 'private' ? net.label(d) : d.ip) || net.label(d), words = [ d.ip, how(d) ].filter((v) => v).join(', ');
		return E('li', { 'class': d.online ? '' : 'off' }, [
			E('button', { 'type': 'button', 'data-key': 'dev' + d.key, 'title': words, 'aria-label': [ name, words ].filter((v) => v).join(', '), 'click': () => net.edit(d, onChange) }, [
				net.icon(d.kind), E('span', {}, [ name ]),
				!d.online ? '' : d.wifi ? net.bars(net.strength(d.wifi.signal)[0]) : d.port ? E('small', {}, [ d.port.toUpperCase() ]) : '' ]) ]);
	}));

	const signal = (link) => {
		const [ level, word ] = net.strength(link.signal);
		return E('p', { 'class': 'nx-linkline nx-signal' }, [ net.bars(level), E('span', { 'title': '%d dBm'.format(link.signal) }, [ [ word, link.band, link.rate ? '%d Mbps'.format(link.rate / 1000) : null ].filter((v) => v).join(', ') ]) ]);
	};

	/* How a router is linked. One line for each band: a router linked on two shows the spare link too. */
	function linkLines(box) {
		const line = (text) => [ E('p', { 'class': 'nx-linkline' }, [ text ]) ];
		if (box.via)
			return line(_('Through %s').format(box.via.name));
		if (box.links.length)
			return box.links.filter((l, i) => box.links.findIndex((o) => o.band == l.band) == i).slice(0, 3).map(signal);
		return line(box.online ? ((/^(lan|eth|sfp|port)/).test(box.port || '') ? _('Cable, %s').format(box.port.toUpperCase()) : _('Connected')) : _('Not connected'));
	}

	/* What the firewall lets this network reach, in one line. */
	function reachLine(rule) {
		if (!rule)
			return '';
		const list = [ rule.internet ? _('Internet') : null, ...rule.networks, rule.router ? _('router settings') : null ].filter((v) => v);
		return E('p', { 'class': 'nx-reach' }, [ (list.length ? _('Can reach: %s').format(list.join(', ')) : _('Can reach: nothing outside itself'))
			+ (rule.extra ? ' ' + (rule.extra == 1 ? _('(and 1 firewall rule)') : _('(and %d firewall rules)').format(rule.extra)) : '') ]);
	}

	function render() {
		const focus = root.contains(document.activeElement) ? document.activeElement.dataset.key : null;
		const { wan, upstream, networks, wanPort } = data, board = net.board(), reach = full ? net.firewall(data)?.reach : null;
		const card = (cls, attrs, children) => E('div', Object.assign({ 'class': 'nx-node ' + cls }, attrs), children);
		const head = (icon, title, sub, extra) => E('div', { 'class': 'nx-nodehead' }, [ E('span', { 'class': 'nx-tile' }, [ net.icon(icon) ]), E('div', {}, [ E('b', {}, [ title ]), sub ? E('small', {}, [ sub ]) : '' ]), extra || '' ]);
		const address = wan?.['ipv4-address']?.[0]?.address;

		const internet = card('nx-internet' + (wan?.up ? (live.ok === false ? ' warn' : ' good') : ' bad'), {}, [
			head('internet', _('Internet'), !wan?.up ? _('No connection') : live.ok === false ? _('Does not answer') : live.ok ? _('Working') : '') ]);
		const front = upstream ? card('', {}, [ head('box', upstream.name, upstream.place || _('In front of this router'), editButton(upstream)),
			E('p', { 'class': 'nx-mono' }, [ upstream.ip ]), own(upstream) ]) : null;
		const self = card('nx-self', {}, [ head('router', board.hostname || 'OpenWrt', _('This router')),
			E('p', {}, [ board.model || '' ]), address ? E('p', { 'class': 'nx-mono' }, [ address ]) : '',
			wanPort ? E('p', { 'class': 'nx-linkline' }, [ '%s %s'.format(wanPort.name.toUpperCase(), wanPort.text) ]) : '', E('p', { 'class': 'nx-rateline' }, [ rateText('wan') ]) ]);

		clear();
		wires = [];
		const start = front || internet;
		if (front)
			wires.push({ from: internet, to: front, key: 'wan', up: wan?.up, down: true });
		wires.push({ from: start, to: self, key: 'wan', up: wan?.up });

		const rows = networks.map((n) => {
			const direct = n.devices.filter((d) => !d.via);
			const node = card('nx-netnode n' + n.slot, {}, [
				E('div', { 'class': 'nx-nodehead' }, [ E('div', {}, [ E('b', {}, [ n.name ]), E('small', { 'class': 'nx-mono' }, [ '%s/%d'.format(n.net.address, n.net.mask) ]) ]), pick(n.id, n.name, count(online(n.devices))) ]),
				E('ul', { 'class': 'nx-ways' }, [
					...n.wifi.map((w) => E('li', {}, [ net.icon('wifi'), E('span', {}, [ w.ssid ]), E('small', {}, [ w.bands.sort().join(', ').replace(/ GHz, /g, ' and ') ]) ])),
					...n.ports.map((p) => E('li', { 'class': p.up ? '' : 'off' }, [ net.icon('cable'), E('span', {}, [ p.name.toUpperCase() ]), E('small', {}, [ p.text ]) ]))
				]),
				E('p', { 'class': 'nx-rateline' }, [ rateText(n.id) ]), reachLine(reach?.[n.id]), people(direct)
			]);
			wires.push({ from: self, to: node, key: n.id, up: n.up, slot: n.slot });
			const boxes = n.routers.map((b) => {
				const box = card('nx-box n' + n.slot + (b.online ? '' : ' off'), {}, [
					head('router', b.name, [ b.place, b.ip ].filter((v) => v).join(', ') || _('Router'), editButton(b)),
					...linkLines(b),
					E('p', { 'class': 'nx-linkline' }, [ pick('r:' + b.key, b.name, count(online(b.devices))), rateText('r:' + b.key), own(b) ]), people(b.devices)
				]);
				wires.push({ from: node, to: box, key: 'r:' + b.key, up: b.online, slot: n.slot, air: b.links.length > 0 });
				return box;
			});
			return E('div', { 'class': 'nx-branch' }, [ node, boxes.length ? E('div', { 'class': 'nx-boxes' }, boxes) : '' ]);
		});

		root.classList.toggle('nx-hasboxes', data.routers.length > 0);
		root.replaceChildren(lines, moving, E('div', { 'class': 'nx-col' }, [ internet, front || '' ]), E('div', { 'class': 'nx-col' }, [ self ]), E('div', { 'class': 'nx-branches' }, rows));
		if (focus)
			root.querySelector('[data-key="%s"]'.format(CSS.escape(focus)))?.focus();
		flow();
		draw();
	}

	function flow() {
		root.querySelectorAll('[data-flow]').forEach((el) => {
			const s = live[el.dataset.flow];
			el.textContent = s ? '↓ %s  ↑ %s'.format(net.speed(s.rx).join(' '), net.speed(s.tx).join(' ')) : '';
			if (s) el.setAttribute('aria-label', _('Download %s, upload %s').format(net.speed(s.rx).join(' '), net.speed(s.tx).join(' ')));
		});
		/* a late answer after the page was left must not start the dots again: nothing would end them */
		if (!root.isConnected)
			return clear();
		/* dots only where data moves: hidden ones would cost as much as shown ones */
		wires.forEach((w) => {
			const on = !still.matches && !!w.line && !!w.up && (live[w.key]?.rx || 0) + (live[w.key]?.tx || 0) > FLOW_FROM;
			if (on == !!w.dots)
				return;
			if (on)
				moving.appendChild((w.dots = dots(w.line, w.cls)).node);
			else {
				w.dots.stop();
				w.dots = null;
			}
		});
	}

	function clear() {
		wires.forEach((w) => { w.dots?.stop(); w.dots = null; });
	}

	/* Curves between the boxes, from where the browser really put them. */
	function draw() {
		const box = root.getBoundingClientRect();
		if (!box.width)
			return;
		clear();
		lines.setAttribute('viewBox', '0 0 %d %d'.format(box.width, box.height));
		lines.replaceChildren(...wires.flatMap((w) => {
			const a = w.from.getBoundingClientRect(), b = w.to.getBoundingClientRect();
			let d;
			if (b.left >= a.right - 1) {
				const x1 = a.right - box.left, y1 = a.top + a.height / 2 - box.top, x2 = b.left - box.left, y2 = b.top + Math.min(b.height / 2, 34) - box.top, mid = (x1 + x2) / 2;
				d = 'M%f %fC%f %f %f %f %f %f'.format(x1, y1, mid, y1, mid, y2, x2, y2);
			}
			else {
				/* stacked (phone): down along the left side */
				const x = Math.min(a.left, b.left) - box.left + 18;
				const inside = b.left - a.left > 8;
				d = inside ? 'M%f %fV%fH%f'.format(a.left - box.left + 10, a.bottom - box.top, b.top + 34 - box.top, b.left - box.left) : 'M%f %fV%f'.format(x, a.bottom - box.top, b.top - box.top);
			}
			const cls = (w.slot ? ' n' + w.slot : '') + (w.up ? '' : ' down') + (w.air ? ' air' : '');
			w.line = net.svg('path', { d, 'class': 'nx-wire' + cls });
			w.cls = cls;
			return [ w.line ];
		}));
		flow();
	}
	/* also runs when the page is left: no size, so the dots are ended */
	new ResizeObserver(() => { if (!data) return; if (root.isConnected) draw(); else clear(); }).observe(root);

	return {
		node: root,
		update(next) {
			data = next;
			data.routers.forEach((b) => { live['r:' + b.key] = b.links.find((l) => l.speed)?.speed; });
			render();
		},
		live(speeds) { Object.assign(live, speeds); if (data) flow(); },
		reach(ok) { if (live.ok !== ok) { live.ok = ok; if (data) render(); } },
		select(id) { selected = id; root.querySelectorAll('.nx-pick').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.key == id))); }
	};
}

return baseclass.extend({ create });
