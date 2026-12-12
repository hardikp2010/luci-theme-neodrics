'use strict';
'require baseclass';
'require ui';
'require rpc';
'require nx-menutree as tree';
'require nx-prefs as prefs';

/* nx-side: our additions to Footstrap's chrome. The short menu (Simple) beside the full one (Pro),
 * the line above each page that says where you are, and the light/dark buttons. */

const LEVEL = 'nx-menu-level', HIDDEN = 'nx-menu-hidden';
const PATHS = {
	home: 'M4 11l8-7 8 7M6 9.5V20h12V9.5M10 20v-6h4v6', netmap: 'M9 3h6v5H9zM3 16h6v5H3zM15 16h6v5h-6zM12 8v4M6 16v-4h12v4',
	devices: 'M3 5h13v9H3zM6 18h7M18 9h3v10h-5v-5', wifi: 'M4 10a11.5 11.5 0 0 1 16 0M7 13.5a7 7 0 0 1 10 0M10 17a3 3 0 0 1 4 0M12 20h.01',
	link: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M3 12h18M12 3c3 3 3.5 6 3.5 9s-.5 6-3.5 9c-3-3-3.5-6-3.5-9S9 6 12 3',
	address: 'M5 4h14v16H5zM9 9h6M9 13h6M9 17h3', shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4',
	block: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M5.7 5.700l12.6 12.6', chart: 'M4 20V10M10 20V4M16 20v-7M21 20H3', terminal: 'M3 5h18v14H3zM7 10l3 2.5L7 15M12.5 15H16',
	power: 'M12 3v8M7 6.5a8 8 0 1 0 10 0', box: 'M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8', key: 'M8 11a4 4 0 1 0 0 8 4 4 0 0 0 0-8M11 12l8-8M16 7l3 3',
	save: 'M12 3v11M8 10l4 4 4-4M4 17v4h16v-4', log: 'M5 4h14v16H5zM8 8h8M8 12h8M8 16h5', paint: 'M12 3a9 9 0 1 0 0 18c2 0 1.5-2 1-3s0-2 2-2h3a3 3 0 0 0 3-3c0-6-4-10-9-10M8 10h.01M12 7h.01M16 10h.01',
	plug: 'M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4', edit: 'M4 7h16M4 12h16M4 17h16M9 5v4M15 10v4M8 15v4'
};
/* group, path, name, icon. Add-ons are not listed: every one that is installed is put in by itself. */
const ITEMS = [
	[ 'net', 'home', _('Home'), 'home' ], [ 'net', 'netmap', _('Network map'), 'netmap' ], [ 'net', 'devices', _('Devices'), 'devices' ],
	[ 'net', 'network/wireless', _('Wi-Fi'), 'wifi' ], [ 'net', 'network/network', _('Internet and LAN'), 'link' ],
	[ 'net', 'network/dhcp', _('Addresses and names'), 'address' ], [ 'net', 'network/firewall', _('Firewall'), 'shield' ],
	[ 'sys', 'system/package-manager', _('Software'), 'box' ], [ 'sys', 'system/admin', _('Password and access'), 'key' ], [ 'sys', 'system/flash', _('Backup and update'), 'save' ],
	[ 'sys', 'status/logs', _('Logs'), 'log' ], [ 'sys', 'system/neodrics', _('Theme'), 'paint' ], [ 'sys', 'system/reboot', _('Restart router'), 'power' ]
];
const GROUPS = [ [ 'net', _('Network') ], [ 'add', _('Add-ons') ], [ 'sys', _('Router') ] ];
const ADDON_ICONS = { adblock: 'block', banip: 'shield', nlbw: 'chart', ttyd: 'terminal', wol: 'power' };

function icon(name) {
	const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), path = document.createElementNS(NS, 'path');
	svg.setAttribute('class', 'fs-ico');
	svg.setAttribute('viewBox', '0 0 24 24');
	svg.setAttribute('aria-hidden', 'true');
	path.setAttribute('d', PATHS[name]);
	svg.appendChild(path);
	return svg;
}

