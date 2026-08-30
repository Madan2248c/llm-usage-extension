/**
 * Background service worker — single responsibility:
 * read Claude / ChatGPT usage from the user's own signed-in tab.
 *
 * No cookies/tokens are read here; we inject a same-origin fetch into a tab
 * on claude.ai / chatgpt.com and only the normalized numbers come back.
 * Validated + cached in chrome.storage.local as usageCache:<id>.
 */

// ── Claude adapter (self-contained for chrome.scripting serialization) ──
async function fetchClaude() {
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  const str = (v) => (typeof v === 'string' ? v : null)
  const asObj = (v) => (v && typeof v === 'object' ? v : null)
  const find = (root, keys, ok) => {
    const seen = new Set()
    const stack = [root]
    while (stack.length) {
      const cur = stack.pop()
      const o = asObj(cur)
      if (!o || seen.has(o)) continue
      seen.add(o)
      for (const k of keys) if (k in o && ok(o[k])) return o[k]
      for (const val of Object.values(o)) if (val && typeof val === 'object') stack.push(val)
    }
    return undefined
  }
  try {
    const isJson = (r) => (r.headers.get('content-type') ?? '').includes('json')
    const orgRes = await fetch('/api/organizations', { credentials: 'include' })
    if (orgRes.status === 401 || orgRes.status === 403) return { error: 'Not signed in.' }
    if (!orgRes.ok) return { error: `Responded ${orgRes.status}.` }
    if (!isJson(orgRes)) return { error: 'Not signed in.' }
    const orgs = await orgRes.json()
    const orgId = orgs?.[0]?.uuid ?? orgs?.[0]?.id
    if (!orgId) return { error: 'No account found.' }
    const usageRes = await fetch(`/api/organizations/${orgId}/usage`, { credentials: 'include' })
    if (!usageRes.ok) return { error: `Usage responded ${usageRes.status}.` }
    if (!isJson(usageRes)) return { error: 'Not signed in.' }
    const data = await usageRes.json()
    const pickWindow = (key, label) => {
      const w = asObj(data[key])
      const pct = w ? num(w.utilization) : null
      if (pct === null) return null
      return { label, percent: pct, resetsAt: w ? str(w.resets_at) : null }
    }
    let spend = null
    const s = asObj(data.spend)
    if (s) {
      const used = asObj(s.used)
      const limit = asObj(s.limit)
      const usedMinor = used ? num(used.amount_minor) : null
      const limitMinor = limit ? num(limit.amount_minor) : null
      if (usedMinor !== null && limitMinor !== null) {
        const exp = (used && num(used.exponent)) ?? 2
        const scale = 10 ** exp
        spend = {
          used: usedMinor / scale,
          limit: limitMinor / scale,
          currency: (used && str(used.currency)) ?? 'USD',
          resetsAt: str(s.resets_at) ?? str(s.reset_at),
        }
      }
    }
    const windows = [pickWindow('five_hour', '5-hour'), pickWindow('seven_day', 'Weekly')].filter(Boolean)
    if (!spend && windows.length === 0) {
      const pct = find(data, ['utilization', 'percent', 'percent_used'], (v) => {
        const n = num(v)
        return n !== null && n >= 0 && n <= 100
      })
      const n = num(pct)
      if (n !== null) windows.push({ label: 'Usage', percent: n, resetsAt: null })
    }
    if (!spend && windows.length === 0) return { error: 'No usage in response.' }
    return { usage: { windows, spend } }
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Failed to read usage.' }
  }
}

