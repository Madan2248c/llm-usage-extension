/**
 * Bridge: menofmatrix.vercel.app <-> extension storage
 * Isolated world can read chrome.storage.local; page cannot.
 * We relay via window.postMessage with origin check.
 */
const ALLOWED_ORIGIN = "https://menofmatrix.vercel.app";

window.addEventListener("message", async (event) => {
  if (event.origin !== ALLOWED_ORIGIN) return;
  const msg = event.data;
  if (!msg || (msg.type !== "GET_LLM_USAGE" && msg.type !== "REFRESH_LLM_USAGE")) return;

  if (msg.type === "REFRESH_LLM_USAGE") {
    const provider = msg.provider; // 'claude' | 'chatgpt' | undefined (both)
    const providers = provider ? [provider] : ["claude", "chatgpt"];
    const results = {};
    for (const id of providers) {
      try {
        const res = await chrome.runtime.sendMessage({ type: "usage:refresh", provider: id });
        if (res?.ok) {
          const entry = { at: Date.now(), usage: res.usage };
          await chrome.storage.local.set({ [`usageCache:${id}`]: entry });
          results[id] = entry;
        } else {
          results[id] = { error: res?.reason || "Failed" };
        }
      } catch (e) {
        results[id] = { error: String(e) };
      }
    }
    window.postMessage({ type: "LLM_USAGE_REFRESHED", results, ok: true }, ALLOWED_ORIGIN);
    // also push updated caches
    const data = await chrome.storage.local.get(["usageCache:claude", "usageCache:chatgpt"]);
    window.postMessage({ type: "LLM_USAGE", data, ok: true }, ALLOWED_ORIGIN);
    return;
  }

  try {
    const data = await chrome.storage.local.get([
      "usageCache:claude",
      "usageCache:chatgpt",
    ]);
    window.postMessage(
      { type: "LLM_USAGE", data, ok: true },
      ALLOWED_ORIGIN
    );
  } catch (e) {
    window.postMessage(
      { type: "LLM_USAGE", error: String(e), ok: false },
      ALLOWED_ORIGIN
    );
  }
});

// Optional: push on storage change so the page can live-update without polling
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (!("usageCache:claude" in changes) && !("usageCache:chatgpt" in changes)) return;
  chrome.storage.local.get(["usageCache:claude", "usageCache:chatgpt"]).then((data) => {
    window.postMessage({ type: "LLM_USAGE_PUSH", data }, ALLOWED_ORIGIN);
  });
});
