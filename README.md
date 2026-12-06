# Crate — a Discogs collection app

Static web app (no server). Talks directly to the Discogs API with your personal access token,
and to the Anthropic API with your own key for photo identification and suggestions.
Keys are stored only in your browser.

## Put it online (free, ~2 minutes)
**Netlify Drop:** go to https://app.netlify.com/drop, drag in this folder (or the zip), then
create a free account when prompted so the site doesn't expire. Open the URL on your phone and
use Share → Add to Home Screen.

Any static host works (GitHub Pages, Cloudflare Pages).

## Run locally
`python3 -m http.server` in this folder, then open http://localhost:8000
(opening index.html directly from disk won't work — the browser blocks modules from file://).