async function fetchChatGPT() {
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  const asObj = (v) => (v && typeof v === 'object' ? v : null)
  const find = (root, keys, ok) => {
    const seen = new Set()
    const stack = [root]
    while (stack.length) {
      const cur = stack.pop()
      const o = asObj(cur)
      if (!o || seen.has(o)) continue
      seen.add(o)
      for (const k of keys) if (k in o && ok(o[k])) return o[k]
      for (const val of Object.values(o)) if (val && typeof val === 'object') stack.push(val)
    }
    return undefined
  }
  const isoFrom = (v) => {
    const n = num(v)
    if (n === null || n < 1e9) return null
    return new Date(n * 1000).toISOString()
  }
  try {
    const isJson = (r) => (r.headers.get('content-type') ?? '').includes('json')
    const sessionRes = await fetch('/api/auth/session', { credentials: 'include' })
    if (!sessionRes.ok) return { error: `Responded ${sessionRes.status}.` }
    if (!isJson(sessionRes)) return { error: 'Not signed in.' }
    const session = await sessionRes.json()
    const token = typeof session.accessToken === 'string' ? session.accessToken : null
    if (!token) return { error: 'Not signed in.' }
    const usageRes = await fetch('/backend-api/wham/usage', {
      credentials: 'include',
      headers: { Authorization: `Bearer ${token}` },
    })
    if (usageRes.status === 401 || usageRes.status === 403) return { error: 'Not signed in.' }
    if (!usageRes.ok) return { error: `Usage responded ${usageRes.status}.` }
    if (!isJson(usageRes)) return { error: 'Not signed in.' }
    const data = await usageRes.json()
    const rate = asObj(data.rate_limit)
    const labelFor = (seconds, fallback) => {
      if (seconds === null || seconds <= 0) return fallback
      const hours = Math.round(seconds / 3600)
      if (hours <= 1) return 'Hourly'
      if (hours < 24) return `${hours}-hour`
      const days = Math.round(hours / 24)
      if (days === 1) return 'Daily'
      if (days === 7) return 'Weekly'
      if (days >= 28 && days <= 31) return 'Monthly'
      return `${days}-day`
    }
    const pickWindow = (key, fallback) => {
      const w = rate ? asObj(rate[key]) : null
      if (!w) return null
      const pct = num(w.used_percent)
      if (pct === null) return null
      return { label: labelFor(num(w.limit_window_seconds), fallback), percent: pct, resetsAt: isoFrom(w.reset_at) }
    }
    const windows = [pickWindow('primary_window', 'Usage'), pickWindow('secondary_window', 'Secondary')].filter(Boolean)
    if (windows.length === 0) {
      const pct = find(data, ['used_percent', 'percent_used', 'utilization'], (v) => {
        const n = num(v)
        return n !== null && n >= 0 && n <= 100
      })
      const n = num(pct)
      if (n !== null) windows.push({ label: 'Usage', percent: n, resetsAt: null })
    }
    if (windows.length === 0) return { error: 'No usage in response.' }
    return { usage: { windows, spend: null } }
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Failed to read usage.' }
  }
}

const PROVIDERS = {
  claude: {
    id: 'claude',
    label: 'Claude',
    host: 'claude.ai',
    origins: ['https://claude.ai/*'],
    tabUrl: 'https://claude.ai/',
    fetchInPage: fetchClaude,
  },
  chatgpt: {
    id: 'chatgpt',
    label: 'ChatGPT',
    host: 'chatgpt.com',
    origins: ['https://chatgpt.com/*'],
    tabUrl: 'https://chatgpt.com/',
    fetchInPage: fetchChatGPT,
  },
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== 'usage:refresh') return
  void readProviderUsage(String(message.provider)).then(sendResponse, (error) =>
    sendResponse({ ok: false, reason: error instanceof Error ? error.message : 'Could not read usage.' }),
  )
  return true
})

async function readProviderUsage(providerId) {
  const provider = PROVIDERS[providerId]
  if (!provider) return { ok: false, reason: `Unknown provider "${providerId}".` }

  const hostAllowed = await chrome.permissions.contains({
    permissions: ['tabs', 'scripting'],
    origins: provider.origins,
  })
  if (!hostAllowed) return { ok: false, reason: `Access to ${provider.host} has not been granted.` }

  const existing = (await chrome.tabs.query({ url: provider.origins[0] }))[0]
  const tab = existing ?? (await chrome.tabs.create({ url: provider.tabUrl, active: false }))
  const opened = !existing

  try {
    if (opened) await waitForComplete(tab.id)
    const [{ result } = { result: undefined }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'MAIN',
      func: provider.fetchInPage,
    })
    const parsed = result
    if (!parsed || 'error' in parsed) {
      return { ok: false, reason: parsed?.error ?? 'No usage data.' }
    }
    return { ok: true, usage: parsed.usage }
  } finally {
    if (opened && tab.id != null) await chrome.tabs.remove(tab.id).catch(() => {})
  }
}

function waitForComplete(tabId) {
  return new Promise((resolve) => {
    const done = () => {
      chrome.tabs.onUpdated.removeListener(listener)
      clearTimeout(timer)
      resolve()
    }
    const listener = (id, info) => {
      if (id === tabId && info.status === 'complete') done()
    }
    chrome.tabs.onUpdated.addListener(listener)
    const timer = setTimeout(done, 15000)
  })
}
