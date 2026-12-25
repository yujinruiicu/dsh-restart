/**
 * Host half of the `dsh-restart` bundle.
 *
 * One restart operation, three callers:
 *  - `POST /dsh-restart/run` — the composer button's entry point (same-origin only)
 *  - the `restart_dsh` agent tool
 *  - the `/restart-dsh` human command
 *
 * The operation never restarts the calling process in place: it hands a job to a
 * detached helper (`lib/relaunch.js`) that waits, ends the running desktop app,
 * and starts a fresh one. Desktop hosts run as an Electron Node child of the
 * shell, so the shell — not this process — is what has to come back.
 *
 * @module @local/dsh-restart
 */
import { execFileSync, spawn } from 'node:child_process'
import { basename } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Route the composer button posts to. */
const RUN_PATH = '/dsh-restart/run'
/** Read-only route reporting how a restart would be performed. */
const STATUS_PATH = '/dsh-restart/status'
/** Detached helper that performs the relaunch. */
const HELPER_PATH = fileURLToPath(new URL('./lib/relaunch.js', import.meta.url))
/** Wait before the old process exits, so the HTTP response and tool result land first. */
const DEFAULT_DELAY_MS = 1500
/** Ceiling for a caller-supplied delay. */
const MAX_DELAY_MS = 30000
/** Body cap for the run request; the body carries flags only. */
const MAX_BODY_BYTES = 8192
/** Reported by the status route so a reloaded Host module is recognizable. */
const REVISION = '2026-12-25.1'

/** Cordis plugin name. */
export const name = 'dsh-restart'
/** The button needs the HTTP carrier; the tool and command attach when their services exist. */
export const inject = ['webServer']

/**
 * Classify the host this plugin runs in.
 * @returns {'desktop' | 'electron-main' | 'cli'} `desktop` when this process is the
 *   Electron shell's Node child, `electron-main` when it is an in-process Electron
 *   main, `cli` for a plain `dsh` node process.
 */
function detectMode() {
  const electron = typeof process.versions.electron === 'string'
  const hosted = process.connected === true && typeof process.send === 'function'
  if (electron && hosted) return 'desktop'
  if (electron) return 'electron-main'
  return 'cli'
}

/**
 * List live processes whose image is this executable.
 * @param {string} image - image file name, such as `DeepSeek Harness.exe`.
 * @returns {number[]} process ids; empty when the platform or tool refuses.
 */
function imagePids(image) {
  if (process.platform !== 'win32') return []
  try {
    const out = execFileSync('tasklist', ['/FI', `IMAGENAME eq ${image}`, '/FO', 'CSV', '/NH'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 8000,
    })
    const pids = []
    for (const line of String(out ?? '').split(/\r?\n/)) {
      const columns = line.split(',')
      const pid = Number(String(columns[1] ?? '').replace(/"/g, '').trim())
      if (Number.isSafeInteger(pid) && pid > 0) pids.push(pid)
    }
    return [...new Set(pids)]
  } catch {
    return []
  }
}

/**
 * Describe the restart plan without performing it.
 * @returns {object} detected mode and the process facts the helper relies on.
 */
function describe() {
  return {
    mode: detectMode(),
    platform: process.platform,
    electron: process.versions.electron ?? null,
    exe: process.execPath,
    image: basename(process.execPath),
    appPid: process.ppid,
    hostPid: process.pid,
    helper: HELPER_PATH,
    sameImagePids: imagePids(basename(process.execPath)),
  }
}

/** Clamp a requested delay into the accepted range. */
function clampDelay(value) {
  const requested = Number(value)
  if (!Number.isFinite(requested) || requested < 0) return DEFAULT_DELAY_MS
  return Math.min(Math.round(requested), MAX_DELAY_MS)
}

/**
 * Start the detached relaunch helper for a desktop host.
 * @param {number} delayMs - wait before the old app is ended.
 * @returns {{ mode: string, detail: string }} what was scheduled.
 */
function spawnDesktopHelper(delayMs) {
  const job = {
    exe: process.execPath,
    image: basename(process.execPath),
    appPid: process.ppid,
    hostPid: process.pid,
    cwd: process.cwd(),
    delayMs,
    argv: ['--updated'],
  }
  const env = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    DSH_RESTART_JOB: Buffer.from(JSON.stringify(job), 'utf8').toString('base64'),
  }
  const helper = spawn(process.execPath, [HELPER_PATH], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    cwd: process.cwd(),
    env,
  })
  helper.on('error', () => {})
  helper.unref()
  return { mode: 'desktop', detail: `relaunch helper scheduled after ${delayMs} ms (pid ${String(helper.pid)})` }
}

