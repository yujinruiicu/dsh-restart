# @local/dsh-restart

Restart DeepSeek Harness from the composer, from a command, or from the agent.

![The Restart DSH pill](media/preview.png)

![The Restart DSH pill under the message composer](media/screenshot-1.png)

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

## Install on another DSH

No dependencies, no build step: the directory is the deliverable.

**A. Copy the directory (easiest).** Copy `dsh-restart/` to the target machine, then
use **Plugins → Add plugin → local directory** there, or have its agent run
`plugin_manager` `install_bundle` with the absolute directory path. A directory
install links the checkout, so later edits apply after the Host reloads.

**B. Tarball.** `npm pack` produces `local-dsh-restart-1.0.0.tgz`; install it with
`plugin_manager` `install_bundle` and that absolute file path. The tarball is copied
into the profile, so the source directory is no longer needed afterwards.

**C. npm registry (team sharing).** Set `"private": false`, publish under a scope you
own, then install by package name. Renaming the package means editing the name in
three places: `name` in `package.json`, the `id` of `window.__ModuleLoader__.load`
in `client.js`, and the row `name` in `cordis.patch.yml`.

**D. GitHub.** Pushing a tag such as `v1.0.0` runs the `package` workflow, which
checks the JavaScript, runs `npm pack`, and attaches `local-dsh-restart-1.0.0.tgz`
to the GitHub Release; download it and install it with method B. Installing
directly from the repository URL (a git dependency spec) is not exercised here —
the released tarball is the tested path.

Caveats:

- The pill and `/restart-dsh` work as soon as the bundle applies; the `restart_dsh`
  tool joins the tool list after the next app restart, because an installed package
  loads one JavaScript module generation per process.
- Host detection covers a desktop Electron child, an in-process Electron main, and a
  plain Node command line. `--updated` only matters on Windows (window raise).
- The pill sits under the composer, so it appears only inside a session.
- One copy per profile: two packages with the same name cannot coexist.

## 安装到别的 DSH

零依赖、零构建，目录本身就是成品。

- **最省事**：把 `dsh-restart` 整个目录拷到目标机器，在那边 **Plugins → Add plugin →
  本地目录** 选它，或让它那边的 agent 用 `plugin_manager` 的 `install_bundle` 传绝对目录路径。
  目录安装是软链接，之后改源码刷新 Host 即可生效。
- **tgz**：`npm pack` 出来的 `local-dsh-restart-1.0.0.tgz` 直接交给 `install_bundle` 安装，
  安装后会复制进 profile，源目录就可以不管了。
- **npm 源（团队共享）**：把 `"private"` 改成 `false`，用自己拥有的 scope 发布，别人按包名安装。
  改包名要同步改三处：`package.json` 的 `name`、`client.js` 里
  `window.__ModuleLoader__.load` 的 `id`、`cordis.patch.yml` 的行 `name`。
- **GitHub**：推一个 `v1.0.0` 这类 tag，GitHub Actions 的 `package` 工作流会校验语法、
  `npm pack`，并把 `local-dsh-restart-1.0.0.tgz` 挂到 Release 上，下载后按方式 B 安装。
  直接用仓库地址装（git 依赖规格）这里没实测，稳妥路径是 Release 里的 tgz。

注意：

- 按钮和 `/restart-dsh` 装完即生效；`restart_dsh` 工具要等目标 App **重启一次**才会进工具列表
  （已安装的包每个进程只加载一代 JS 模块）。
- 宿主识别覆盖「桌面 Electron 子进程 / 进程内 Electron 主进程 / 纯 Node 命令行」三种；
  `--updated` 只在 Windows 上有意义（把新窗口顶到前台）。
- 按钮挂在输入框下方，只在会话里出现。
- 同一 profile 里不能装两份同名包。

