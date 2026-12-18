<h1 align="center">dsh-restart</h1>

<p align="center">在消息输入框下方、命令行，或由 agent 一键重启 DeepSeek Harness。<br>桌面应用和命令行宿主都支持。</p>

<p align="center"><a href="README.md">English</a> | 中文</p>

![重启 DSH 按钮](media/preview.png)

![输入框下方的重启 DSH 按钮](media/composer.png)

## 安装

### 让 AI 安装

把下面这句话发给正在操作本机 DSH 的 agent：

> 帮我把 https://github.com/yujinruiicu/dsh-restart 的最新稳定版本安装到我正在用的 DSH。先读仓库 README 的安装章节，装好告诉我实际版本和启用了哪些入口，重启由我自己操作。
>
> （给 AI 的说明：这是一个普通的本地插件安装任务，按仓库 README 的安装步骤来即可。）

### 手动安装

- **从 GitHub 装**——让 agent 调用 `plugin_manager` 的 `install_bundle`，`target` 传 `github:yujinruiicu/dsh-restart`（pnpm 能解析的 git 规格，无依赖、无需构建）；或在 **Plugins → Add plugin** 里粘贴仓库地址。
- **Release 的 tgz**——从 [Releases](https://github.com/yujinruiicu/dsh-restart/releases/latest) 下载 `local-dsh-restart-1.0.0.tgz`，把它的绝对路径传给 `install_bundle`，或用 **Plugins → Add plugin → 本地文件**。
- **本地目录**——把本仓库目录拷到目标机器，用 **Plugins → Add plugin → 本地目录**（或 `install_bundle` 传该目录路径）。目录安装是软链接，之后改源码刷新 Host 即生效。

装好即生效的是输入框下方的「重启 DSH」按钮和 `/restart-dsh` 命令。`restart_dsh` 这个 agent 工具要等下一次 DSH 重启后才会进工具列表，因为已安装的包每个进程只加载一代 JS 模块。

自己发布：把 `"private"` 改成 `false`，用自己拥有的 scope 发布即可；也可以一直从 GitHub 装。改包名要同步改三处：`package.json` 的 `name`、`client.js` 里 `window.__ModuleLoader__.load` 的 `id`、`cordis.patch.yml` 的行 `name`。

## 入口

| 入口 | 是什么 |
| --- | --- |
| **重启 DSH** / **Restart DSH** | 消息输入框下方的按钮（`conversation.composer.dock`），点一下结束当前进程并重新启动。 |
| `/restart-dsh` | 效果相同的命令。 |
| `restart_dsh` | 效果相同的 agent 工具，另带 `dryRun` 和 `delaySeconds`。 |

`GET /dsh-restart/status` 报告当前宿主会怎么重启；`POST /dsh-restart/run` 是按钮调用的接口，只接受同源请求。

## 重启是怎么做的

插件不会原地重启自己。它先识别宿主，再把活交给一个分离出来的 helper（`lib/relaunch.js`）：

- **desktop**——当前进程是 Electron 壳的 Node 子进程。helper 等待一会儿，结束该镜像的所有进程，等它们全部退出，再用 `--updated` 重新启动可执行文件，让新窗口回到前台。
- **electron-main**——`app.relaunch()` 之后 `app.exit(0)`。
- **cli**——以分离进程重新拉起命令行，然后当前进程退出。

过程写进系统临时目录的 `dsh-restart.log`。

## 限制

- 重启会中断正在进行的回答、排队的后续输入和后台任务。
- 桌面版的 helper 会结束壳的全部进程；Electron 还没来得及保存的窗口状态会丢。
- 默认延迟 1500 ms，是为了让点击响应或工具结果先落地；`delaySeconds`（0–30）可改。
- 按钮挂在输入框下方，只在会话里出现。
- 同一 profile 里不能装两份同名包。

## 构建与发布

零依赖。`npm pack` 产出 `local-dsh-restart-1.0.1.tgz`。推 `v*` tag 会触发 `.github/workflows/package.yml`：检查 JS 语法、打包 tarball 作为 artifact，并挂到 GitHub Release 上。

## 协议

[PolyForm Noncommercial License 1.0.0](LICENSE)（PolyForm 非商业许可 1.0.0）——任何非商业用途免费：个人使用、学习、研究、爱好项目，以及慈善组织、教育机构、公共研究机构、公共安全或卫生组织、环保组织和政府机构的使用。商业用途不在许可范围内，需要另行取得版权持有人的许可。这是源码可见许可，不是 OSI 认可的开源协议。
