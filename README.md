# Neodrics

A theme for the OpenWrt web interface, built on [Footstrap](https://github.com/VizzleTF/luci-theme-footstrap).
It adds a Home page that shows your whole network at a glance.

![Home page in light mode, firewall page in dark mode](docs/home.png)

## What it adds

- **Internet status in plain words.** It tells a missing cable apart from a fault at your provider.
- **Networks.** One card and one colour per network, with the number of devices. Press a card to filter the list.
- **Live traffic** and **connection quality** (delay, and checks that got no answer).
- **Devices** with name, network, address, Wi-Fi signal and, with nlbwmon, data used. With search.
- **Cable ports**: what is plugged in, at what speed, and to which network.
- **Security check**: router login closed to the internet, open port forwards, weak Wi-Fi, UPnP.
- **Tools**: ad blocker, wake a computer, data use, terminal. Each works once its add-on is installed.
- **Change layout**: hide cards or move them.

Everything from Footstrap stays: light and dark mode, colours, menu on top or at the side, search (press `/`), phone layout.

## Requirements

OpenWrt 25.12 or newer, any router model. Every card is optional: if a router cannot provide something, the card is left out.

## Install

Download the `.apk` file from the releases page, copy it to the router's `/tmp`, then:

```sh
apk add --allow-untrusted /tmp/luci-theme-neodrics-0.1.0.apk
```

`--allow-untrusted` is needed because the file is not signed by OpenWrt. Compare its SHA-256 sum first.

Your current theme stays active. To switch: System → System → Language and Style → Design → Neodrics.
To remove it: `apk del luci-theme-neodrics`. The router goes back to the standard theme.

Optional add-ons: `luci-app-adblock`, `luci-app-wol`, `luci-app-nlbwmon`, `luci-app-ttyd`.

## Security

- It opens no port, runs no service of its own and loads nothing from the internet.
- The Home page only reads. Its permissions are listed in
  [one file](root/usr/share/rpcd/acl.d/luci-mod-neodrics-home.json); it never reads Wi-Fi passwords.
- The one thing it runs is `ping` to 1.1.1.1 (then 8.8.8.8), every 30 seconds while Home is open.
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
