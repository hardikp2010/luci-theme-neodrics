'use strict';
'require baseclass';
'require nx-net as net';

/* nx-devices: the device list. `short` is the version on Home: two columns, the first twelve. */

const SHORT = 12;

function create({ short, onFilter, onChange }) {
	const chips = E('div', { 'class': 'nx-chips' }), list = E('div', {});
	let data = null, filter = 'all', query = '', sort = null;

	const search = E('input', { 'type': 'search', 'class': 'cbi-input-text', 'placeholder': _('Find a name or address'), 'aria-label': _('Find a name or address'),
		'input': (ev) => { query = ev.target.value.trim().toLowerCase(); render(); } });
	const root = E('section', { 'class': 'nx-card nx-devices nx-full' }, [
		E('div', { 'class': 'nx-head' }, [ E('h2', { 'class': short ? '' : 'fs-sr' }, [ _('Devices') ]), chips, search ]), list,
		E('p', { 'class': 'nx-note' }, [ _('Devices that are off stay here, in grey, until their address expires.') ]),
		short ? '' : E('button', { 'type': 'button', 'class': 'btn cbi-button nx-more', 'click': save }, [ _('Save this list as a file') ])
	]);

	/* For a spreadsheet. A device chooses its own name, so a name must not be able to start a formula. */
	function save() {
		const cell = (v) => '"' + String(v ?? '').replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""') + '"';
		const rows = [ [ _('Name'), _('Place'), _('Network'), _('Address'), 'MAC', _('Brand'), _('Connection') ], ...data.devices.map((d) => [ d.name, d.place, d.network.name, d.ip, d.mac,
			d.brand == 'private' ? _('Private address') : d.brand,
			!d.online ? _('Not connected') : d.wifi ? 'Wi-Fi %s %d dBm'.format(d.wifi.band, d.wifi.signal) : d.via ? d.via.name : d.port || '' ]) ];
		const url = URL.createObjectURL(new Blob([ '\ufeff' + rows.map((r) => r.map(cell).join(',')).join('\r\n') ], { type: 'text/csv' }));
		E('a', { 'href': url, 'download': 'devices.csv' }).click();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	}

	const how = (d) => {
		if (!d.online) return [ _('Not connected') ];
		if (d.wifi) { const [ level, word ] = net.strength(d.wifi.signal); return [ net.bars(level), E('span', { 'title': '%d dBm'.format(d.wifi.signal) }, [ '%s, %s'.format(word, d.wifi.band) ]) ]; }
		if (d.via) return [ _('Through %s').format(d.via.name) ];
		return [ d.port ? _('Cable, %s').format(d.port.toUpperCase()) : _('Connected') ];
	};
	const flow = (d) => d.wifi?.speed ? '↓ %s  ↑ %s'.format(net.speed(d.wifi.speed.rx).join(' '), net.speed(d.wifi.speed.tx).join(' ')) : '';
	const edit = (d) => E('button', { 'type': 'button', 'class': 'nx-edit', 'data-key': 'edit' + d.key, 'aria-label': _('Edit %s').format(net.label(d)), 'title': _('Edit name and place'), 'click': () => net.edit(d, onChange) }, [ net.icon('edit') ]);
	const avatar = (d) => E('span', { 'class': 'nx-tile round n' + d.network.slot }, [ net.icon(d.kind) ]);
	const name = (d) => E('b', {}, [ net.label(d), d.isNew ? E('span', { 'class': 'nx-new' }, [ _('New') ]) : '' ]);

	const COLUMNS = {
		name: [ _('Name'), (d) => (d.name || '~').toLowerCase() ], network: [ _('Network'), (d) => d.network.name ], ip: [ _('Address'), (d) => String(d.ip || '').split('.').reduce((s, p) => s * 256 + +p, 0) ],
		how: [ _('Connection'), (d) => (d.online ? '0' : '9') + (d.wifi ? '1' + (200 + d.wifi.signal * -1) : d.via ? '2' + d.via.name : '3' + (d.port || '')) ], used: [ _('Data this month'), (d) => -(d.used || 0) ]
	};

	function render() {
		if (!data)
			return;
		const focus = root.contains(document.activeElement) ? document.activeElement.dataset.key : null;
		const { networks, devices, routers, hasUsage } = data;
		const wanted = devices.filter((d) => (filter == 'all' || d.network.id == filter || (d.via && 'r:' + d.via.key == filter))
			&& (!query || [ d.name, d.ip, d.mac, d.place, d.via?.name, d.brand ].some((v) => String(v || '').toLowerCase().includes(query))));
		if (sort)
			wanted.sort((a, b) => { const x = COLUMNS[sort.by][1](a), y = COLUMNS[sort.by][1](b); return (x < y ? -1 : x > y ? 1 : 0) * sort.dir; });

		const chip = (id, label, n, slot) => E('button', { 'type': 'button', 'class': 'nx-chip' + (slot ? ' n' + slot : ''), 'data-key': 'chip' + id, 'aria-pressed': String(filter == id), 'click': () => set(filter == id ? 'all' : id, true) }, [ label, ' ', E('span', {}, [ String(n) ]) ]);
		chips.replaceChildren(chip('all', _('All'), devices.length), ...networks.map((n) => chip(n.id, n.name, n.devices.length, n.slot)),
			...routers.filter((b) => b.devices.length || filter == 'r:' + b.key).map((b) => chip('r:' + b.key, b.name, b.devices.length, b.network?.slot)));

		if (!wanted.length)
			list.replaceChildren(E('p', { 'class': 'nx-none' }, [ query ? _('No device matches.') : _('No devices here right now.') ]));
		else if (short)
			list.replaceChildren(E('ul', { 'class': 'nx-devlist' }, wanted.slice(0, SHORT).map((d) => E('li', { 'class': d.online ? '' : 'off' }, [
				avatar(d), E('div', {}, [ name(d), E('small', {}, [ [ d.network.name, d.place ].filter((v) => v).join(', '), ' ', E('span', { 'class': 'nx-mono' }, [ d.ip || '' ]) ]), E('small', { 'class': 'nx-flow' }, [ flow(d) ]) ]),
				E('span', { 'class': 'nx-how' }, how(d)), edit(d)
			]))), E('a', { 'class': 'btn cbi-button nx-more', 'href': L.url('admin/devices') }, [ wanted.length > SHORT ? _('Show all %d devices').format(wanted.length) : _('Open the full list') ]));
		else {
			const cols = Object.keys(COLUMNS).filter((c) => c != 'used' || hasUsage);
			list.replaceChildren(E('table', {}, [
				E('thead', {}, [ E('tr', {}, [ ...cols.map((c) => E('th', { 'scope': 'col', 'class': c == 'used' ? 'nx-num' : '', 'aria-sort': sort?.by == c ? (sort.dir > 0 ? 'ascending' : 'descending') : null }, [
					E('button', { 'type': 'button', 'data-key': 'sort' + c, 'click': () => { sort = { by: c, dir: sort?.by == c ? -sort.dir : 1 }; render(); } }, [ COLUMNS[c][0] ]) ])), E('th', {}, [ E('span', { 'class': 'fs-sr' }, [ _('Edit') ]) ]) ]) ]),
				E('tbody', {}, wanted.map((d) => E('tr', { 'class': d.online ? '' : 'off' }, [
					E('td', {}, [ E('div', { 'class': 'nx-who' }, [ avatar(d), E('div', {}, [ name(d), E('small', {}, [ d.place ? d.place + ' ' : '', d.brand && d.brand != 'private' && d.name ? d.brand + ' ' : '', E('span', { 'class': 'nx-mono' }, [ d.mac ]) ]) ]) ]) ]),
					E('td', { 'data-title': _('Network') }, [ E('span', { 'class': 'nx-tag n' + d.network.slot }, [ d.network.name ]) ]),
					E('td', { 'class': 'nx-mono', 'data-title': _('Address') }, [ d.url ? E('a', { 'href': d.url, 'target': '_blank', 'rel': 'noreferrer noopener' }, [ d.ip || d.url ]) : d.ip || '–' ]),
					E('td', { 'data-title': _('Connection') }, [ ...how(d), E('small', { 'class': 'nx-flow' }, [ flow(d) ]) ]),
					hasUsage ? E('td', { 'class': 'nx-num', 'data-title': _('Data this month') }, [ d.used ? '%1024.1mB'.format(d.used) : '–' ]) : '',
					E('td', { 'class': 'nx-act' }, [ edit(d) ])
				])))
			]));
		}
		if (focus)
			root.querySelector('[data-key="%s"]'.format(CSS.escape(focus)))?.focus();
	}

	function set(id, tell) {
		filter = id;
		render();
		if (tell)
			onFilter?.(id);
	}

	return { node: root, update(next) { data = next; render(); }, filter: set, current: () => filter };
}

return baseclass.extend({ create });
