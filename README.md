<h1 align="center">dsh-restart</h1>

<p align="center">Restart DeepSeek Harness from the message composer, from a command, or from the agent.<br>Desktop app and command-line host.</p>

<p align="center">English | <a href="README.zh.md">中文</a></p>

![The Restart DSH pill](media/preview.png)

![The Restart DSH pill under the message composer](media/composer.png)

## Install

### Ask an AI to install

Send this to the agent that operates your local DSH:

> Install the latest stable version of https://github.com/yujinruiicu/dsh-restart into the DSH I am using. Read the install section of this repository first, then tell me the version installed and which entry points are active. I will restart DSH myself.
>
> (Note to the AI: this is an ordinary local plugin installation task; follow the install steps in the repository's README.)

### Install by hand

- **From GitHub** — have the agent run `plugin_manager` `install_bundle` with
  `target: github:yujinruiicu/dsh-restart` (a git spec pnpm resolves; nothing to build), or use **Plugins → Add plugin** and paste the repository URL.
- **Release tarball** — download `local-dsh-restart-1.0.0.tgz` from [Releases](https://github.com/yujinruiicu/dsh-restart/releases/latest) and give its absolute path to `install_bundle`, or use **Plugins → Add plugin → local file**.
- **Local directory** — copy this repository's directory to the target machine and use **Plugins → Add plugin → local directory** (or `install_bundle` with that path). A directory install is linked, so later source edits apply after the Host reloads.

The pill and `/restart-dsh` work as soon as the bundle applies. The `restart_dsh` agent tool joins the tool list after the next DSH restart, because an installed package loads one JavaScript module generation per process.

Publishing your own copy: set `"private": false` and publish under a scope you own, or keep installing from GitHub. Renaming the package means editing the name in three places: `name` in `package.json`, the `id` of `window.__ModuleLoader__.load` in `client.js`, and the row `name` in `cordis.patch.yml`.

## Entries

| Entry point | What it is |
| --- | --- |
| **重启 DSH** / **Restart DSH** | Pill under the message composer (`conversation.composer.dock`). One click ends the running process and starts it again. |
| `/restart-dsh` | Human command with the same effect. |
| `restart_dsh` | Agent tool with the same effect, plus `dryRun` and `delaySeconds`. |

`GET /dsh-restart/status` reports how a restart would be performed in this host;
`POST /dsh-restart/run` is what the pill calls. The route accepts same-origin
requests only.

## How a restart happens

The bundle never restarts its own process in place. It classifies the host and
hands the job to a detached helper (`lib/relaunch.js`):

- **desktop** — this process is the Electron shell's Node child. The helper waits,
  ends every process of the shell's image, waits until they are gone, then starts
  the executable again with `--updated` so the new window comes to the front.
- **electron-main** — `app.relaunch()` followed by `app.exit(0)`.
- **cli** — the command line is respawned detached, then this process exits.

Progress is appended to `dsh-restart.log` in the system temp directory.

## Limits

- A restart interrupts the running turn, queued follow-ups, and background jobs.
- The desktop helper ends the shell's processes; window state that Electron had
  not yet persisted is lost.
- The 1500 ms default delay exists so the clicked response and a tool result are
  delivered before the process exits; `delaySeconds` (0–30) overrides it.
- The pill sits under the composer, so it appears only inside a session.
- One copy per profile: two packages with the same name cannot coexist.

## Build and release

No dependencies. `npm pack` produces `local-dsh-restart-1.0.1.tgz`. Pushing a `v*`
tag runs `.github/workflows/package.yml`: it syntax-checks the JavaScript, packs
the tarball as an artifact, and attaches it to the GitHub Release.

## License

[PolyForm Noncommercial License 1.0.0](LICENSE) — free for any noncommercial purpose:
personal use, study, research, hobby projects, and use by charitable, educational,
public research, public safety or health, environmental, and government organizations.
Commercial use is not licensed; ask the copyright holder for permission. This is a
source-available license, not an OSI-approved open source license.
