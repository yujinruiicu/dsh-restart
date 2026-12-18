/**
 * Detached relaunch helper for `@local/dsh-restart`.
 *
 * Runs as its own Electron Node process (the plugin spawns `process.execPath`
 * with `ELECTRON_RUN_AS_NODE=1`) so it survives the shell it is about to end.
 * Job contract arrives base64-encoded in `DSH_RESTART_JOB`:
 *
 *   { exe, image, appPid, hostPid, cwd, delayMs, argv, probe? }
 *
 * Order: wait → end every process of this image except this helper → wait until
 * gone → start `exe` again. `probe: true` only reports the environment and
 * exits, which is how the plugin verifies detection without restarting.
 *
 * Progress is appended to `dsh-restart.log` in the system temp directory.
 */
import { execFileSync, spawn } from 'node:child_process'
import { appendFileSync, existsSync, statSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { tmpdir } from 'node:os'

const LOG_PATH = join(tmpdir(), 'dsh-restart.log')
const LOG_LIMIT = 64 * 1024

/** Append one timestamped line, resetting an oversized log first. */
function log(line) {
  try {
    if (existsSync(LOG_PATH) && statSync(LOG_PATH).size > LOG_LIMIT) writeFileSync(LOG_PATH, '')
    appendFileSync(LOG_PATH, `${new Date().toISOString()} ${line}\n`)
  } catch {
    // A log failure must never change the restart outcome.
  }
}

/** Decode the job this helper was started with. */
function readJob() {
  const raw = process.env.DSH_RESTART_JOB
  if (typeof raw !== 'string' || raw.length === 0) return undefined
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64').toString('utf8'))
    return parsed !== null && typeof parsed === 'object' ? parsed : undefined
  } catch {
    return undefined
  }
}

const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds))

/** Whether a pid exists, without delivering a signal that would end it. */
function alive(pid) {
  const value = Number(pid)
  if (!Number.isSafeInteger(value) || value <= 0) return false
  try {
    process.kill(value, 0)
    return true
  } catch {
    return false
  }
}

/** Live pids of this executable image, excluding this helper. */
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
      if (Number.isSafeInteger(pid) && pid > 0 && pid !== process.pid) pids.push(pid)
    }
    return [...new Set(pids)]
  } catch {
    return []
  }
}

/** Poll until no other process of this image is left, or the deadline passes. */
async function waitGone(image, milliseconds) {
  const deadline = Date.now() + milliseconds
  let left = imagePids(image)
  while (left.length > 0 && Date.now() < deadline) {
    await sleep(150)
    left = imagePids(image)
  }
  return left
}

/** Environment for the new instance: never treated as a Node child of the old one. */
function relaunchEnv() {
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.DSH_RESTART_JOB
  if (!env.DSH_PROFILE) env.DSH_PROFILE = 'desktop'
  return env
}

/** On macOS, relaunch through the bundle so LaunchServices owns the new instance. */
function darwinBundle(exe) {
  const match = String(exe).replace(/\\/g, '/').match(/^(.*\.app)\/Contents\/MacOS\//i)
  return match ? match[1] : ''
}

/** Start a fresh instance of the application. */
function relaunch(job, args) {
  const env = relaunchEnv()
  const bundle = process.platform === 'darwin' ? darwinBundle(job.exe) : ''
  if (bundle) {
    const child = spawn('open', ['-n', bundle], { detached: true, stdio: 'ignore', env, shell: false })
    child.on('error', (error) => log(`open failed: ${String(error?.message ?? error)}`))
    child.unref()
    log(`relaunched through ${bundle}`)
    return
  }
  const child = spawn(job.exe, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
    cwd: typeof job.cwd === 'string' && job.cwd.length > 0 ? job.cwd : undefined,
    env,
    shell: false,
  })
  child.on('error', (error) => log(`spawn failed: ${String(error?.message ?? error)}`))
  child.unref()
  log(`relaunched ${job.exe} ${JSON.stringify(args)}`)
}

async function main() {
  const job = readJob()
  if (job === undefined || typeof job.exe !== 'string') {
    log('no usable job; nothing to do')
    process.exit(1)
  }
  const image = typeof job.image === 'string' && job.image.length > 0 ? job.image : basename(job.exe)
  const args = Array.isArray(job.argv) && job.argv.length > 0 ? job.argv.map(String) : ['--updated']

  if (job.probe === true) {
    log(`probe exe=${job.exe} exists=${existsSync(job.exe)} appPid=${String(job.appPid)} pids=[${imagePids(image).join(',')}]`)
    process.exit(0)
  }

  await sleep(Number.isFinite(Number(job.delayMs)) ? Number(job.delayMs) : 1500)

  if (process.platform === 'win32') {
    const targets = imagePids(image)
    if (!targets.includes(Number(job.appPid))) {
      log(`app pid ${String(job.appPid)} is not among [${targets.join(',')}]; refusing to end unrelated processes`)
      process.exit(3)
    }
    log(`ending [${targets.join(',')}] (app ${String(job.appPid)})`)
    for (const pid of [Number(job.appPid), ...targets.filter((value) => value !== Number(job.appPid))]) {
      try {
        process.kill(pid)
      } catch {
        // Already gone.
      }
    }
    let left = await waitGone(image, 8000)
    for (const pid of left) {
      try {
        execFileSync('taskkill', ['/F', '/PID', String(pid)], { windowsHide: true, timeout: 5000 })
      } catch {
        // Already gone.
      }
    }
    left = await waitGone(image, 5000)
    if (left.length > 0) log(`still running after force end: [${left.join(',')}]`)
  } else {
    const appPid = Number(job.appPid)
    for (const signal of ['SIGTERM', 'SIGKILL']) {
      if (!alive(appPid)) break
      try {
        process.kill(appPid, signal)
      } catch {
        // Already gone.
      }
      for (let waited = 0; waited < 30 && alive(appPid); waited += 1) await sleep(200)
    }
    log(`ended app pid ${String(appPid)}`)
  }

  relaunch(job, args)
  await sleep(300)
  process.exit(0)
}

main().catch((error) => {
  log(`helper failed: ${String(error?.stack ?? error)}`)
  process.exit(1)
})