const node = (path) => tree.nodeForSegs([ 'admin' ].concat(path.split('/')));
const simple = () => prefs.lsGet(LEVEL) !== 'pro';
const vertical = () => document.documentElement.hasAttribute('data-sb');

function hidden() {
	try { return L.toArray(JSON.parse(prefs.lsGet(HIDDEN))); } catch (e) { return []; }
}

function items() {
	const services = node('services'), addons = services ? ui.menu.getChildren(services) : [];
	return ITEMS.filter((i) => node(i[1])).concat(addons.map((a) => [ 'add', 'services/' + a.name, _(a.title), ADDON_ICONS[a.name] || 'plug' ]));
}

let _again = null;

/* Draws the short menu into #topmenu. False: the full menu has to be drawn. */
function menu(ul) {
	drawLevel();
	const short = vertical() && simple();
	/* for the styles: the short menu is long, so its collapsed form scrolls (98-soft.css) */
	document.documentElement.setAttribute('data-nx-menu', short ? 'simple' : 'pro');
	if (!short)
		return false;
	const here = (L.env.dispatchpath || []).slice(1).join('/'), off = hidden(), list = items();
	GROUPS.forEach(([ id, label ]) => {
		const mine = list.filter((i) => i[0] == id && !off.includes(i[1]));
		if (mine.length)
			ul.appendChild(E('li', { 'class': 'nx-group' }, [ label ]));
		mine.forEach(([ , path, name, ico ]) => {
			const on = here == path || here.startsWith(path + '/');
			ul.appendChild(E('li', { 'class': on ? 'active' : '' }, [ E('a', { 'href': L.url('admin', path), 'class': on ? 'active' : '', 'aria-current': on ? 'page' : null, 'data-label': name }, [ icon(ico), E('span', { 'class': 'fs-label' }, [ name ]) ]) ]));
		});
	});
	ul.appendChild(E('li', { 'class': 'nx-menuend' }, [ E('button', { 'type': 'button', 'title': _('Customize menu'), 'click': customize }, [ icon('edit'), E('span', { 'class': 'fs-label' }, [ _('Customize menu') ]) ]) ]));
	names();
	return true;
}

/* Collapsed, the short menu shows icons only and scrolls, which would cut off Footstrap's name bubbles:
 * there the names come as the browser's own tooltips. */
function names() {
	const rail = document.documentElement.hasAttribute('data-rail');
	document.querySelectorAll('#topmenu > li > a[data-label]').forEach((a) => rail && simple() ? a.setAttribute('title', a.dataset.label) : a.removeAttribute('title'));
}

function customize() {
	const off = hidden();
	const box = (i) => E('label', { 'class': 'nx-check' }, [ E('input', { 'type': 'checkbox', 'data-path': i[1], 'checked': off.includes(i[1]) ? null : '' }), ' ', i[2] ]);
	const list = items(), body = E('div', { 'class': 'nx-menupick' }, GROUPS.map(([ id, label ]) => [ label, list.filter((i) => i[0] == id) ]).filter((g) => g[1].length)
		.map(([ label, mine ]) => E('fieldset', {}, [ E('legend', {}, [ label ]), ...mine.map(box) ])));
	ui.showModal([ _('Customize menu') ], [ E('p', {}, [ _('Choose what the Simple menu shows. Pro always shows everything. Saved in this browser only.') ]), body, E('div', { 'class': 'right' }, [
		E('button', { 'class': 'btn cbi-button', 'click': ui.hideModal }, [ _('Cancel') ]), ' ',
		E('button', { 'class': 'btn cbi-button cbi-button-positive important', 'click': () => {
			prefs.lsSet(HIDDEN, JSON.stringify([ ...body.querySelectorAll('input') ].filter((b) => !b.checked).map((b) => b.dataset.path)));
			ui.hideModal();
			_again();
		} }, [ _('Save') ]) ]) ]);
}

