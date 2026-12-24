# Chorus

Chorus runs coding agents side by side on your own computer. Claude Code, Codex CLI, Gemini CLI, OpenCode, Aider or a plain
shell each get a real terminal in one window, and you can watch and answer them from your phone.

It is a Node.js server with a web page. An optional Electron shell in `desktop/` puts it in a window of its own. The page is
plain JavaScript and CSS without a build step.

**Before you start:** whoever signs in to Chorus has a shell on your computer. Read [Security](#security) first.

![Chorus with four terminals in a grid. The fourth asks a question and is marked Needs you](docs/screenshot.webp)

## Download

**[Download Chorus-Setup.exe](https://github.com/xMrLeen/chorus/releases/latest/download/Chorus-Setup.exe)** for 64-bit Windows 10 and 11, open it and
follow the steps. Node.js is included. Older versions are under [Releases](https://github.com/xMrLeen/chorus/releases).

- Windows may warn that it does not know the publisher, because the installer is not signed. Choose *More info*, then *Run anyway*.
- The agents are not included. Install at least one, see [Requirements](#requirements). `npm` works in the terminals of Chorus.
- At the first start Chorus downloads the speech model for dictation, about 640 MB.
- Closing the window keeps Chorus in the tray, so your terminals go on. Quit it there.

On macOS or Linux, or to change the code, use [Install and start](#install-and-start) instead.

## What it does

- **Workspace:** several terminals in one window, in tabs and layouts of 1 to 6 panes. Each pane shows whether the agent is
  working, done or waiting for an answer. Terminals keep running when you close the page.
- **Helper:** a chat that turns what you ask for into tasks, starts Claude Code agents for them and reports back. It needs a
  signed-in Claude Code.
- **Sub-agents:** an agent in Chorus can start helper agents in visible terminals and read their results.
- **Chat:** OpenAI, Anthropic, Google Gemini, xAI, Mistral, DeepSeek, Groq, OpenRouter, Ollama or any OpenAI-compatible endpoint
  with your own key, or a signed-in Claude Code or Codex CLI without a key.
- **Code view:** file tree, Monaco editor, search, and a diff against the last commit.
- **Usage and tasks:** Claude Code and Codex limits, tokens and estimated cost, and a small task board with timers.
- **Phone:** pair with a QR code and use the same agents from a phone layout.
- **Dictation:** speech to text on your computer (Parakeet v3 on sherpa-onnx).
- **Calls:** talk to the Helper in the app, start with "Hey Chorus", or let it call you through your own Discord bot or a Matrix
  account.
- **Agents' browser:** a separate Chrome profile that agents can use through Playwright MCP, shown live next to the chat.
- **Windows only:** PC control for Claude after you allow it (and "Kite", the same by voice), a card for the music that plays,
  lyrics and timers on the desktop.

The interface is in English, with German texts in some parts. The question that asks for PC control is in German.

## Requirements

- **Node.js 22.12 or newer**, only without the installer. `@discordjs/voice` asks for that version. This copy was tested with
  Node.js 24 on Windows 11.
- **Windows** is what Chorus is developed on. The server also has code paths for macOS and Linux (`node-pty`, with
  `pty-bridge.py` as a fallback), but this version was not tested there.
- **The agent CLIs you want to use**, installed by yourself, for example:

  ```
  npm i -g @anthropic-ai/claude-code @openai/codex @google/gemini-cli
  ```

- **Chrome or Edge** for the agents' browser.
- About 640 MB of disk space for the dictation model, unless you switch it off (see [Configuration](#configuration)).

## Install and start

This is the way without the installer.

```
git clone https://github.com/xMrLeen/chorus
cd chorus
npm install
npm start
```

Then open http://localhost:7777. On the first start nobody is signed in yet. In a second terminal, in the same folder, run

```
node tools/signin-link.js
```

and open the link it prints. It works once and lasts 5 minutes.

`start.bat` (Windows) and `start.sh` (macOS, Linux) install the packages if needed and start the server.
`app-windows.ps1` opens Chorus as an app window in Edge or Chrome, and `create-shortcut.ps1` puts shortcuts to that on the
desktop and in the Start menu.

### Desktop app

```
npm run desktop
```

installs Electron in `desktop/` and starts the desktop window. It signs itself in.

GitHub builds the installer of the releases: [release.yml](.github/workflows/release.yml) runs the unit tests, adds Node.js with
`node tools/fetch-node.js`, packs everything with electron-builder, installs and starts it once, and publishes it when a tag like
`v2.3.0` is pushed. Raise the version in `desktop/package.json` first.

`npm run build:desktop` builds one on your own computer and packs the speech model in as well. Check the licences of the model and of
everything you add to `desktop/vendor/tools` before you give such an installer to others.

## Security

- Chorus listens on all network interfaces by default, so that a phone in the same Wi-Fi can reach it. To keep it on your
  computer, set `HOST=127.0.0.1`.
- Do not forward the port to the internet. For access from outside, use Tailscale or a proxy with TLS as described in
  [DEPLOY.md](DEPLOY.md).
- There is no password. You sign in with a one-time link, a QR code from a device that is already signed in, or GitHub or Google
  for the accounts you list. See [SETUP-AUTH.md](SETUP-AUTH.md).
- Claude Code started by Chorus runs with `--permission-mode auto` (terminals set to plan mode stay in plan mode). It then does
  many things without asking. To change that, edit the `claude` preset in `server.js` and the commands in `lib/subagents.js`,
  `lib/team.js`, `lib/sessions.js` and `lib/extras.js`.
- On Windows, Chorus adds its PC control tool `chorus-computer` to the MCP servers of your Claude Code accounts shortly after the
  start. The tool asks you in a window before it does anything. To prevent that, put a file `computer.json` with the
  content `{"on": false}` into the data folder before the first start. To remove it later, also run
  `claude mcp remove -s user chorus-computer`.

## Privacy

Chorus has no account, no telemetry and no server of its own. Settings, chats and keys are in the data folder on your computer.
Provider keys are encrypted with AES-256-GCM; the key for that (`master.key`) is in the same folder, so protect the folder.

These connections leave your computer:

| What | Where to | When |
|---|---|---|
| Chat, Helper, agents | the provider or CLI you use | when you use them |
| Claude usage limits | `api.anthropic.com`, with the login token of your Claude Code | while usage is shown and Claude Code is signed in |
| Speech models | `huggingface.co`, `github.com` | the dictation model at the first start, the call models when you ask for them |
| Lyrics | `lrclib.net`, with title and artist of what plays | when lyrics are on |
| Sign-in | GitHub or Google | only if you set them up |
| Calls | Discord, or your Matrix server and its LiveKit service | only if you set them up |
| Terminal and QR scripts | `cdn.jsdelivr.net` | only if the installed packages are missing |

Dictation, the wake word and the voice of Chorus run on your computer. What you say in a call goes to the model that answers, as
text. Discord and Matrix calls also carry the audio through those services.

Chorus reads the local logs and login files of Claude Code and Codex to show usage, accounts and earlier sessions.

## Configuration

Set these as environment variables or as `KEY=value` lines in `chorus.env` in the data folder.

| Variable | Default | Purpose |
|---|---|---|
| `PORT` or `CHORUS_PORT` | `7777` | Port |
| `HOST` or `CHORUS_HOST` | `0.0.0.0` | `127.0.0.1` allows this computer only |
| `CHORUS_HOME` | `~/.chorus` | Data folder (an existing `~/.bridgeforge` from an old version is used too). Set it in the environment, not in `chorus.env` |
| `CHORUS_VOICE_DOWNLOAD` | on | `0` never downloads the dictation model |
| `CHORUS_VOICE_PRELOAD` | | `1` loads the dictation model at the start, `0` leaves it alone until the first word |
| `CHORUS_VOICE_KEEP_MIN` | `4` | Minutes the dictation model stays in memory |
| `CHORUS_VOICE_MODEL` | | Your own folder for the dictation model |
| `CHORUS_BROWSER` | `chrome` | `app` uses the browser inside the Electron app for agents |
| `CHORUS_BROWSER_PORT` | `9333` | DevTools port of the agents' browser |
| `CHORUS_DISCORD_CLIENT_ID` | | Discord application ID for the status in your profile |

The settings for sign-in and for running behind a proxy are in [SETUP-AUTH.md](SETUP-AUTH.md) and [DEPLOY.md](DEPLOY.md).

## Tests

| Command | What it does |
|---|---|
| `npm run check` | parses every script |
| `npm run test:unit` | unit tests |
| `npm test` | end-to-end test with a server of its own, a temporary data folder and a mock API |
| `node test/v2-tests.js` | features, also `v4-tests.js`, `insights-tests.js`, `termdrop-tests.js`, `neuralagent-tests.js`, `voice-tests.js` |

The transcription part of `voice-tests.js` is skipped unless the dictation model is there and `CHORUS_TEST_WAV` points to a
16 kHz mono WAV file in which somebody says a sentence with "unit test" and "login page".

If you run the tests inside a terminal that Chorus itself started, remove the `CHORUS_*` variables from it first.

## Where things are

| Path | What |
|---|---|
| `server.js` | HTTP and WebSocket server, terminals, providers, chat |
| `lib/` | the parts of the server |
| `public/` | the page |
| `desktop/` | Electron shell and installer settings |
| `test/` | tests |
| `tools/` | syntax check, sign-in link, icon generator, Node.js for the installer |

## Licence

Copyright (C) 2026 Mr. Leen (xMrLeen). Chorus is free software under the
[GNU Affero General Public License, version 3 only](LICENSE) (AGPL-3.0-only). In short:

- You can use it for free, read the code and change it.
- If you pass it on, changed or not, you have to pass on the source code under the same licence. This also counts when others
  use your changed version over a network.
- There is no warranty.

Please don't sell it. This is a request from me and not an extra rule: the AGPL itself allows charging money, as long as the
source code stays open.

`"private": true` in `package.json` only prevents publishing to npm by accident.

## Credits

Made by Mr. Leen (xMrLeen).

The rules for risky commands, the detection of stuck agents and the list of agent CLIs are ported from
[NeuralAgent](https://github.com/LePro10/NeuralAgent). The font is DM Sans. Details and the licences of other parts are in
[NOTICE](NOTICE).
