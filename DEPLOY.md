# Hosting Kite on a Raspberry Pi

Kite gives whoever signs in a shell on the machine. Treat it like SSH: only expose it with TLS,
an allow-list of accounts (SETUP-AUTH.md), and ideally a second lock in front (Cloudflare Access or Tailscale).

## Settings

| Variable | Default | Purpose |
|---|---|---|
| `KITE_HOST` / `HOST` | `0.0.0.0` | Address to listen on. **Use `127.0.0.1` behind a tunnel or proxy.** |
| `KITE_PORT` / `PORT` | `7777` | Port |
| `KITE_PUBLIC_URL` | (none) | The https address people open. OAuth callbacks, the allowed origin and pairing links come from it. |
| `KITE_TRUST_PROXY` | off | `1` trusts a proxy on this machine (cloudflared, Caddy, nginx). Or give a list of proxy IPs. The client IP and `https` are then read from `CF-Connecting-IP` / `X-Forwarded-For` / `X-Forwarded-Proto`. |
| `KITE_CORS_ORIGINS` | (none) | Other origins that may call the API with cookies. Leave this empty. |
| `KITE_LOCAL_SIGNIN` | on | `0` disables the local key (desktop app, `tools/signin-link.js`). |
| `KITE_SESSION_DAYS` | `30` | Idle lifetime of a session |
| `KITE_HOME` | `~/.kite` | Data folder (config, encrypted keys, `kite.env`) |
| `GITHUB_*`, `GOOGLE_*`, `KITE_ALLOWED_USERS` | | See SETUP-AUTH.md |

What the server does on its own:

- Secure cookies over https, plus `Strict-Transport-Security: max-age=31536000; includeSubDomains`.
- Rate limits per client IP:

  | What | Limit |
  |---|---|
  | Sign-in and pairing | 40 per 10 minutes |
  | API calls that are not signed in | 120 per 10 minutes |
  | API overall | 1200 per minute |

- CSRF protection:
  - The session cookie is `SameSite=Strict`.
  - Every change needs a JSON body, which forces a CORS preflight.
  - The `Origin` / `Sec-Fetch-Site` check refuses requests from foreign sites.
- CORS stays closed.
- WebSockets accept only Kite's own origin.
- `/agent-api` and the local key are refused for anything that came through a proxy.

## Install on the Pi

Use Raspberry Pi OS 64-bit and Node 20 or newer.

```sh
sudo apt install -y git build-essential python3   # node-pty builds natively
sudo useradd -m -s /bin/bash kite
sudo -iu kite
git clone <your repo> ~/kite && cd ~/kite && npm install --omit=dev
mkdir -p ~/.kite && nano ~/.kite/kite.env && chmod 600 ~/.kite/kite.env
```

`~/.kite/kite.env`:

```ini
KITE_HOST=127.0.0.1
KITE_PORT=7777
KITE_PUBLIC_URL=https://kite.example.com
KITE_TRUST_PROXY=1
GITHUB_CLIENT_ID=...
GITHUB_CLIENT_SECRET=...
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
KITE_ALLOWED_USERS=you@example.com, github:yourlogin
```

The Windows-only parts do nothing on Linux:

- media card and per-app volume
- desktop bombs and lyrics
- the Electron shell

### systemd service

`/etc/systemd/system/kite.service`:

```ini
[Unit]
Description=Kite
After=network-online.target
Wants=network-online.target

[Service]
User=kite
WorkingDirectory=/home/kite/kite
ExecStart=/usr/bin/node server.js
Restart=on-failure
RestartSec=3
Environment=NODE_ENV=production
NoNewPrivileges=yes
PrivateTmp=yes
ProtectSystem=full

[Install]
WantedBy=multi-user.target
```

```sh
sudo systemctl daemon-reload && sudo systemctl enable --now kite
journalctl -u kite -f        # shows the sign-in line and the callback URL
```

`ProtectSystem=strict` is not used here because the agents in the terminals need to write in the home folder.

## Option A: Cloudflare Tunnel (recommended, no open port)

```sh
# install cloudflared (pkg.cloudflare.com), then:
cloudflared tunnel login
cloudflared tunnel create kite
cloudflared tunnel route dns kite kite.example.com
```

`~/.cloudflared/config.yml`:

```yaml
tunnel: kite
credentials-file: /home/kite/.cloudflared/<tunnel-id>.json
ingress:
  - hostname: kite.example.com
    service: http://127.0.0.1:7777
  - service: http_status:404
```

```sh
sudo cloudflared service install
```

WebSockets work through the tunnel without extra settings. Cloudflare terminates TLS. In the Cloudflare dashboard:

- SSL/TLS → set **Always Use HTTPS** and **Minimum TLS 1.2**.
- Zero Trust → Access → add an application for `kite.example.com` with a policy that allows only your email. Login methods are GitHub and Google.

## Option B: Tailscale (private, only your devices)

```sh
curl -fsSL https://tailscale.com/install.sh | sh && sudo tailscale up
sudo tailscale serve --bg 7777          # https://<pi>.<tailnet>.ts.net with a real certificate
```

- Set `KITE_PUBLIC_URL=https://<pi>.<tailnet>.ts.net` and `KITE_TRUST_PROXY=1`.
- Register that callback URL at GitHub and Google.
- Only devices in your tailnet can reach Kite at all.

## Option C: your own domain with Caddy (port 443 open)

Caddy gets and renews the certificate itself, and sends `X-Forwarded-For` / `-Proto` and WebSocket upgrades by default.

`/etc/caddy/Caddyfile`:

```
kite.example.com {
    encode gzip
    reverse_proxy 127.0.0.1:7777
}
```

nginx works too:

```nginx
location / {
    proxy_pass http://127.0.0.1:7777;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_read_timeout 1d;
}
```

Open only ports 80 and 443, for example `sudo ufw allow 80,443/tcp && sudo ufw enable`, and keep SSH limited to keys.

## Checklist

- [ ] `KITE_HOST=127.0.0.1`. Kite is not reachable on the LAN or the internet except through the proxy or tunnel.
- [ ] `KITE_PUBLIC_URL` is `https://…` and `KITE_TRUST_PROXY=1`.
- [ ] `KITE_ALLOWED_USERS` lists only you. The Google consent screen is in Testing with only you as test user.
- [ ] `chmod 600 ~/.kite/kite.env ~/.kite/config.json ~/.kite/master.key`.
- [ ] A test sign-in from a foreign account is refused. The log says `refused sign-in`.
- [ ] Optional second lock: Cloudflare Access or Tailscale.
- [ ] `sudo apt upgrade` regularly. Update Kite with `git pull && npm install --omit=dev && sudo systemctl restart kite`.

You can still sign in without OAuth: SSH into the Pi, run `node tools/signin-link.js`, and open the link it prints. It lasts 5 minutes and works once.
