// Fassung bei jeder Aenderung ueberall erhoehen (hier und in index.html), sonst mischt der Browser alte und neue Dateien.
import { Erkennung, anlernen } from './erkennung.js?v=3';
import { Handybewegung } from './bewegung.js?v=3';
import { jaNeinFrage, auswahl } from './dialog.js?v=3';

const $ = (id) => document.getElementById(id);
const pause = (ms) => new Promise((f) => setTimeout(f, ms));
const THEMEN = ['Durst', 'Schmerzen', 'Anders liegen oder sitzen', 'Zu warm', 'Zu kalt', 'Müde', 'Toilette', 'Nähe', 'Musik oder Fernsehen', 'Etwas anderes'];

const werte = { themen: THEMEN, zeit: 8, kamera: 'user', erstAnsagen: true, erkennung: {}, ...JSON.parse(localStorage.getItem('mimik-stimme') ?? '{}') };
const sichern = () => localStorage.setItem('mimik-stimme', JSON.stringify(werte));

const handy = new Handybewegung();
let erkennung = new Erkennung(werte.erkennung);
let beschaeftigt = false, stumm = false, abbrechen = null, warter = null, aufnahme = null, letztesLaecheln = -1e9;
let lage = { text: 'Kein Gesicht im Bild', gut: false };

// ---------- Sprache und Toene ----------
let ton;
function piep(...hz) {
  hz.forEach((f, i) => {
    const o = ton.createOscillator(), g = ton.createGain(), t = ton.currentTime + i * 0.16;
    o.frequency.value = f; g.gain.setValueAtTime(0.15, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
    o.connect(g).connect(ton.destination); o.start(t); o.stop(t + 0.16);
  });
}
function sagen(text) {
  $('status').textContent = text;
  speechSynthesis.cancel();
  return new Promise((fertig) => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'de-DE'; u.rate = 0.95;
    u.voice = speechSynthesis.getVoices().find((v) => v.lang.replace('_', '-').startsWith('de')) ?? null;
    // Manche Geraete melden das Ende nicht. Dann geht es nach geschaetzter Dauer weiter.
    const notfall = setTimeout(fertig, 2500 + text.length * 110);
    u.onend = u.onerror = () => { clearTimeout(notfall); fertig(); };
    speechSynthesis.speak(u);
  });
}

// ---------- Ereignisse ----------
function ereignis(e) {
  if (warter && ['ja', 'nein', 'unklar'].includes(e)) { warter(e); return; }
  if (warter && e === 'gesicht_weg') { warter('weg'); return; }
  if (warter && ['mehrere', 'wackelt'].includes(e)) { warter(e); return; }
  if (beschaeftigt || speechSynthesis.speaking && e !== 'ruf') return;
  if (e === 'ruf') { piep(660, 880, 660, 880); sagen('Sie möchte etwas.'); return; }
  if (e === 'gesicht_weg') { piep(300, 220); sagen('Ich sehe ihr Gesicht nicht mehr.'); return; }
  if (e === 'gesicht_da') { sagen('Ich sehe sie wieder.'); return; }
  if (stumm) return;
  if (e === 'ja') sagen('Sie nickt.');
  if (e === 'nein') sagen('Sie schüttelt den Kopf.');
  if (e === 'augen_lange_zu') sagen('Ihre Augen sind schon länger zu.');
  if (e === 'augen_auf') sagen('Ihre Augen sind wieder offen.');
  if (e === 'mehrere') sagen('Ich sehe zwei Gesichter und warte.');
  if (e === 'laechelt' && performance.now() - letztesLaecheln > 15000) { letztesLaecheln = performance.now(); sagen('Sie lächelt.'); }
}

function warten(ms) {
  if (abbrechen?.ja) return Promise.resolve('abbruch');
  if (erkennung.weg || !erkennung.letzter && !erkennung.mehrere) return Promise.resolve('weg');
  if (erkennung.mehrere) return Promise.resolve('mehrere');
  if (erkennung.wackelt) return Promise.resolve('wackelt');
  erkennung.leeren();
  piep(520);
  return new Promise((f) => {
    const uhr = setTimeout(() => warter?.(null), ms);
    warter = (a) => { clearTimeout(uhr); warter = null; f(a); };
  });
}