/**
 * Relaunch when this process is itself the Electron main.
 * @param {number} delayMs - wait before relaunching.
 * @returns {Promise<{ mode: string, detail: string }>} what was scheduled.
 */
async function relaunchInProcess(delayMs) {
  const { app } = await import('electron')
  const timer = setTimeout(() => {
    app.relaunch()
    app.exit(0)
  }, delayMs)
  timer.unref()
  return { mode: 'electron-main', detail: `app.relaunch() scheduled after ${delayMs} ms` }
}

/**
 * Respawn a plain command-line host, then leave.
 * @param {number} delayMs - wait before respawning.
 * @returns {{ mode: string, detail: string }} what was scheduled.
 */
function respawnCli(delayMs) {
  const args = process.argv.slice(1)
  if (args.length === 0) throw new Error('cannot respawn: the command line is empty')
  const timer = setTimeout(() => {
    const env = { ...process.env }
    delete env.ELECTRON_RUN_AS_NODE
    delete env.DSH_RESTART_JOB
    const child = spawn(process.execPath, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      cwd: process.cwd(),
      env,
    })
    child.on('error', () => {})
    child.unref()
    setTimeout(() => process.exit(0), 400)
  }, delayMs)
  timer.unref()
  return { mode: 'cli', detail: `respawn scheduled after ${delayMs} ms: ${process.execPath} ${args.join(' ')}` }
}

/**
 * Schedule the restart for the detected host.
 * @param {number} delayMs - wait before the running process ends.
 * @returns {Promise<{ mode: string, detail: string }>} what was scheduled.
 */
async function performRestart(delayMs) {
  const mode = detectMode()
  if (mode === 'desktop') return spawnDesktopHelper(delayMs)
  if (mode === 'electron-main') return relaunchInProcess(delayMs)
  return respawnCli(delayMs)
}

/** Write one JSON response. */
function writeJson(response, status, value) {
  const body = JSON.stringify(value)
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  })
  response.end(body)
}

/**
 * Accept only a same-origin browser request.
 * @param {import('node:http').IncomingMessage} request - the raw request.
 * @returns {boolean} whether the request may trigger a restart.
 */
function sameOrigin(request) {
  const site = request.headers['sec-fetch-site']
  if (typeof site === 'string' && site !== 'same-origin' && site !== 'none') return false
  const origin = request.headers.origin
  if (typeof origin !== 'string' || origin === '') return true
  try {
    return new URL(origin).host === request.headers.host
  } catch {
    return false
  }
}

/**
 * Read the request body as a small JSON object.
 * @param {import('node:http').IncomingMessage} request - the raw request.
 * @returns {Promise<Record<string, unknown>>} parsed body, or an empty object.
 */
