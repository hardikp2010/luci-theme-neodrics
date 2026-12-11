'use strict';
'require view';
'require poll';
'require nx-net as net';
'require nx-devices as devices';

/* Devices: the full list, sortable, with the reader's own names. */
return view.extend({
	handleSave: null, handleSaveApply: null, handleReset: null,

	load() { return net.start().then(() => net.fetchAll()); },

	render(data) {
		net.title(_('Devices'));
		const refresh = () => net.fetchAll().then((next) => { data = next; list.update(next); });
		const list = devices.create({ onChange: refresh });
		list.update(data);
		let wanted = '';
		try { wanted = decodeURIComponent(location.hash.slice(1)); } catch (e) { /* not one of our links */ }
		if (data.networks.some((n) => n.id == wanted) || data.routers.some((b) => 'r:' + b.key == wanted))
			list.filter(wanted);
		poll.add(refresh, 5);
		poll.add(net.fetchSlow, 60);
		return E('div', { 'class': 'nx-home' }, [ list.node ]);
	}
});