async function ablauf(fn) {
  if (beschaeftigt) { // jede Taste bricht einen laufenden Dialog ab
    if (abbrechen) abbrechen.ja = true;
    warter?.('abbruch');
    speechSynthesis.cancel();
    return;
  }
  const a = abbrechen = { ja: false };
  beschaeftigt = true;
  const rede = async (t) => { if (!a.ja) await sagen(t); };
  try { await fn({ sagen: rede, warten, zeit: werte.zeit * 1000, themen: werte.themen }); }
  finally {
    if (a.ja) await sagen('Abgebrochen.');
    beschaeftigt = false; abbrechen = null;
  }
}

// ---------- Tasten ----------
let vorgemerkt = null;
function taste(id, fn) {
  $(id).onclick = () => {
    if (beschaeftigt) { ablauf(); return; }
    if (werte.erstAnsagen && !(vorgemerkt?.id === id && performance.now() - vorgemerkt.t < 5000)) {
      vorgemerkt = { id, t: performance.now() };
      sagen($(id).textContent);
      return;
    }
    vorgemerkt = null;
    fn();
  };
}
taste('frage', () => ablauf(jaNeinFrage));
taste('auswahl', () => ablauf(auswahl));
taste('mimik', () => ablauf(async ({ sagen }) => sagen(`${erkennung.beschreibung()} ${lage.gut ? '' : lage.text}`)));
taste('stumm', () => {
  stumm = !stumm;
  $('stumm').textContent = stumm ? 'Mimik wieder ansagen' : 'Mimik stumm';
  sagen(stumm ? 'Mimik ist stumm. Wenn sie etwas möchte, melde ich mich trotzdem.' : 'Mimik wird wieder angesagt.');
});

// ---------- Einstellungen ----------
$('kameraVorn').onclick = () => (beschaeftigt ? ablauf() : kameraWechseln('user'));
$('kameraHinten').onclick = () => (beschaeftigt ? ablauf() : kameraWechseln('environment'));
$('auf').onclick = () => {
  $('haupt').hidden = true; $('einstellungen').hidden = false;
  $('themen').value = werte.themen.join('\n'); $('zeit').value = werte.zeit; $('erstAnsagen').checked = werte.erstAnsagen;
};
$('zu').onclick = () => {
  const liste = $('themen').value.split('\n').map((z) => z.trim()).filter(Boolean);
  werte.themen = liste.length ? liste : THEMEN;
  werte.zeit = Math.min(30, Math.max(3, Number($('zeit').value) || 8));
  werte.erstAnsagen = $('erstAnsagen').checked;
  sichern();
  $('einstellungen').hidden = true; $('haupt').hidden = false;
};
$('lernenWeg').onclick = () => { werte.erkennung = {}; sichern(); erkennung = new Erkennung(); sagen('Die Standardwerte gelten wieder.'); };
$('lernen').onclick = () => ablauf(async ({ sagen }) => {
  const a = abbrechen, auf = {};
  await sagen('Ich stelle mich auf ihre Bewegungen ein. Nach jedem Ton bitte mitmachen.');
  for (const [name, text, ms] of [
    ['ruhe', 'Bitte ruhig zum Handy schauen.', 4000],
    ['nicken', 'Bitte mehrmals nicken.', 6000],
    ['schuetteln', 'Bitte mehrmals den Kopf schütteln.', 6000],
    ['laecheln', 'Bitte lächeln.', 4000],
    ['augen', 'Bitte die Augen schließen, bis es wieder piept.', 4000],
    ['freund', 'Bitte zu deinem Partner schauen.', 4000]]) {
    await sagen(text);
    if (a.ja) return;
    piep(520); aufnahme = auf[name] = [];
    await pause(ms);
    aufnahme = null; piep(390);
    if (a.ja) return;
  }
  const erg = anlernen(auf);
  werte.erkennung = { ...werte.erkennung, ...erg.einstellungen }; sichern();
  erkennung = new Erkennung(werte.erkennung);
  await sagen(erg.hinweise.length ? `${erg.hinweise.join(' ')} Dafür bleiben die bisherigen Werte.` : 'Fertig. Ich habe alles erkannt.');
});

