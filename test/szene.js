// Nur zum Pruefen im Browser: ersetzt Kamera und Bewegungssensor durch eine Szene mit einem Foto.
// Aufruf in der Konsole vor "Starten": await (await import('/test/szene.js')).default(fotoAdresse)
export default async function szene(foto) {
  const S = window.S = { log: [], fehler: [], basis: 0, hoehe: 300, leer: false, zweites: false, wackel: false, wuensche: [], gier: 0 };
  addEventListener('error', (e) => S.fehler.push(e.message));
  addEventListener('unhandledrejection', (e) => S.fehler.push(String(e.reason)));
  DeviceOrientationEvent.requestPermission = async () => 'granted';
  const P = (await import('/bewegung.js?v=4')).Handybewegung.prototype, orig = P.bild;
  P.bild = function (...a) { S.handy = this; return orig.apply(this, a); };
  const bild = await createImageBitmap(await (await fetch(foto)).blob());
  navigator.mediaDevices.enumerateDevices = async () => ['front', 'back', 'back'].map((n, i) => ({ kind: 'videoinput', deviceId: 'k' + i, label: `camera ${i}, facing ${n}` }));
  navigator.mediaDevices.getUserMedia = async ({ video }) => {
    S.angefragt = JSON.stringify(video);
    const art = video.facingMode?.exact ?? video.facingMode ?? 'environment';
    const c = Object.assign(document.createElement('canvas'), { width: 1280, height: 720 }), x = c.getContext('2d');
    const f = 640 / Math.tan(31.5 * Math.PI / 180);
    let n = 0;
    const mal = () => {
      x.fillStyle = '#777'; x.fillRect(0, 0, 1280, 720);
      if (S.leer) return;
      const h = S.hoehe, w = h * bild.width / bild.height, px = 640 + f * Math.tan(S.gier * Math.PI / 180);
      if (Math.abs(S.gier) < 60) x.drawImage(bild, px - w / 2, 360 - h * 0.25 + (n++ % 2), w, h);
      if (S.zweites) x.drawImage(bild, px + 350 - w / 2, 360 - h * 0.25, w, h);
    };
    mal(); setInterval(mal, 40);
    const s = c.captureStream(25), t = s.getVideoTracks()[0];
    t.getSettings = () => ({ facingMode: art });
    t.getCapabilities = () => ({ zoom: { min: 0.5, max: 5 }, focusMode: ['manual', 'continuous'] });
    t.applyConstraints = async (k) => { S.wuensche.push(JSON.stringify(k)); };
    return s;
  };
  new MutationObserver(() => S.log.push(document.getElementById('status').textContent)).observe(document.getElementById('status'), { childList: true });
  setInterval(() => {
    S.gier = S.basis + (S.wackel ? 7 * Math.sin(performance.now() / 1000 * Math.PI) : 0);
    dispatchEvent(Object.assign(new Event('deviceorientation'), { alpha: (S.gier + 360) % 360, beta: 90, gamma: 0 }));
  }, 16);
  S.w = (ms) => new Promise((r) => setTimeout(r, ms));
  S.k = (id) => document.getElementById(id).click();
  S.werte = () => `${document.getElementById('werte').textContent.replaceAll('\n', ' | ')} [${S.handy?.guete?.toFixed(2)}, ${Math.round(S.handy?.verzug)} ms]`;
  S.neu = () => S.log.splice(0);
  return S;
}
