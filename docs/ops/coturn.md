# coturn for Circlo calls

Circlo's calls are peer-to-peer WebRTC: audio and video go straight between the two phones. The server only rings and
passes signals. Most calls connect directly. About 15–25% can't, for example on strict mobile carriers or office
Wi-Fi. Those calls need a **TURN relay**, and this page sets one up: coturn on the existing Ubuntu 24.04 VPS, without
Docker, next to nginx.

Every name below is a placeholder. Use your own domain in place of `turn.example.com`, your VPS's public address in
place of `203.0.113.10`, and your own secret. **This repository is public: never commit the real values.**

What it costs: STUN is a few bytes per call. A relayed audio call uses about 50–100 kbit/s each way and a relayed video
call about 1.5 Mbit/s, and only while the call lasts. coturn itself uses a few MB of memory.

## 1. DNS

Add an `A` record `turn.example.com → 203.0.113.10`, and an `AAAA` record too if the VPS has IPv6. Wait until
`dig +short turn.example.com` answers with the address before you go on: Let's Encrypt needs it.

## 2. Install coturn

```sh
sudo apt update
sudo apt install coturn
turnserver --version
# It starts with an empty config; keep it stopped until step 4 (ufw still blocks its ports meanwhile).
sudo systemctl stop coturn
```

Ubuntu 24.04's package is **coturn 4.6.1**. Pick one of two options:

- **Keep 4.6.1 (simplest).** It is affected by CVE-2026-27624, which lets a client reach the server's own or private
  addresses through IPv4-mapped IPv6 peers. The config below closes that hole: it denies
  `::ffff:0.0.0.0-::ffff:255.255.255.255` as a peer. Keep that line.
- **Run the current release (better, 4.19.x at the time of writing).** Keep the apt package for its `turnserver`
  user, its systemd unit and `/etc/turnserver.conf`, and build the newer binary into `/usr/local`:

  ```sh
  sudo apt install build-essential pkg-config libssl-dev libevent-dev libsystemd-dev
  # Download the release tarball from https://github.com/coturn/coturn/releases and check its checksum, then:
  tar xf coturn-4.19.*.tar.gz && cd coturn-4.19.*
  ./configure --prefix=/usr/local
  make -j"$(nproc)"
  sudo make install
  /usr/local/bin/turnserver --version
  ```

  Then point the service at the new binary. Run `systemctl cat coturn` and copy its `ExecStart=` line. Run
  `sudo systemctl edit coturn` and add the same line with only the path changed:

  ```ini
  [Service]
  ExecStart=
  ExecStart=/usr/local/bin/turnserver -c /etc/turnserver.conf --pidfile=
  ```

  The first, empty `ExecStart=` clears the package's line. The package's unit is `Type=notify`, so the build needs
  `libsystemd-dev`, which the command above installs. Repeat these steps for each new coturn release. Keep the
  IPv4-mapped `denied-peer-ip` line anyway, since it costs nothing.

On older packages, the service only starts when `/etc/default/coturn` contains `TURNSERVER_ENABLED=1`. Uncomment or add
that line if the file exists. Ubuntu 24.04's unit doesn't need it, and the line does no harm.

## 3. Certificate (TURN over TLS on 5349)

coturn has to be installed first (step 2): the hook below uses its `turnserver` group.

Let's Encrypt checks the name over plain HTTP on port 80, which nginx owns. Give nginx a small site for the `turn.`
name that only answers those checks. Create `/etc/nginx/sites-available/turn.example.com`:

```nginx
# Only for Let's Encrypt's checks for turn.example.com; coturn serves the name itself on 3478 and 5349.
server {
    listen 80;
    listen [::]:80;
    server_name turn.example.com;
    location /.well-known/acme-challenge/ { root /var/www/letsencrypt; }
    location / { return 404; }
}
```

```sh
sudo mkdir -p /var/www/letsencrypt
sudo ln -s /etc/nginx/sites-available/turn.example.com /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot certonly --webroot -w /var/www/letsencrypt -d turn.example.com
```

Renewals use the same webroot by themselves (`systemctl list-timers | grep certbot` shows the timer).

coturn runs as the `turnserver` user, which can't read `/etc/letsencrypt/live/…`. Instead of loosening permissions
there, a deploy hook copies the certificate where coturn can read it and restarts coturn after each renewal. Create
`/etc/letsencrypt/renewal-hooks/deploy/coturn.sh`:

```sh
#!/bin/sh
# Copies the turn.example.com certificate for coturn (user turnserver) and restarts it.
set -e
case "$RENEWED_LINEAGE" in
  */turn.example.com) ;;
  *) exit 0 ;;
esac
install -d -m 0750 -o root -g turnserver /etc/coturn/certs
install -m 0640 -o root -g turnserver "$RENEWED_LINEAGE/fullchain.pem" /etc/coturn/certs/fullchain.pem
install -m 0640 -o root -g turnserver "$RENEWED_LINEAGE/privkey.pem" /etc/coturn/certs/privkey.pem
systemctl restart coturn
```

Then make it executable and run it once by hand:

```sh
sudo chmod 755 /etc/letsencrypt/renewal-hooks/deploy/coturn.sh
sudo RENEWED_LINEAGE=/etc/letsencrypt/live/turn.example.com /etc/letsencrypt/renewal-hooks/deploy/coturn.sh
```

A restart drops calls that are being relayed at that moment. That happens about every 60 days, and the apps can call
again.

## 4. `/etc/turnserver.conf`

Generate the shared secret once with `openssl rand -hex 32`. The same value goes into Circlo's
`CIRCLO_CALLS_TURN_SECRET` (step 6).

```ini
# Circlo's TURN server. Short-lived credentials from the Circlo server (TURN REST API): the username is
# "<expiry unix time>:<random>", the password base64(HMAC-SHA1(static-auth-secret, username)).
use-auth-secret
static-auth-secret=change-me
realm=turn.example.com

# Ports: STUN/TURN on 3478 (UDP and TCP), TURN over TLS on 5349, relayed media on 49160-49999 UDP.
listening-port=3478
tls-listening-port=5349
min-port=49160
max-port=49999
# The VPS's public IPv4. A Hetzner Cloud server has it on its own interface, so this is optional there; it's needed
# behind NAT.
external-ip=203.0.113.10

cert=/etc/coturn/certs/fullchain.pem
pkey=/etc/coturn/certs/privkey.pem
no-tlsv1
no-tlsv1_1

fingerprint
# No telnet admin console.
no-cli
# Relay UDP only (clients can still reach coturn over TCP or TLS); no TCP relays to arbitrary hosts.
no-tcp-relay
# Fewer ways to use the server as a traffic amplifier.
no-rfc5780
no-stun-backward-compatibility
response-origin-only-with-rfc5780

# Limits: allocations per username (each call gets a fresh username) and in total.
user-quota=12
total-quota=1200
# Optional cap per session in bytes per second (a video call needs about 200 KB/s):
# max-bps=400000

# Never relay to this machine or private networks: stops TURN being used to reach nginx, MariaDB, MinIO or anything
# else inside.
no-multicast-peers
denied-peer-ip=0.0.0.0-0.255.255.255
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=100.64.0.0-100.127.255.255
denied-peer-ip=127.0.0.0-127.255.255.255
denied-peer-ip=169.254.0.0-169.254.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.168.0.0-192.168.255.255
# IPv4-mapped IPv6 (CVE-2026-27624 on coturn 4.6.1): keep this even on newer versions.
denied-peer-ip=::ffff:0.0.0.0-::ffff:255.255.255.255
denied-peer-ip=fc00::-fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff
denied-peer-ip=fe80::-febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff

# No logs: nothing about who called whom, or from which address.
no-stdout-log
log-file=/dev/null
simple-log
```

Leave out `syslog`, `verbose` and `Verbose`, and don't add `allowed-peer-ip`, which isn't needed. The file holds the
secret, so restrict it:

```sh
sudo chown root:turnserver /etc/turnserver.conf
sudo chmod 640 /etc/turnserver.conf
sudo systemctl enable --now coturn
sudo systemctl restart coturn
systemctl status coturn
```

Check that nothing is logged. `journalctl -u coturn --since today` should show only systemd's own "Started" and
"Stopped" lines, and `ls /var/log | grep -i turn` should show nothing.

## 5. Firewall

Open the following ports in **both** the Hetzner Cloud firewall (Console → Firewalls → the VPS's firewall → Inbound
rules) and `ufw`:

| Port | Protocol | What |
|---|---|---|
| 3478 | UDP | STUN and TURN |
| 3478 | TCP | TURN over TCP |
| 5349 | TCP | TURN over TLS |
| 49160–49999 | UDP | relayed media |

```sh
sudo ufw allow 3478/udp
sudo ufw allow 3478/tcp
sudo ufw allow 5349/tcp
sudo ufw allow 49160:49999/udp
sudo ufw status
```

## 6. Circlo server

Add these to the server's environment (its git-ignored `.env` or the service's environment file), then restart it:

