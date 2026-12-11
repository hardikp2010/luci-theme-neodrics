# Neodrics

A theme for the OpenWrt web interface, built on [Footstrap](https://github.com/VizzleTF/luci-theme-footstrap).
It shows your whole network on one map: the box of your provider, this router, its networks, the other
routers behind it, and every device. The look follows [Carbon](https://github.com/mrjoechen/luci-theme-carbon).

![Home in light mode, the network map in dark mode, and Home on a phone](docs/home.png)

## What it adds

- **Network map** with live speeds. Routers linked over a Wi-Fi bridge (WDS) or a mesh are found by
  themselves, with the devices behind them. Give each a name, a floor and a link to its own settings page.
- **Internet status in plain words.** It tells a missing cable apart from a fault at your provider.
- **Devices** page: name, network, address, Wi-Fi signal or cable port, which router it is on, data used
  (with nlbwmon). Search, sort, your own names, save as a file.
- **Wi-Fi health**: how busy each channel is, weak devices, weak links between routers, and what to do.
- **Security check**: router login closed to the internet, open port forwards, weak Wi-Fi, UPnP, new devices.
- **Live traffic**, **connection quality**, gauges for the router itself, services.
- **Tools**: ad blocker, wake a computer, data use, terminal. Each works once its add-on is installed.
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
| Own names for devices | yes | no | no | no |
| Colour palettes, wallpaper, density | yes | no | yes | no |
| Recognises device brands, own logo, language switch | no | yes | no | no |
| Update button inside the theme | no | yes | no | no |
| Works on OpenWrt 23.05 and 24.10 | not tested | yes | see its page | yes |

Compared in December 2026 with what each theme itself brings, without extra apps.

## Requirements

OpenWrt 25.12 or newer, any router model. Every card is optional: if a router cannot provide something, the card is left out.

## Install

Download the `.apk` file from the releases page, copy it to the router's `/tmp`, then:

```sh
apk add --allow-untrusted /tmp/luci-theme-neodrics-0.2.0.apk
```

`--allow-untrusted` is needed because the file is not signed by OpenWrt. Compare its SHA-256 sum first.

Your current theme stays active. To switch: System → System → Language and Style → Design → Neodrics.
To remove it: `apk del luci-theme-neodrics`. The router goes back to the standard theme.

Optional add-ons: `luci-app-adblock`, `luci-app-wol`, `luci-app-nlbwmon`, `luci-app-ttyd`.

## Security

- It opens no port, runs no service of its own and loads nothing from the internet.
- Home, Network map and Devices only read. Their permissions are listed in
  [one file](root/usr/share/rpcd/acl.d/luci-mod-neodrics-home.json). They never read Wi-Fi passwords. A test proves both.
- The one thing they can save is the names you give, in `/etc/config/neodrics` on the router.
- They never scan Wi-Fi and have no speed test, because both disturb the network. Channel load comes from
  counters the radio keeps anyway.
- They run `ping` to 1.1.1.1 (then 8.8.8.8) every 30 seconds while open, and two commands that list neighbours.
- Names that devices give themselves are shown as plain text. A test proves it.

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

Apache 2.0. Credits are in [NOTICE](NOTICE).
