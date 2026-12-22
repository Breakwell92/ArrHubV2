# Letting family in without Tailscale

Family can open ArrHub at a web address of your own, such as `https://arrhub.example.com`, and sign in with the name and password they chose from your invite. ArrHub stays on your server at home. You need a domain name, and a router that can forward a port.

## What is opened, and what isn't

One port on the router leads to one program, Caddy, which passes everything to one place: ArrHub's family entrance.

| Layer                          | What it does                                                                                                                                                                                                                                                                 |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Router                         | Forwards port 443, and nothing else                                                                                                                                                                                                                                          |
| Caddy, in a service of its own | Does the https. Its settings name one destination, only root can change them, and it can't see your files                                                                                                                                                                    |
| Firewall rule for Caddy's user | The kernel refuses it every other address on this computer and at home, such as qBittorrent, Plex, the router or ArrHub's own main port                                                                                                                                      |
| ArrHub's family entrance       | Always asks for sign-in, whatever the main port does. Members can watch, add, search for, download and delete titles, and send feedback. Settings and the rest answer "not found" unless a person signed in as an admin asks. It takes no admin token, and has no MCP at all |

Anyone who gets a password can delete titles and their files from anywhere, and an admin's opens the settings too. So give everyone a long one that is used nowhere else, make everyone but yourself a member, and keep a backup of what you can't replace. Wrong passwords and invites are slowed down after a few tries, for each address and each name.

## 1. Check that your broadband allows it

Look up your router's WAN or internet address on its status page, and compare it with what a "what is my IP" site says. If they differ, or it starts with `100.64` to `100.127`, your provider shares one address between homes and nothing can come in. Ask them for a public address, or put a small rented server in front.

## 2. Point a name at home

**With a free DuckDNS name.** Pick a name at [duckdns.org](https://www.duckdns.org), then run this from `/opt/arrhub`. It asks for the token from that page without showing it, and tells DuckDNS your address every 5 minutes:

```sh
./duckdns.sh --name arrhub-example --dry-run   # shows what it would write
sudo ./duckdns.sh --name arrhub-example
```

It prints the address it set. That must be the one from step 1. If the server uses a VPN it may be the VPN's, and family would never reach you. Leave DuckDNS's IPv6 box empty. DuckDNS is free and is sometimes down, and while it is, new visits may fail.

**With a domain of your own.** Add an **A** record for the name, with your home's public address. If that address changes now and then, use your router's or DNS provider's dynamic DNS.

Either way the name shows up in public certificate logs, and it gives away your home's internet address. So don't put a family name in it.

## 3. Install Caddy

Ubuntu's own package can be too old, so use [Caddy's](https://caddyserver.com/docs/install). Mask its standard service first, so that it never starts: ArrHub runs Caddy in a service of its own. Skip that line if you already use Caddy for something else.

```sh
sudo systemctl mask caddy
```

Then follow the Debian and Ubuntu steps on that page, and check that `caddy version` says 2.10 or newer.

## 4. Open the entrance

Back up first, under **Settings > Backup and restore**. Then, from `/opt/arrhub`:

```sh
./family.sh --domain arrhub.example.com --dry-run   # shows what it would write
sudo ./family.sh --domain arrhub.example.com
```

It starts Caddy only after it has checked that the entrance refuses what it should. Nothing is reachable from outside yet.

## 5. Forward the port

**This step opens the server to the internet. Everything before it can be done without that.**

First give the server a fixed address at home, or the forward will point at something else one day. `ip -4 route get 1.1.1.1` shows its address after `src` and its network card after `dev`, and `ip link show <card>` shows the card's MAC address after `link/ether`. In the router's DHCP or LAN settings, reserve that address for that MAC.

On the router, forward **TCP 443** to this server's port **8443**. Forward nothing else, never 4848, and leave UPnP off if you can. If the server has a firewall, such as ufw, let 8443 in: `sudo ufw allow 8443/tcp`.

Caddy then gets its certificate through that same port. Port 80 stays closed. It has been trying since step 4 and waits longer after each failure, so make it try now, and look for `certificate obtained successfully`:

```sh
sudo systemctl restart arrhub-family
journalctl -u arrhub-family -f
```

## 6. Check from outside

With a phone on mobile data, Tailscale off:

- `https://arrhub.example.com` shows the sign-in screen.
- `https://arrhub.example.com/api/settings` says not found, on a phone that isn't signed in.
- `http://<your public address>:4848` and `https://<your public address>` don't open.

At home, on your own Wi-Fi, the address may not open even though it works everywhere else. Some routers can't lead you back in to your own address (look for "NAT loopback" or "hairpin NAT" in its settings).

Then save the address in **Settings > Remote access > Family address**. Invites point there from then on.

## Close it

Remove the port forward on the router, then:

```sh
sudo /opt/arrhub/family.sh --remove
sudo /opt/arrhub/duckdns.sh --remove   # if you used DuckDNS
```

ArrHub, its library and everyone's accounts stay as they are.
