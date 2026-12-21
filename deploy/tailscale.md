# Reaching ArrHub over Tailscale

ArrHub listens on plain http, port 4848. That is fine at home, but a phone browser only installs the app and runs its service worker (offline use, updates) on https. `tailscale serve` gives the server a real certificate for its Tailscale name and passes requests on to port 4848. Only devices on your tailnet can reach it.

This assumes ArrHub is installed as in [README.md](README.md), and Tailscale is installed and signed in on the server and on your phone.

## 1. Turn on HTTPS for the tailnet

Once, in the Tailscale admin console, under **DNS**:

1. Check that **MagicDNS** is on.
2. Under **HTTPS Certificates**, select **Enable HTTPS**.

The certificate names the machine, such as `media.tail1234.ts.net`, and is listed in public certificate logs. Rename the machine first if you don't want its name there.

## 2. Serve ArrHub on https

On the server, see what is already served, so you don't replace another app's setup:

```sh
tailscale serve status
```

If port 443 is free, serve ArrHub on it:

```sh
sudo tailscale serve --bg 4848
```

If another app already uses 443, give ArrHub its own https port, such as 9443:

```sh
sudo tailscale serve --bg --https=9443 4848
```

`--bg` keeps it after a restart. Tailscale gets the certificate, renews it and proxies to `http://127.0.0.1:4848`. If you installed with `--port`, use that port instead of 4848. `tailscale serve status` now shows the address, such as `https://media.tail1234.ts.net` (or `https://media.tail1234.ts.net:9443`).

Don't use `tailscale funnel`. It puts the address on the internet.

To stop serving ArrHub, and nothing else:

```sh
sudo tailscale serve --https=443 off   # or the port you chose
```

## 3. Tell ArrHub its addresses

Open ArrHub, go to **Settings → Remote access** and save both:

- **Home address**: `http://<server's LAN IP>:4848`
- **Tailscale address**: the https address from step 2

Then **Settings → System status** shows **Tailscale: Answers**. The server checks by asking the address's `/api/health`, so the server itself needs MagicDNS (don't run it with `--accept-dns=false`). If the check fails while the phone works, look there first.

## 4. Install the app on the phone

Open the Tailscale address on the phone, with Tailscale connected, and add it to the home screen. Install from the https address: the browser won't install the app or run its service worker from the http home address.

## How home and away switching works

A browser treats each address as a separate site, and an https page may not call an http address at all. So ArrHub doesn't mix them inside one page. It moves the whole page instead:

- **Opened at the home address** (`http://…:4848`): ArrHub checks that home answers when it starts, when the app is opened again, when the network comes back and when live updates stop. If home doesn't answer but the Tailscale address does, the same screen opens at the Tailscale address.
- **Opened at the Tailscale address**: it stays there. It can't check the http home address from an https page, and doesn't need to: at home, Tailscale connects phone and server directly over the home network, so it is about as fast.
- **Opened at any other address**, such as `localhost` or an address not saved in settings: nothing switches.

So the installed app, on the Tailscale address, works everywhere. The home address is for a browser on a computer at home without Tailscale.

The server lets its two addresses read each other's `/api/health`, and nothing more, so a page at one can check the other. Settings and sign-in kept in the browser belong to one address, so a move to the other starts without them.

## Security

Without an admin token, every device on your tailnet can use ArrHub. If you share the server with other people's tailnets, or tag it for wider access, set `ARRHUB_ADMIN_TOKEN` as in [README.md](README.md).
