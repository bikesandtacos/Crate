// Barcode scanning with ZXing (live camera, photo fallback). Free: no AI involved.
import { esc } from './core.js';

const ZXING = 'https://cdn.jsdelivr.net/npm/@zxing/library@0.21.3/umd/index.min.js';
let loading = null;
function loadZXing() {
  if (window.ZXing) return Promise.resolve(window.ZXing);
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = ZXING; s.async = true;
      s.onload = () => (window.ZXing ? resolve(window.ZXing) : reject(new Error('Scanner failed to load.')));
      s.onerror = () => { loading = null; reject(new Error('Scanner failed to load. Check your connection.')); };
      document.head.appendChild(s);
    });
  }
  return loading;
}
function hints(Z) {
  const h = new Map();
  h.set(Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.UPC_A, Z.BarcodeFormat.EAN_8, Z.BarcodeFormat.UPC_E]);
  h.set(Z.DecodeHintType.TRY_HARDER, true);
  return h;
}

// Opens a full-screen scanner. Resolves with the barcode digits, or null if cancelled.
export function scanBarcode() {
  return new Promise((resolve) => {
    const ov = document.createElement('div');
    ov.className = 'scanner';
    ov.innerHTML = `
      <div class="sc-top"><b>Scan the barcode</b><button class="sc-x" aria-label="Close scanner">×</button></div>
      <div class="sc-view"><video playsinline muted></video><span class="sc-frame"></span></div>
      <p class="sc-msg">Point the camera at the barcode on the back cover.</p>
      <div class="sc-foot">
        <label class="btn"><input type="file" accept="image/*" hidden>Use a photo instead</label>
        <span class="small">or type it: <input class="sc-type" inputmode="numeric" placeholder="digits" aria-label="Barcode digits"></span>
      </div>`;
    document.body.appendChild(ov);
    const video = ov.querySelector('video');
    const msg = ov.querySelector('.sc-msg');
    let reader = null; let done = false;
    const finish = (code) => {
      if (done) return; done = true;
      try { reader && reader.reset(); } catch { /* ignore */ }
      ov.remove();
      resolve(code ? String(code).replace(/\D/g, '') : null);
    };
    ov.querySelector('.sc-x').onclick = () => finish(null);
    ov.querySelector('.sc-type').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.value.replace(/\D/g, '').length >= 8) finish(e.target.value); });
    ov.querySelector('.sc-type').addEventListener('change', (e) => { if (e.target.value.replace(/\D/g, '').length >= 8) finish(e.target.value); });

    loadZXing().then((Z) => {
      reader = new Z.BrowserMultiFormatReader(hints(Z));
      ov.querySelector('input[type=file]').addEventListener('change', async (e) => {
        const f = e.target.files[0]; if (!f) return;
        msg.textContent = 'Reading the photo…';
        const url = URL.createObjectURL(f);
        try { const r = await reader.decodeFromImageUrl(url); finish(r.getText()); }
        catch { msg.textContent = 'No barcode found in that photo. Try closer, flat and well lit, or type the digits.'; }
        URL.revokeObjectURL(url);
      });
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { msg.textContent = 'Live camera isn’t available here. Use a photo or type the digits.'; return; }
      reader.decodeFromConstraints({ video: { facingMode: { ideal: 'environment' } } }, video, (result) => {
        if (result && !done) { if (navigator.vibrate) navigator.vibrate(60); finish(result.getText()); }
      }).catch(() => { msg.innerHTML = `${esc('Camera access was blocked.')} Allow the camera for this site, or use a photo or type the digits.`; });
    }).catch((e) => { msg.textContent = e.message + ' You can type the digits instead.'; });
  });
}