/* A pair or row of buttons of which one is on. */
function choice(into, label, options, current, pick) {
	const focus = [ ...into.children ].indexOf(document.activeElement);
	into.setAttribute('role', 'group');
	into.setAttribute('aria-label', label);
	into.replaceChildren(...options.map(([ value, text, glyph ]) => E('button', { 'type': 'button', 'aria-pressed': String(value == current), 'title': text, 'aria-label': text, 'click': () => pick(value) }, [ glyph || text ])));
	into.children[focus]?.focus();
}

function drawLevel() {
	const into = document.getElementById('nx-level');
	if (into)
		choice(into, _('Menu size'), [ [ 'simple', _('Simple') ], [ 'pro', _('Pro') ] ], simple() ? 'simple' : 'pro', (value) => { prefs.lsSet(LEVEL, value); _again(); });
}

function glyph(d) {
	const i = icon('home');
	i.firstChild.setAttribute('d', d);
	return i;
}

function drawMode() {
	const into = document.getElementById('nx-mode');
	if (into)
		choice(into, _('Colours'), [ [ 'auto', _('Same as this device'), glyph('M4 5h16v11H4zM9 20h6M12 16v4') ], [ 'light', _('Light'), glyph('M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5') ],
			[ 'dark', _('Dark'), glyph('M20 14A8 8 0 1 1 10 4a6.5 6.5 0 0 0 10 10') ] ], prefs.currentMode(), (value) => { prefs.applyMode(value); drawMode(); });
}

/* LuCI's language, for the whole router: the same setting as System, Language and Style. */
const LANG_RE = /^(auto|[a-z]{2,3}([_-][A-Za-z]{2,4})?)$/;
const callSet = rpc.declare({ object: 'uci', method: 'set', params: [ 'config', 'section', 'values' ], reject: true });
const callCommit = rpc.declare({ object: 'uci', method: 'commit', params: [ 'config' ], reject: true });
function setLanguage(code) {
	if (!LANG_RE.test(code))
		return Promise.reject(new Error(_('Unknown language')));
	return callSet('luci', 'main', { lang: code }).then(() => callCommit('luci')).then(() => location.reload());
}

function wireLanguage() {
	const sel = document.getElementById('nx-lang');
	if (sel && !sel.dataset.wired) {
		sel.dataset.wired = '1';
		sel.addEventListener('change', () => setLanguage(sel.value).catch((e) => ui.addNotification(null, E('p', {}, [ _('Could not change the language: %s').format(e.message) ]), 'error')));
	}
}

function crumbs() {
	const into = document.getElementById('nx-crumbs'), segs = L.env.dispatchpath || [], names = [];
	for (let i = 2; i <= segs.length; i++) {
		const n = tree.nodeForSegs(segs.slice(0, i));
		if (n?.title)
			names.push(_(n.title));
	}
	into?.replaceChildren(...names.map((name, i) => E('li', i == names.length - 1 ? { 'aria-current': 'page' } : {}, [ name ])));
}

/* A long Pro menu scrolls inside the side bar; on a low screen the open page's item sat under the
 * Search/Log out footer, so the menu did not show where you are. Only when it is out of sight, and
 * only the menu's own scroll box: the page is not moved. */
function revealActive() {
	const a = [ ...document.querySelectorAll('#topmenu a[aria-current="page"]') ].pop(), box = a?.closest('nav');
	if (!a || !box || box.scrollHeight <= box.clientHeight || !a.offsetParent) return;
	const r = a.getBoundingClientRect(), b = box.getBoundingClientRect();
	if (r.top < b.top || r.bottom > b.bottom - 48)
		box.scrollTop += r.top - b.top - (box.clientHeight - r.height) / 2;
}

return baseclass.extend({
	menu, crumbs, drawMode, setLanguage, revealActive,
	/* `again` redraws the chrome; needed when the side menu turns into the phone bar and back */
	wire(again) {
		_again = again;
		let was = vertical();
		new MutationObserver(() => { names(); if (vertical() != was) { was = vertical(); again(); } }).observe(document.documentElement, { attributes: true, attributeFilter: [ 'data-sb', 'data-rail' ] });
		drawMode();
		wireLanguage();
	}
});
