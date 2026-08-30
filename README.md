# LLM Usage — Claude & ChatGPT

Chrome extension (MV3) that shows your Claude and ChatGPT usage limits from your signed-in sessions. Local by default, optional sync to MenOfMatrix.

- Popup shows Claude 5-hour / Weekly and dollar spend + ChatGPT rate limits with reset times
- Reads via same-origin fetch in a tab on `claude.ai` / `chatgpt.com` (no tokens extracted, only numbers)
- Caches in `chrome.storage.local` (`usageCache:claude`, `usageCache:chatgpt`)
- Content script bridge for https://menofmatrix.vercel.app/feed via `window.postMessage` (GET_LLM_USAGE / REFRESH_LLM_USAGE) — blurred preview when not installed
- Optional Google Sign-In sync to `POST /api/usage` bound to your email (used by MenOfMatrix)

## Install (dev)
Load unpacked: `chrome://extensions` → Developer mode → Load unpacked → select this folder.

## Build zip for Store
`zip -r llm-usage-extension.zip . -x "*.git*" "*.DS_Store"`

## Privacy
No remote code, no analytics. See https://menofmatrix.vercel.app/privacy-policy
