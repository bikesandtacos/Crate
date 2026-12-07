// Anthropic Messages API, called straight from the browser with the user's own key.
export const DEFAULT_MODEL = 'claude-sonnet-5-5';

export async function askClaude({ key, model, system, content, maxTokens = 2500 }) {
  let res;
  try {
    res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: model || DEFAULT_MODEL,
        max_tokens: maxTokens,
        system,
        messages: [{ role: 'user', content }],
      }),
    });
  } catch {
    throw new Error('Could not reach the Anthropic API.');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error((data && data.error && data.error.message) || `Anthropic API error ${res.status}`);
  const text = (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  return { text, usage: data.usage || null };
}

// Full Messages API call (multi-turn, optional tools). Returns the raw response.
export async function callClaude({ key, model, system, messages, tools, maxTokens = 1500 }) {
  let res;
  try {
    res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true', 'content-type': 'application/json' },
      body: JSON.stringify({ model: model || DEFAULT_MODEL, max_tokens: maxTokens, system, messages, ...(tools ? { tools } : {}) }),
    });
  } catch { throw new Error('Could not reach the Anthropic API.'); }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error((data && data.error && data.error.message) || `Anthropic API error ${res.status}`);
  return data;
}

export function parseJSON(text) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const s = fenced ? fenced[1] : text;
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a < 0 || b < a) throw new Error('The AI reply was not in the expected format. Try again.');
  return JSON.parse(s.slice(a, b + 1));
}

// Downscale a photo to a JPEG (max edge 1568px, the size Claude reads best) and return base64.
export async function photoToBase64(file, maxEdge = 1568) {
  let source;
  try {
    source = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    source = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('That photo format could not be read. Try a JPEG or PNG.'));
      img.src = URL.createObjectURL(file);
    });
  }
  const w = source.width || source.naturalWidth;
  const h = source.height || source.naturalHeight;
  const scale = Math.min(1, maxEdge / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
  const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
  return { base64: dataUrl.split(',')[1], preview: dataUrl };
}

export const IDENTIFY_SYSTEM = `You identify physical music releases (vinyl, CD, cassette) from photos so they can be matched to an exact Discogs release.
Read every piece of printed or etched text that distinguishes one pressing from another: catalog numbers on spine, back and labels; barcodes (digits); label and distributor names; country of manufacture text ("Made in ..."); copyright/phonographic years; matrix/runout etchings; format notes (180g, Stereo, Mono, Club Edition, Reissue, Remastered); hype stickers.
Transcribe exactly what you see. Never guess a catalog number or barcode; leave it empty if unreadable.
Reply with ONLY a JSON object:
{"is_music_release": bool, "artist": string, "title": string, "label": string, "catalog_numbers": [string], "barcode": string, "country": string, "year": string, "format": "Vinyl"|"CD"|"Cassette"|"Other", "format_details": [string], "matrix_runout": [string], "other_text": string, "confidence": "high"|"medium"|"low", "advice": string}
"advice" is one short sentence on what extra photo would pin down the exact pressing, or "" if nothing is needed.`;

export const SUGGEST_SYSTEM = `You are a deep-knowledge record store owner and music historian advising a serious collector.
You get a profile of their record collection, the session players and producers who recur across it, and what they have actually been playing lately on the turntable. Weight recent plays heavily: they show where their ears are right now.
Propose areas worth exploring next: adjacent scenes, key session players or producers whose other work they'd like, labels, eras, or influences and descendants of artists they love.
Also propose YouTube viewing: a mix of great live performances and music education (documentaries, interviews, gear and technique breakdowns, theory or history explainers, producer deep-dives) tied to their collection.
Be specific and accurate: only recommend real, released albums, with exact title and original year. Do not recommend albums already in the collection list. For videos, never invent a URL or claim a specific upload exists; give a precise YouTube search query that will surface it.
Reply with ONLY a JSON object:
{"areas":[{"title": string, "why": string, "anchors": [string], "picks":[{"artist": string, "title": string, "year": number, "why": string}]}],
 "videos":[{"kind": "Live performance"|"Documentary"|"Interview"|"Lesson / technique"|"History / theory"|"Producer breakdown", "title": string, "search": string, "why": string}]}
Give 5 areas with 4 picks each, and 8 videos (at least 4 educational). "anchors" are 1-3 artists or people from their collection that the area grows out of. Keep each "why" to one or two sentences.`;
