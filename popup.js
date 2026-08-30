const PROVIDERS = [
  { id: 'claude', label: 'Claude', host: 'claude.ai', origins: ['https://claude.ai/*'], color: 'claude', badge: 'anthropic' },
  { id: 'chatgpt', label: 'ChatGPT', host: 'chatgpt.com', origins: ['https://chatgpt.com/*'], color: 'chatgpt', badge: 'openai' },
]

const MARKS = {
  anthropic: 'M13.827 3.52h3.603L24 20.48h-3.603l-6.57-16.96zm-7.258 0h3.767l6.57 16.96H13.24l-1.343-3.465H5.024l-1.344 3.465H0L6.569 3.52zm4.132 10.222L8.517 7.51l-2.184 6.232h4.368z',
  openai: 'M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.747-7.073zM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.081 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494zM3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646zM2.34 7.896a4.485 4.485 0 0 1 2.366-1.973V11.6a.766.766 0 0 0 .388.676l5.815 3.355-2.02 1.168a.076.076 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872zm16.597 3.855-5.833-3.387L15.119 7.2a.076.076 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667zm2.01-3.023-.141-.085-4.774-2.782a.776.776 0 0 0-.785 0L9.409 9.23V6.897a.066.066 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zm-12.64 4.135-2.02-1.164a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.704 5.46a.795.795 0 0 0-.393.681zm1.097-2.365 2.602-1.5 2.607 1.5v2.999l-2.597 1.5-2.607-1.5z',
}

const app = document.getElementById('app')