// ---------- Kamera ----------
export function messwert(erg, t) {
  const n = erg.faceLandmarks.length;
  if (n !== 1) return { t, gesichter: n };
  const m = erg.facialTransformationMatrixes[0].data; // spaltenweise
  const b = Object.fromEntries(erg.faceBlendshapes[0].categories.map((c) => [c.categoryName, c.score]));
  return {
    t, gesichter: 1,
    R: [0, 1, 2].map((r) => [0, 1, 2].map((c) => m[c * 4 + r])),
    laecheln: (b.mouthSmileLeft + b.mouthSmileRight) / 2, augeL: b.eyeBlinkLeft, augeR: b.eyeBlinkRight,
  };
}
export function bildlage(punkte) {
  if (!punkte) return { text: 'Kein Gesicht im Bild.', gut: false };
  const x = punkte.map((p) => p.x), y = punkte.map((p) => p.y);
  const l = Math.min(...x), r = Math.max(...x), o = Math.min(...y), u = Math.max(...y);
  if (l < 0.02 || r > 0.98 || o < 0.02 || u > 0.98) return { text: 'Das Gesicht ist am Rand. Bitte das Handy langsam drehen oder kippen.', gut: false };
  if (Math.max(r - l, u - o) < 0.15) return { text: 'Das Gesicht ist weit weg. Bitte das Handy näher stellen.', gut: false };
  return { text: 'Das Gesicht ist gut im Bild.', gut: true };
}

// art: 'user' = vordere Kamera, 'environment' = hintere Kamera
async function oeffneKamera(art, genau = false) {
  const video = $('kamera');
  // Viele Handys geben die zweite Kamera erst frei, wenn die erste aus ist.
  video.srcObject?.getTracks().forEach((s) => s.stop());
  const strom = await navigator.mediaDevices.getUserMedia({ video: { facingMode: genau ? { exact: art } : art, width: { ideal: 640 }, height: { ideal: 480 } } });
  const spur = strom.getVideoTracks()[0];
  spur.onended = () => { piep(300, 220, 300, 220); sagen('Die Kamera ist ausgefallen. Bitte die App neu starten.'); };
  video.srcObject = strom;
  await video.play();
  werte.kamera = spur.getSettings().facingMode || art; sichern();
  beschrifte();
}
function beschrifte() {
  const hinten = werte.kamera === 'environment';
  $('kamera').classList.toggle('hinten', hinten);
  $('kameraVorn').setAttribute('aria-pressed', !hinten);
  $('kameraHinten').setAttribute('aria-pressed', hinten);
}
const kameraName = () => (werte.kamera === 'environment' ? 'Hintere Kamera.' : 'Vordere Kamera.');

async function kameraWechseln(ziel) {
  const bisher = werte.kamera;
  if (ziel === bisher) { sagen(`${kameraName()} ${lage.text}`); return; }
  beschaeftigt = true; // solange keine Ansagen und keine zweite Umschaltung
  try {
    let gewechselt = true;
    try { await oeffneKamera(ziel, true); }
    catch (x) { console.warn(x); gewechselt = false; await oeffneKamera(bisher); }
    erkennung = new Erkennung(werte.erkennung); // alte Kopfhaltung gilt nicht mehr
    handy.neu(); abstaende = [];
    lage = bildlage();
    await pause(1500);
    await sagen(gewechselt ? `${kameraName()} ${lage.text}` : 'Diese Kamera finde ich nicht. Es bleibt bei der bisherigen.');
  } catch (x) {
    console.error(x);
    piep(300, 220, 300, 220);
    await sagen('Die Kamera startet nicht. Bitte die App neu starten.');
  } finally { beschaeftigt = false; }
}

// Bewegungssensor. Das iPhone fragt dafuer nach Erlaubnis, und zwar nur direkt beim Tippen.
let sensorVerboten = false;
async function starteSensor() {
  try {
    if (!window.DeviceOrientationEvent) return;
    if (DeviceOrientationEvent.requestPermission && await DeviceOrientationEvent.requestPermission() !== 'granted') { sensorVerboten = true; return; }
    addEventListener('deviceorientation', (e) => handy.sensor(e.timeStamp, e.alpha, e.beta, e.gamma));
  } catch (x) { console.warn(x); } // ohne Sensor geht es wie mit stehendem Handy
}
// Gleichmaessige Bildzeit aus der Uhr des Videostroms. Der feste Rest wird in bewegung.js als Verzug gesucht.
// requestVideoFrameCallback taugt hier nicht: Es stockt, solange das Kamerabild nicht sichtbar ist.
let abstaende = [];
function bildzeit(jetzt, videozeit) {
  abstaende.push(jetzt - videozeit * 1000);
  if (abstaende.length > 50) abstaende.shift();
  return videozeit * 1000 + Math.min(...abstaende);
}