async function readInput(request) {
  const chunks = []
  let size = 0
  try {
    for await (const chunk of request) {
      size += chunk.length
      if (size > MAX_BODY_BYTES) break
      chunks.push(chunk)
    }
  } catch {
    return {}
  }
  if (chunks.length === 0) return {}
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

/**
 * Mount the bundle on the Host context.
 * @param {import('@deepseek-ai/cordis').Context} ctx - owning Host context.
 */
export function apply(ctx) {
  let lastRequest = 0

  const run = (input) => {
    const plan = describe()
    const delayMs = clampDelay(input.delayMs)
    if (input.dryRun === true) {
      return Promise.resolve({ ok: true, dryRun: true, delayMs, detail: 'dry run: nothing was restarted', plan })
    }
    const now = Date.now()
    if (now - lastRequest < 2000) {
      return Promise.resolve({ ok: false, delayMs, detail: 'a restart was already requested', plan })
    }
    lastRequest = now
    return performRestart(delayMs).then(
      (outcome) => ({ ok: true, delayMs, ...outcome, plan }),
      (error) => ({ ok: false, delayMs, mode: plan.mode, detail: error instanceof Error ? error.message : String(error), plan }),
    )
  }

  ctx.effect(
    () => ctx.webServer.register({
      kind: 'exact',
      path: RUN_PATH,
      // DSH route admission (0.2.3+): the host decides who may reach this route.
      // A request without a live Peer is refused before the handler runs, and
      // the host/origin checks and credential verification are the host's own.
      auth: 'required',
      handler: async (request, response) => {
        if (request.method !== 'POST') {
          response.writeHead(405, { allow: 'POST', 'content-length': 0 })
          response.end()
          return
        }
        if (!sameOrigin(request)) {
          writeJson(response, 403, { ok: false, detail: 'cross-origin request refused' })
          return
        }
        const input = await readInput(request)
        const result = await run(input)
        writeJson(response, result.ok === true ? 200 : 500, result)
      },
    }),
    'dsh-restart: run route',
  )

  ctx.effect(
    () => ctx.webServer.register({
      kind: 'exact',
      path: STATUS_PATH,
      // Same admission as the run route: a live Peer from the DSH connection service.
      auth: 'required',
      handler: (request, response) => {
        if (request.method !== 'GET' && request.method !== 'HEAD') {
          response.writeHead(405, { allow: 'GET, HEAD', 'content-length': 0 })
          response.end()
          return
        }
        writeJson(response, 200, { ok: true, revision: REVISION, plan: describe(), log: 'dsh-restart.log in the system temp directory' })
      },
    }),
    'dsh-restart: status route',
  )

  ctx.inject(['tools'], (toolCtx) => {
    toolCtx.effect(
      () => toolCtx.tools.register({
        name: 'restart_dsh',
        description: 'Restart the running DeepSeek Harness app: the current process exits and a fresh instance starts. The calling turn ends when the process exits, so state anything the user must see before calling it. Pass dryRun to report the detected restart plan without restarting. In a desktop install the window closes and reopens by itself; a command-line host respawns detached.',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            dryRun: {
              type: 'boolean',
              description: 'Report the detected restart plan and change nothing.',
            },
            delaySeconds: {
              type: 'number',
              description: 'Seconds to wait before the process exits, so this tool result can be delivered first. Defaults to 1.5; the accepted range is 0 to 30.',
            },
          },
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              ok: { type: 'boolean' },
              mode: { type: 'string' },
              detail: { type: 'string' },
              plan: { type: 'string' },
            },
            required: ['ok', 'mode', 'detail', 'plan'],
          },
          render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
        },
        async execute(args) {
          const input = args !== null && typeof args === 'object' ? args : {}
          const seconds = Number(input.delaySeconds)
          const delayMs = Number.isFinite(seconds) && seconds >= 0 ? clampDelay(seconds * 1000) : DEFAULT_DELAY_MS
          const result = await run({
            dryRun: input.dryRun === true,
            delayMs,
          })
          return {
            ok: result.ok === true,
            mode: String(result.mode ?? result.plan?.mode ?? 'unknown'),
            detail: String(result.detail ?? ''),
            plan: JSON.stringify(result.plan ?? {}),
          }
        },
      }),
      'dsh-restart: tool',
    )
  })

  ctx.inject(['commands'], (commandCtx) => {
    try {
      commandCtx.effect(
        () => commandCtx.commands.register({
          definitionId: '@local/dsh-restart:restart',
          name: 'restart-dsh',
          description: 'Restart DeepSeek Harness',
          handler: async () => {
            const result = await run({ delayMs: DEFAULT_DELAY_MS })
            return result.ok === true
              ? { kind: 'success', text: `Restarting DeepSeek Harness (${String(result.mode ?? 'unknown')})…` }
              : { kind: 'error', text: String(result.detail ?? 'restart failed') }
          },
        }),
        'dsh-restart: command',
      )
    } catch {
      // A duplicate command name must not take the button down with it.
    }
  })
}