function hasAccess(provider) {
  return chrome.permissions.contains({ permissions: ['tabs', 'scripting'], origins: provider.origins })
}
function requestAccess(provider) {
  return chrome.permissions.request({ permissions: ['tabs', 'scripting'], origins: provider.origins })
}
function cacheKey(id) { return `usageCache:${id}` }
async function readCache(id) {
  const res = await chrome.storage.local.get(cacheKey(id))
  return res[cacheKey(id)]
}
async function refreshUsage(id) {
  const res = await chrome.runtime.sendMessage({ type: 'usage:refresh', provider: id })
  if (!res) throw new Error('Background did not respond.')
  if (!res.ok) throw new Error(res.reason)
  // validate lightly + cache
  const entry = { at: Date.now(), usage: res.usage }
  await chrome.storage.local.set({ [cacheKey(id)]: entry })
  return entry
}
function ago(at) {
  const s = Math.round((Date.now() - at) / 1000)
  if (s < 60) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m}m ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h}h ago`
  return `${Math.round(h / 24)}d ago`
}
function resetLabel(iso) {
  if (!iso) return null
  const ms = new Date(iso).getTime() - Date.now()
  if (Number.isNaN(ms)) return null
  if (ms <= 0) return 'now'
  const h = Math.round(ms / 3.6e6)
  if (h < 1) return `in ${Math.max(1, Math.round(ms / 6e4))}m`
  if (h < 48) return `in ${h}h`
  return `in ${Math.round(h / 24)}d`
}
function levelFor(pct) { return pct >= 90 ? 'high' : pct >= 70 ? 'mid' : 'low' }

function badgeSvg(name) {
  return `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="${MARKS[name]}"/></svg>`
}

function renderMeter(meter, stamp) {
  if (meter.kind === 'spend') {
    const s = meter.spend
    const pct = s.limit > 0 ? Math.min(100, Math.max(0, Math.round((s.used / s.limit) * 100))) : 0
    const money = (v) => new Intl.NumberFormat(undefined, { style: 'currency', currency: s.currency, maximumFractionDigits: v % 1 ? 2 : 0 }).format(v)
    const used = s.used >= 100 ? money(Math.floor(s.used)) : money(s.used)
    const limit = money(s.limit)
    const reset = s.resetsAt ? resetLabel(s.resetsAt) : null
    return `
      <div class="meter">
        <div class="meter__row"><span class="meter__figure">${used}<small> / ${limit}</small></span></div>
        <div class="meter__track"><div class="meter__fill" data-level="${levelFor(pct)}" style="width:${pct}%"></div></div>
        <div class="meter__foot"><span>${pct}% used${reset ? ` · Resets ${reset}` : ''}</span><span>${stamp}</span></div>
      </div>`
  } else {
    const w = meter.window
    const pct = Math.min(100, Math.max(0, Math.round(w.percent)))
    const reset = w.resetsAt ? resetLabel(w.resetsAt) : null
    return `
      <div class="meter">
        <div class="meter__row"><span class="meter__figure">${pct}<small>%</small></span><span class="meter__label">${w.label}</span></div>
        <div class="meter__track"><div class="meter__fill" data-level="${levelFor(pct)}" style="width:${pct}%"></div></div>
        <div class="meter__foot"><span>${reset ? `Resets ${reset}` : w.label}</span><span>${stamp}</span></div>
      </div>`
  }
}

async function renderProvider(provider) {
  const card = document.createElement('section')
  card.className = 'card'
  card.id = `card-${provider.id}`

  const granted = await hasAccess(provider)
  const cached = granted ? await readCache(provider.id) : null

  card.innerHTML = `
    <div class="card__head">
      <span class="badge badge--${provider.color}">${badgeSvg(provider.badge)}</span>
      <span class="card__title">${provider.label}</span>
      <span class="card__host">${provider.host}</span>
      <span class="card__actions">
        ${granted ? `<button class="btn btn--ghost" data-action="refresh">Refresh</button>` : ''}
      </span>
    </div>
    <div class="body" data-body></div>
  `

  const body = card.querySelector('[data-body]')
  const refreshBtn = card.querySelector('[data-action="refresh"]')

  function setBody(html) { body.innerHTML = html }

  async function doRefresh(btn) {
    if (btn) { btn.disabled = true; btn.textContent = '…'; }
    setBody(`<div class="muted">Reading…</div>`)
    try {
      const entry = await refreshUsage(provider.id)
      paintEntry(entry)
    } catch (e) {
      setBody(`<div class="error">${e instanceof Error ? e.message : String(e)}</div>`)
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Refresh'; }
    }
  }

  function paintEntry(entry) {
    if (!entry) {
      setBody(`<div class="muted">No cached reading. <button class="btn btn--primary" data-action="read">Read usage</button></div>`)
      card.querySelector('[data-action="read"]')?.addEventListener('click', () => doRefresh(refreshBtn))
      return
    }
    const u = entry.usage
    const hasNumbers = (u.spend !== null || (u.windows && u.windows.length))
    if (!hasNumbers) { setBody(`<div class="muted">No usage reported.</div>`); return }
    const stamp = ago(entry.at)
    const meters = [
      ...(u.spend ? [{ kind: 'spend', spend: u.spend }] : []),
      ...(u.windows || []).map(w => ({ kind: 'window', window: w })),
    ]
    setBody(meters.map(m => renderMeter(m, stamp)).join('<div class="divider"></div>'))
  }

  if (!granted) {
    setBody(`<div class="muted" style="display:flex;flex-direction:column;gap:8px;align-items:center"><span>Needs access to ${provider.host}</span><button class="btn btn--primary" data-action="connect">Connect ${provider.host}</button></div>`)
    card.querySelector('[data-action="connect"]').addEventListener('click', async () => {
      const ok = await requestAccess(provider)
      if (!ok) return
      // re-render card in place
      const idx = PROVIDERS.findIndex(p => p.id === provider.id)
      const fresh = await renderProvider(provider)
      card.replaceWith(fresh)
      // auto-read after connect
      fresh.querySelector('[data-action="refresh"]')?.click()
    })
  } else {
    if (!cached) {
      paintEntry(null)
    } else {
      paintEntry(cached)
    }
    refreshBtn?.addEventListener('click', () => doRefresh(refreshBtn))
  }

  return card
}

async function init() {
  app.innerHTML = `<div class="muted">Loading…</div>`
  const cards = await Promise.all(PROVIDERS.map(p => renderProvider(p)))
  app.innerHTML = ''
  cards.forEach(c => app.appendChild(c))
}

init()
