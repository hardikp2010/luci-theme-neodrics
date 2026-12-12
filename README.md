# Neodrics

Made by [Neodrics Technologies](https://neodrics.com).

A theme for the OpenWrt web interface, built on [Footstrap](https://github.com/VizzleTF/luci-theme-footstrap).
It shows your whole network on one map: the box of your provider, this router, its networks, the other
routers behind it, and every device. The look follows [Carbon](https://github.com/mrjoechen/luci-theme-carbon).

![The Home page with made-up example data](docs/home.png)

## What it adds

- **Network map** with live speeds. Routers linked over a Wi-Fi bridge (WDS) or a mesh are found by
  themselves, with the devices behind them. Give each a name, a floor and a link to its own settings page.
- **Internet status in plain words.** It tells a missing cable apart from a fault at your provider.
- **Devices** page: name, network, address, Wi-Fi signal or cable port, which router it is on, data used
  (with nlbwmon). Search, sort, your own names, save as a file.
- **Wi-Fi health**: how busy each channel is, weak devices, weak links between routers, and what to do.
- **What needs a look comes first**: warnings and new devices are named at the top of Home, one click from their card.
- **Who can reach what**: the map says for each network whether it can reach the internet, other networks and the
  router's settings, read from the firewall zones.
- **Security check**: router login closed to the internet, open ports (forwards and firewall rules), a page without encryption, weak Wi-Fi, UPnP, new devices. It names every open port and where it leads.
- **Live traffic**, **connection quality**, gauges for the router itself, services.
- **Tools**: ad blocker, wake a computer, data use, terminal. Each works once its add-on is installed.
- **Device brands**: an unnamed device shows its maker (Amazon, Samsung, Tenda…), read from its hardware
  address with a list built into the theme. A phone that makes up its address is shown as such. Nothing is looked up online.
- **Your own logo** in the menu and on the login page (System, Neodrics, Logo and language).
- **Language switch** beside the light/dark buttons once a second language is installed, and on the same page.
- **Update button**: System, Neodrics, Check for update. The router installs only a package signed with the
  theme's own key. It contacts GitHub only when you press the button.
- **Simple and Pro menu.** Simple is a short list you can change; Pro is everything.
- **Change layout**: hide cards on Home or move them. Light, dark or automatic with one click.

Everything from Footstrap stays: palettes, menu on top or at the side, search (press `/`), phone layout.

## Compared with other themes

| | This theme | Carbon | Footstrap | Standard |
|---|---|---|---|---|
| Map: internet, box in front, this router | yes | yes | no | no |
| Map: other routers behind it, with their devices | yes | no | no | no |
| Separate networks, each with its colour | yes | no | no | no |
| Short and full menu | yes | yes | no | no |
| Security check, new device notice | yes | no | no | no |
| Channel load and Wi-Fi advice | yes | no | no | no |
| What each network may reach | yes | no | no | no |
| Own names for devices | yes | no | no | no |
| Colour palettes, wallpaper, density | yes | no | yes | no |
| Recognises device brands, own logo, language switch | yes | yes | no | no |
| Update button inside the theme, signed packages only | yes | update only | no | no |
| Works on OpenWrt 23.05 and 24.10 | not tested | yes | see its page | yes |

Compared in December 2026 with what each theme itself brings, without extra apps.

## Requirements

OpenWrt 25.12 or newer, any router model. Every card is optional: if a router cannot provide something, the card is left out.

## Install

Download the `.apk` file from [releases/](releases/), copy it to the router's `/tmp`, then:

```sh
apk add --allow-untrusted /tmp/luci-theme-neodrics-0.3.0.apk
```

`--allow-untrusted` is needed because the file is not signed by OpenWrt. It is signed by Neodrics; check it with
`apk --keys-dir DIR verify FILE`, DIR holding [our public key](root/usr/share/neodrics/keys/neodrics-theme.pub.pem).
Later versions can be installed from the theme itself: System, Neodrics, Check for update.

Your current theme stays active. To switch: System → System → Language and Style → Design → Neodrics.
To remove it: `apk del luci-theme-neodrics`. The router goes back to the standard theme.

Optional add-ons: `luci-app-adblock`, `luci-app-wol`, `luci-app-nlbwmon`, `luci-app-ttyd`.

## Security

- It opens no port, runs no service of its own and loads nothing from the internet. The one exception is
  the Update button: when pressed, the router asks GitHub for the newest version and installs it only if
  its signature matches the key the theme brought. The router may run just `neodrics-update check` and
  `neodrics-update install`, nothing else (a test proves it).
- An uploaded logo is redrawn in the browser as a small PNG; SVG is refused, so a logo cannot carry code.
- Home, Network map and Devices only read. Their permissions are listed in
  [one file](root/usr/share/rpcd/acl.d/luci-mod-neodrics-home.json). They never read Wi-Fi passwords. A test proves both.
- The one thing they can save is the names you give, in `/etc/config/neodrics` on the router.
- They never scan Wi-Fi and have no speed test, because both disturb the network. Channel load comes from
  counters the radio keeps anyway.
- They run `ping` to 1.1.1.1 (then 8.8.8.8) every 30 seconds while open, and two commands that list neighbours.
- Names that devices give themselves are shown as plain text. A test proves it.

## Speed

Measured in Chrome with the test router. With the processor slowed down six times, as on an old phone, Home opens in
about 2 seconds and keeps the processor about 7% busy while it stays open; on a laptop under 1 second and about 2%.
Moving parts are left to the graphics chip, and stop for readers who asked their device for less motion.

## Try it without a router

```sh
dev/testrouter.sh start    # a real OpenWrt web interface with made-up data: http://127.0.0.1:8088, root / test
dev/test.py                # the checks
dev/build-package.sh       # the installable file, in dist/
```

Needs Linux with bubblewrap, Python 3 with `websockets`, and Chrome.

## Taking updates from Footstrap

Branch `footstrap` holds only the renamed original. To update: check out that branch, run
`dev/import-footstrap.sh <footstrap checkout>`, commit, then merge it into `main` and run the checks.

## License

Apache 2.0. Made by [Neodrics Technologies](https://neodrics.com), on the work of Footstrap and LuCI. All credits are in [NOTICE](NOTICE).
