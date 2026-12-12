#!/usr/bin/env python3
"""Makes htdocs/luci-static/resources/nx-brands.js: device brands by the first half of a hardware address.

Source: the IEEE MA-L public register (oui.csv, as shipped by Debian's ieee-data package or from
https://standards-oui.ieee.org/oui/oui.csv). Only makers that sell finished devices are listed: chip and
Wi-Fi module makers (Intel, Realtek, AzureWave, Hon Hai, ...) would put the wrong name on a laptop.
Usage: dev/make-brands.py [oui.csv]"""
import csv, datetime, os, re, sys

# display name, pattern on the registered company name, kind of device for the icon (or None)
BRANDS = [
    ('Apple', r'^Apple,? Inc', None), ('Samsung', r'^Samsung Electronics', None), ('Xiaomi', r'Xiaomi', None),
    ('OnePlus', r'OnePlus', 'phone'), ('OPPO', r'Guangdong Oppo|^OPPO', 'phone'), ('vivo', r'vivo Mobile', 'phone'),
    ('realme', r'Realme', 'phone'), ('Motorola', r'^Motorola Mobility', 'phone'), ('Nokia', r'^HMD Global|^Nokia Corporation', 'phone'),
    ('Google', r'^Google,? Inc', None), ('Amazon', r'^Amazon Technologies', None), ('Huawei', r'^Huawei (Technologies|Device)', None),
    ('Honor', r'^Honor Device', 'phone'), ('Lenovo', r'^Lenovo', None), ('HP', r'^(Hewlett Packard|HP Inc)', None),
    ('Dell', r'^Dell Inc', None), ('ASUS', r'^ASUSTek', None), ('Acer', r'^Acer ', None), ('Microsoft', r'^Microsoft', None),
    ('Sony', r'^Sony (Corporation|Interactive|Mobile|Home)', None), ('LG', r'^LG Electronics', None), ('Panasonic', r'^Panasonic', None),
    ('Philips', r'^Philips|^Signify', None), ('TCL', r'^TCL ', 'tv'), ('Hisense', r'Hisense', 'tv'), ('Roku', r'^Roku', 'tv'),
    ('Sonos', r'^Sonos', 'speaker'), ('Espressif (smart device)', r'^Espressif', None), ('Tuya (smart device)', r'Tuya', None),
    ('Aqara', r'^Lumi United', None), ('TP-Link', r'^TP-LINK|^TP-Link', None), ('Tenda', r'^Tenda Technology', None),
    ('D-Link', r'^D-Link', None), ('Netgear', r'^NETGEAR', None), ('Ubiquiti', r'^Ubiquiti', None), ('MikroTik', r'^Routerboard|^MikroTik', None),
    ('Raspberry Pi', r'^Raspberry Pi', 'server'), ('Hikvision', r'Hikvision', 'camera'), ('Dahua', r'Dahua', 'camera'),
    ('CP Plus', r'^Aditya Infotech', 'camera'), ('Canon', r'^Canon Inc', 'printer'), ('Epson', r'^Seiko Epson', 'printer'),
    ('Brother', r'^Brother Industries', 'printer'), ('Nintendo', r'^Nintendo', 'game'), ('Synology', r'^Synology', 'server'),
    ('QNAP', r'^QNAP', 'server'), ('Jio', r'^Reliance', None),
]

src = sys.argv[1] if len(sys.argv) > 1 else '/usr/share/ieee-data/oui.csv'
lists = {name: [] for name, _, _ in BRANDS}
with open(src, newline='', encoding='utf-8', errors='replace') as f:
    for row in csv.DictReader(f):
        if row.get('Registry') != 'MA-L':
            continue
        org, prefix = row['Organization Name'].strip(), row['Assignment'].strip().upper()
        if not re.fullmatch(r'[0-9A-F]{6}', prefix):
            continue
        for name, pattern, _ in BRANDS:
            if re.search(pattern, org, re.I):
                lists[name].append(prefix)
                break

date = datetime.date.fromtimestamp(os.path.getmtime(src)).isoformat()
names = [name for name, _, _ in BRANDS if lists[name]]
kinds = {name: kind for name, _, kind in BRANDS if kind and lists[name]}
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'htdocs', 'luci-static', 'resources', 'nx-brands.js')
with open(out, 'w') as f:
    f.write("'use strict';\n'require baseclass';\n\n")
    f.write('/* Device brands by the first half of a hardware address, so an unnamed device still says what it is.\n')
    f.write(f' * Made by dev/make-brands.py from the IEEE MA-L public register ({date}). Only makers that sell finished\n')
    f.write(' * devices: a chip or Wi-Fi module maker would put the wrong name on a laptop. Nothing is looked up online. */\n')
    f.write('const NAMES = %s;\n' % ('[ ' + ', '.join("'%s'" % n for n in names) + ' ]'))
    f.write('const KINDS = { %s };\n' % ', '.join("'%s': '%s'" % (n, k) for n, k in kinds.items()))
    f.write('/* For each name, its address prefixes written one after the other, 6 hex digits each. */\n')
    f.write('const PREFIXES = [\n%s\n];\n' % ',\n'.join("\t'%s'" % ''.join(sorted(lists[n])) for n in names))
    f.write('''
let _map = null;
function table() {
	if (!_map) {
		_map = new Map();
		PREFIXES.forEach((all, i) => { for (let at = 0; at < all.length; at += 6) _map.set(all.substr(at, 6), i); });
	}
	return _map;
}

/* 'private' for an address the device made up itself (phones and laptops do this per Wi-Fi network),
 * a brand name, or ''. */
function of(mac) {
	const hex = String(mac || '').replace(/[^0-9a-f]/gi, '').toUpperCase();
	if (hex.length != 12)
		return '';
	if (parseInt(hex[1], 16) & 2)
		return 'private';
	const i = table().get(hex.substr(0, 6));
	return i == null ? '' : NAMES[i];
}

function kindOf(brand) {
	return KINDS[brand] || null;
}

return baseclass.extend({ of, kindOf });
''')
print(f'{out}: {len(names)} brands, {sum(len(v) for v in lists.values())} prefixes, {os.path.getsize(out)} bytes')
for n in names:
    print(f'  {n}: {len(lists[n])}')
