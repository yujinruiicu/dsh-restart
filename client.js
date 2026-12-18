window.__ModuleLoader__.load({
  id: '@local/dsh-restart',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** Locale namespace this package owns. */
    const NS = 'dsh-restart'
    /** Composer-dock entry id; a fresh id keeps the shipped cells intact. */
    const ENTRY_ID = 'restart-dsh'
    /** Host route registered by the same bundle. */
    const RUN_PATH = '/dsh-restart/run'
    /** How long the pill waits for the process to actually go away. */
    const STALE_AFTER_MS = 12000

    const DICTIONARIES = {
      zh: {
        action: '重启 DSH',
        hint: '结束当前 DSH 进程并重新启动',
        busy: '正在重启…',
        failed: '重启失败，点击重试',
        stale: '未检测到重启，点击重试',
      },
      en: {
        action: 'Restart DSH',
        hint: 'End the running DSH process and start it again',
        busy: 'Restarting…',
        failed: 'Restart failed — click to retry',
        stale: 'No restart detected — click to retry',
      },
      ja: {
        action: 'DSH を再起動',
        hint: '実行中の DSH プロセスを終了して起動し直します',
        busy: '再起動しています…',
        failed: '再起動に失敗しました。クリックで再試行',
        stale: '再起動を検出できませんでした。クリックで再試行',
      },
    }

    const CSS = [
      '.dshr-dock{display:flex;justify-content:flex-end;align-items:center;gap:8px;width:100%;padding:2px 0;}',
      '.dshr-pill{display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 10px;',
      'border-radius:999px;border:1px solid var(--dsw-alias-border-l1);',
      'background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);',
      'font-family:inherit;font-size:12px;line-height:1;white-space:nowrap;cursor:pointer;',
      'transition:color .15s ease,border-color .15s ease,background .15s ease;}',
      '.dshr-pill:hover:not(:disabled){color:var(--dsw-alias-label-primary);',
      'border-color:var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);}',
      '.dshr-pill:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;}',
      '.dshr-pill:disabled{cursor:default;opacity:.8;}',
      '.dshr-pill[data-state="busy"]{color:var(--dsw-alias-brand-primary);',
      'border-color:var(--dsw-alias-brand-primary);}',
      '.dshr-pill[data-state="failed"],.dshr-pill[data-state="stale"]{',
      'color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary);}',
      '.dshr-glyph{width:12px;height:12px;flex:none;display:block;}',
      '.dshr-pill[data-state="busy"] .dshr-glyph{animation:dshr-spin .9s linear infinite;}',
      '@keyframes dshr-spin{to{transform:rotate(360deg);}}',
      '@media (prefers-reduced-motion:reduce){.dshr-pill[data-state="busy"] .dshr-glyph{animation:none;}}',
    ].join('')

    /** Circular-arrow glyph drawn in `currentColor` (24-unit grid). */
    function Glyph() {
      return h(
        'svg',
        { className: 'dshr-glyph', viewBox: '0 0 24 24', 'aria-hidden': true, focusable: false },
        h('path', {
          d: 'M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 2.4,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
        h('path', {
          d: 'M21 3v5h-5',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 2.4,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
      )
    }

    /**
     * Build the pill component.
     * @param translate - namespace-bound translator, resolved at render time.
     * @param locale - client locale runtime, for re-render on a language switch.
     * @returns the slot component.
     */
    function createPill(translate, locale) {
      return function RestartPill() {
        const [state, setState] = React.useState('idle')
        const [note, setNote] = React.useState('')
        const timer = React.useRef(0)
        const [, refresh] = React.useState(0)

        React.useEffect(() => {
          const dispose = locale.subscribe(() => refresh((value) => value + 1))
          return () => {
            dispose()
            window.clearTimeout(timer.current)
          }
        }, [])

        const settleAfter = (next, milliseconds) => {
          window.clearTimeout(timer.current)
          timer.current = window.setTimeout(() => setState(next), milliseconds)
        }

        const trigger = async () => {
          if (state === 'busy') return
          window.clearTimeout(timer.current)
          setNote('')
          setState('busy')
          try {
            const response = await fetch(RUN_PATH, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: '{}',
              credentials: 'same-origin',
            })
            const payload = await response.json().catch(() => ({}))
            if (!response.ok || payload.ok !== true) {
              throw new Error(String(payload.detail || `HTTP ${response.status}`))
            }
            settleAfter('stale', STALE_AFTER_MS)
          } catch (error) {
            setNote(String((error && error.message) || error))
            setState('failed')
            settleAfter('idle', 8000)
          }
        }

        const label =
          state === 'busy'
            ? translate('busy')
            : state === 'failed'
              ? translate('failed')
              : state === 'stale'
                ? translate('stale')
                : translate('action')

        const hint = translate('hint')

        return h(
          'div',
          { className: 'dshr-dock' },
          h('style', null, CSS),
          h(
            'button',
            {
              type: 'button',
              className: 'dshr-pill',
              'data-state': state,
              disabled: state === 'busy',
              title: note.length > 0 ? `${hint} · ${note}` : hint,
              'aria-label': hint,
              'aria-live': 'polite',
              onClick: trigger,
            },
            h(Glyph),
            h('span', null, label),
          ),
        )
      }
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, DICTIONARIES), 'dsh-restart: locale')
        const translate = ctx.locale.bind(NS)
        const Pill = createPill(translate, ctx.locale)
        ctx.slots.inject('conversation.composer.dock', () =>
          ctx.slots.register(
            {
              name: 'conversation.composer.dock',
              id: ENTRY_ID,
              order: 20,
              label: () => translate('action'),
            },
            Pill,
          ),
        )
      },
    }
  },
})
