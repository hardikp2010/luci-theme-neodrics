'use strict';
'require view';
'require poll';
'require nx-net as net';
'require nx-map as map';

/* Network map: every router and every device, under the box it is connected to. */
return view.extend({
	handleSave: null, handleSaveApply: null, handleReset: null,

	/* the firewall settings say what each network may reach */
	load() { return net.start([ 'firewall' ]).then(() => net.fetchAll()); },

	render(data) {
		net.title(_('Network map'));
		const refresh = () => net.fetchAll().then((next) => { data = next; topo.update(next); });
		const topo = map.create({ full: true, onChange: refresh, onPick: (id) => { location.href = L.url('admin/devices') + '#' + encodeURIComponent(id); } });
		const reach = () => net.ping().then((ms) => topo.reach(ms != null));
		topo.update(data);
		reach();
		poll.add(() => net.fetchLinks().then((links) => topo.live(net.speeds(data, links))), 3);
		poll.add(refresh, 10);
		poll.add(reach, 30);
		poll.add(net.fetchSlow, 60);
		return E('div', { 'class': 'nx-home' }, [
			E('section', { 'class': 'nx-card' }, [ topo.node ]),
			E('section', { 'class': 'nx-card nx-help' }, [ E('h2', {}, [ _('How to read and change this map') ]), E('ul', {}, [
				E('li', {}, [ _('Routers linked over a Wi-Fi bridge or a mesh are found by themselves. A router on a cable or a simple repeater looks like any other device.') ]),
				E('li', {}, [ _('Is a router missing? Click it in the list of devices and tick "This is a router, repeater or access point".') ]),
				E('li', {}, [ _('Click the pencil to give a router a name, a floor and a link to its own settings page. Names are saved on this router.') ]),
				E('li', {}, [ _('Dotted lines are Wi-Fi, full lines are cable or inside this router. Where something moves, data is moving now.') ]),
				E('li', {}, [ _('"Can reach" comes from the firewall zones: it is the most a network is allowed to reach. Change it under Firewall.') ])
			]) ])
		]);
	}
});