```sh
CIRCLO_CALLS_ENABLED=true
CIRCLO_CALLS_TURN_URLS=stun:turn.example.com:3478,turn:turn.example.com:3478?transport=udp,turn:turn.example.com:3478?transport=tcp,turns:turn.example.com:5349?transport=tcp
CIRCLO_CALLS_TURN_SECRET=<the same secret as static-auth-secret>
```

`GET /v1/calls/config` then answers `{"enabled": true}`. During a call the apps get `iceServers` with a fresh username
and credential, valid for 5 hours. The username is never a user id.

## 7. Test it

Make a credential by hand, the way the Circlo server does:

```sh
secret='<the static-auth-secret>'
user="$(( $(date +%s) + 3600 )):test"
pass="$(printf '%s' "$user" | openssl dgst -sha1 -hmac "$secret" -binary | base64)"
echo "$user"; echo "$pass"
```

1. Open https://webrtc.github.io/samples/src/content/peerconnection/trickle-ice/ in a browser.
2. Remove the default server and add `turn:turn.example.com:3478?transport=udp` with the username and password from
   above.
3. Click **Gather candidates**. A `relay` candidate means TURN works. Only `host` or `srflx` candidates, or error 701,
   mean coturn can't be reached: check the firewall, DNS and `systemctl status coturn`.
4. Repeat with `turns:turn.example.com:5349?transport=tcp` (TLS) and `turn:turn.example.com:3478?transport=tcp`.

Finally, make a call between a phone on mobile data and a phone on Wi-Fi.

## 8. Optional: TURN over TLS on 443, beside nginx

Some networks only let HTTPS out, and they block 3478 and 5349. To reach TURN there, port 443 has to carry TURN over
TLS as well as the website. nginx can sort incoming TLS connections by the name they ask for (SNI) **without
decrypting them**: connections for `turn.example.com` go to coturn and everything else goes to the HTTPS server, which
moves to `127.0.0.1:8443`.

**This is optional and riskier.** It changes how every HTTPS request reaches nginx, so a mistake takes the website and
the API down. Do it at a quiet time, keep a copy of the old config, and run `sudo nginx -t` before every reload.

1. The `stream` module: `nginx -V 2>&1 | grep -o with-stream` should print `with-stream`. If it doesn't, run
   `sudo apt install libnginx-mod-stream`.
2. Add a `stream {}` block at the **top level** of `/etc/nginx/nginx.conf`, outside `http {}`. Files in
   `sites-enabled` are included inside `http {}`, so the block can't go there:

   ```nginx
   stream {
       map $ssl_preread_server_name $circlo_tls_upstream {
           turn.example.com  127.0.0.1:5350;
           default           127.0.0.1:8443;
       }

       # Port 443: reads only the TLS name, then passes the connection on, still encrypted, with a PROXY protocol
       # header carrying the client's address (so the website still sees real addresses for its rate limits).
       server {
           listen 443;
           listen [::]:443;
           ssl_preread on;
           proxy_pass $circlo_tls_upstream;
           proxy_protocol on;
       }

       # coturn doesn't understand the PROXY header: this hop drops it and passes the TLS stream to coturn.
       server {
           listen 127.0.0.1:5350 proxy_protocol;
           proxy_pass 127.0.0.1:5349;
       }
   }
   ```

3. In each HTTPS `server {}` in `sites-enabled`, replace `listen 443 ssl;` and `listen [::]:443 ssl;` with:

   ```nginx
   listen 127.0.0.1:8443 ssl proxy_protocol;
   set_real_ip_from 127.0.0.1;
   real_ip_header proxy_protocol;
   ```

   Where nginx passes the client's address to the Circlo server, use `$proxy_protocol_addr`, for example
   `proxy_set_header X-Forwarded-For $proxy_protocol_addr;`. Without that, every request looks as if it comes from
   127.0.0.1, and per-address rate limits would treat all users as one client. Port 80 and HTTP/3 (QUIC, UDP 443)
   don't change.

4. Run `sudo nginx -t && sudo systemctl reload nginx`, then check that the website and the API still work.
5. Add `turns:turn.example.com:443?transport=tcp` to the end of `CIRCLO_CALLS_TURN_URLS` and restart the Circlo
   server. Test it with the trickle-ICE page as in step 7.

To undo: remove the `stream {}` block, put back `listen 443 ssl;` (and `[::]:443`), remove the PROXY-protocol lines,
reload nginx, and remove the `:443` URL from `CIRCLO_CALLS_TURN_URLS`.