async function sperreWach() { try { await navigator.wakeLock?.request('screen'); } catch { /* nicht verfuegbar */ } }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && ton) sperreWach(); });

export async function ladeModell(pfad = 'vendor/') {
  const { FaceLandmarker, FilesetResolver } = await import('./vendor/vision_bundle.mjs');
  const dateien = await FilesetResolver.forVisionTasks(new URL(pfad + 'wasm', location.href).href);
  const opt = (delegate) => ({
    baseOptions: { modelAssetPath: pfad + 'face_landmarker.task', delegate }, runningMode: 'VIDEO', numFaces: 2,
    minFaceDetectionConfidence: 0.3, // sonst werden kleinere Gesichter (auch das zweite) uebersehen
    outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true,
  });
  try { return await FaceLandmarker.createFromOptions(dateien, opt('GPU')); }
  catch { return FaceLandmarker.createFromOptions(dateien, opt('CPU')); }
}

let sensor = null;
$('los').onclick = async () => {
  $('los').disabled = true;
  ton ??= new AudioContext();
  sensor ??= starteSensor();
  try {
    sagen('Ich starte. Einen Moment.');
    const video = $('kamera');
    await sensor;
    await oeffneKamera(werte.kamera);
    const modell = await ladeModell();
    $('videoplatz').append(video);
    $('start').hidden = true; $('haupt').hidden = false;
    sperreWach();

    let letztesBild = -1, letzteZeit = 0, fehler = 0;
    setInterval(() => {
      if (video.readyState < 2 || video.currentTime === letztesBild || document.hidden) return;
      letztesBild = video.currentTime;
      try {
        const t = performance.now(), tBild = bildzeit(t, letztesBild), erg = modell.detectForVideo(video, t), s = messwert(erg, t);
        if (s.R) s.handy = handy.bild(tBild, s.R, werte.kamera === 'environment', screen.orientation?.angle ?? 0);
        lage = bildlage(erg.faceLandmarks[0]);
        if (aufnahme && s.gesichter === 1) aufnahme.push(s);
        for (const e of erkennung.messwert(s)) ereignis(e);
        if (!$('einstellungen').hidden) {
          $('werte').textContent = `${lage.text}\nBilder je Sekunde: ${Math.round(1000 / (t - letzteZeit))}   Gesichter: ${s.gesichter}` +
            (s.R ? `\nLächeln ${s.laecheln.toFixed(2)}   Auge links ${s.augeL.toFixed(2)}   Auge rechts ${s.augeR.toFixed(2)}` +
              (s.handy ? `\nHandy bewegt sich ${s.handy.tempo.toFixed(0)} Grad   Ausgleich ${s.handy.sicher ? 'funktioniert' : 'noch nicht bestätigt'}` : `\nBewegungssensor ${sensorVerboten ? 'nicht erlaubt' : 'nicht vorhanden'}`) : '');
        }
        letzteZeit = t; fehler = 0;
      } catch (x) {
        console.error(x);
        if (++fehler === 20) { piep(300, 220, 300, 220); sagen('Die Erkennung ist ausgefallen. Bitte die App neu starten.'); }
      }
    }, 66);
    await pause(1500);
    await sagen(`Bereit. ${kameraName()} ${lage.text}${sensorVerboten ? ' Der Bewegungssensor ist nicht erlaubt. Bitte das Handy hinstellen.' : ''}`);
  } catch (x) {
    console.error(x);
    $('los').disabled = false;
    sagen(x.name === 'NotAllowedError' ? 'Die Kamera ist nicht erlaubt. Bitte freigeben und noch einmal starten.' : 'Der Start hat nicht geklappt. Bitte noch einmal versuchen.');
  }
};
