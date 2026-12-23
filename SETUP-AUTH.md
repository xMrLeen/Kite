# Sign-in setup (GitHub / Google, no passwords)

Chorus has no password. You sign in with GitHub or Google, and only the accounts on the
allow-list get in. Anyone who signs in gets the terminals, so keep that list short.

How you can sign in:

| Way | Where | Needs |
|---|---|---|
| **Sign in with GitHub / Google** | any browser, phone, remote | an OAuth app (below) and `CHORUS_ALLOWED_USERS` |
| **Desktop app** | the PC Chorus runs on | nothing: it signs itself in with the local key `<data dir>/local-signin.key` |
| **One-time link** | the machine Chorus runs on (also over SSH) | `node tools/signin-link.js` gives a link that works once and lasts 5 minutes |
| **QR pairing** | phone on the same network | Settings → Remote on a device that is already signed in |

The local key only works on a direct loopback request. Through a proxy or tunnel it is refused.
Set `CHORUS_LOCAL_SIGNIN=0` to switch it off.

## 1. Pick the public address

`CHORUS_PUBLIC_URL` is the address you open Chorus at, for example `https://chorus.example.com`.
The callback URLs are built from it. Without it they point to `http://localhost:7777`.

| Provider | Callback URL to register |
|---|---|
| GitHub | `<CHORUS_PUBLIC_URL>/auth/github/callback` |
| Google | `<CHORUS_PUBLIC_URL>/auth/google/callback` |

Chorus prints the callback base when it starts (`Sign-in: ... callbacks at ...`).

## 2. GitHub

1. github.com → Settings → Developer settings → **OAuth Apps** → New OAuth App.
2. Homepage URL: your `CHORUS_PUBLIC_URL`. Authorization callback URL: `https://chorus.example.com/auth/github/callback`.
3. Copy the Client ID. Generate a client secret and copy it.
4. A GitHub OAuth app has only one callback URL. To sign in on both `localhost` and the public address, create a second app.

Chorus asks for `read:user user:email`. It reads only your login, your numeric ID and your verified emails.

## 3. Google

1. console.cloud.google.com → APIs & Services → **OAuth consent screen**: set it to External and leave it in *Testing*. Add your own Google account as a test user. Nobody else can then sign in at Google's end either.
2. Credentials → Create credentials → **OAuth client ID** → Web application.
3. Authorized redirect URIs: `https://chorus.example.com/auth/google/callback`. You can also add `http://localhost:7777/auth/google/callback`.
4. Copy the Client ID and the Client secret.

Chorus asks for `openid email profile`. Only a **verified** email counts.

## 4. Environment variables

Put these in the environment, or in `<data dir>/chorus.env` (`~/.chorus/chorus.env`). That file uses `KEY=value` lines and must be `chmod 600` on Linux. The real environment wins.

```ini
CHORUS_PUBLIC_URL=https://chorus.example.com
GITHUB_CLIENT_ID=Ov23li...
GITHUB_CLIENT_SECRET=...
GOOGLE_CLIENT_ID=1234-abc.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=GOCSPX-...
# who may get in (comma separated):
CHORUS_ALLOWED_USERS=you@example.com, github:yourlogin
```

Allow-list entries:

| Entry | Matches |
|---|---|
| `you@example.com` | a verified email at GitHub or Google |
| `google:you@gmail.com` | that verified Google email only |
| `github:yourlogin` (or just `yourlogin`) | that GitHub login |
| `github:12345678` | that GitHub account ID, which still matches after a rename (`https://api.github.com/users/<login>` → `id`) |

An empty list means nobody gets in through OAuth. Chorus fails closed and warns at startup.

Restart Chorus after you change any of these.

## What the server does

- Authorization code flow with `state` (single use, 10 minutes, tied to the browser by an HttpOnly cookie) and **PKCE S256**. Google also gets an OIDC `nonce`, and the ID token's `iss`, `aud`, `exp` and `nonce` are checked.
- Session: 256-bit random token, stored only as a SHA-256 hash in `config.json`. The cookie is `bf_session` with `HttpOnly; SameSite=Strict; Path=/`, plus `Secure` over https. It expires after 30 days without use (`CHORUS_SESSION_DAYS`).
- Logout ends the session on the server. Settings → Devices removes any single device. Settings → Sign-in → "Sign out all other devices" ends every session except the current one.
- A password from an older version is removed from `config.json` on the first start. Sessions that were already signed in stay valid. Remove them in Settings → Devices if you want.
