// Fassung bei jeder Aenderung ueberall erhoehen (hier und in index.html), sonst mischt der Browser alte und neue Dateien.
import { Erkennung, anlernen } from './erkennung.js?v=4';
import { Mimik, MERKMALE, merkmale, ausdruckText } from './mimik.js?v=4';
import { Ausschnitt, kasten, strahl, inKamera, lageHilfe, rueckweg } from './ausschnitt.js?v=4';
import { Handybewegung } from './bewegung.js?v=4';
import { jaNeinFrage, auswahl } from './dialog.js?v=4';

const $ = (id) => document.getElementById(id);
const pause = (ms) => new Promise((f) => setTimeout(f, ms));
const THEMEN = ['Durst', 'Schmerzen', 'Anders liegen oder sitzen', 'Zu warm', 'Zu kalt', 'Müde', 'Toilette', 'Nähe', 'Musik oder Fernsehen', 'Etwas anderes'];

const werte = { themen: THEMEN, zeit: 8, kamera: 'user', ohneVorleser: false, kameraId: null, ruhe: null, erkennung: {}, ...JSON.parse(localStorage.getItem('mimik-stimme') ?? '{}') };
const sichern = () => localStorage.setItem('mimik-stimme', JSON.stringify(werte));

const handy = new Handybewegung(), ausschnitt = new Ausschnitt();
let erkennung = new Erkennung(werte.erkennung), mimik = new Mimik(werte.ruhe, werte.erkennung.schwelleLaecheln);
let beschaeftigt = false, stumm = false, abbrechen = null, warter = null, aufnahme = null;
const zuletztGesagt = {}; // Ausdruck -> Zeit
let lage = lageHilfe(null), letzteSeite = '';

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
  if (e === 'gesicht_weg') { piep(300, 220); sagen(`Ich sehe ihr Gesicht nicht mehr.${letzteSeite ? ` Zuletzt war es ${letzteSeite}.` : ''}`); return; }
  if (e === 'gesicht_da') { sagen('Ich sehe wieder ein Gesicht.'); return; }
  if (stumm) return;
  if (e === 'ja') sagen('Sie nickt.');
  if (e === 'nein') sagen('Sie schüttelt den Kopf.');
  if (e === 'augen_lange_zu') sagen('Ihre Augen sind schon länger zu.');
  if (e === 'augen_auf') sagen('Ihre Augen sind wieder offen.');
  if (e === 'mehrere') sagen('Ich sehe zwei Gesichter und warte.');
}
function ausdruckAnsagen(a) {
  const t = performance.now();
  if (stumm || beschaeftigt || speechSynthesis.speaking || a === 'neutral' || t - (zuletztGesagt[a] ?? -1e9) < 20000) return;
  zuletztGesagt[a] = t;
  sagen(ausdruckText(a));
}

// Wird das Handy in der Hand gehalten, hilft die App von selbst, bevor und nachdem das Gesicht aus dem Bild rutscht.
let bewegtZuletzt = -1e9, hilfeZuletzt = 0;
const kurzeHilfe = () => (lage.guete ? lage.kurz : rueckweg(handy.wohin(performance.now())) ?? lage.kurz);
function vonSelbstHelfen(t, tempo) {
  if (tempo > 1.5) bewegtZuletzt = t;
  if (lage.gut || beschaeftigt || speechSynthesis.speaking || t - bewegtZuletzt > 3000 || t - hilfeZuletzt < 4000) return;
  if (!lage.guete && !handy.wohin(t)) return; // ohne bekannte Richtung keine Daueransage
  hilfeZuletzt = t;
  sagen(kurzeHilfe());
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
    if (werte.ohneVorleser && !(vorgemerkt?.id === id && performance.now() - vorgemerkt.t < 5000)) {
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
taste('mimik', () => ablauf(async ({ sagen }) => sagen(`${erkennung.beschreibung(mimik.beschreibung())} ${lage.gut ? '' : lage.text}`)));
// Fuehrt beim Ausrichten: Je hoeher der Ton, desto besser die Mitte. Nochmal tippen bricht ab.
taste('suchen', () => ablauf(async ({ sagen }) => {
  const a = abbrechen, ende = performance.now() + 60000;
  await sagen('Ich helfe beim Ausrichten.');
  let gut = 0, zuletzt = '', wann = 0;
  while (!a.ja && performance.now() < ende) {
    piep(300 + 600 * lage.guete);
    gut = lage.gut && !lage.seite ? gut + 1 : 0;
    if (gut === 3) { navigator.vibrate?.([60, 80, 60]); await sagen('Gut im Bild. Bitte so bleiben.'); return; }
    if (!gut && (kurzeHilfe() !== zuletzt || performance.now() - wann > 4000)) { zuletzt = kurzeHilfe(); wann = performance.now(); await sagen(zuletzt); }
    await pause(500);
  }
  await sagen('Ich höre mit dem Ausrichten auf.');
}));
taste('stumm', () => {
  stumm = !stumm;
  $('stumm').textContent = stumm ? 'Mimik wieder ansagen' : 'Mimik stumm';
  sagen(stumm ? 'Mimik ist stumm. Wenn sie etwas möchte, melde ich mich trotzdem.' : 'Mimik wird wieder angesagt.');
});

// ---------- Einstellungen ----------
$('kameraVorn').onclick = () => (beschaeftigt ? ablauf() : kameraWechseln('user'));
$('kameraListe').onchange = () => { const id = $('kameraListe').value || null; if (beschaeftigt) ablauf(); else kameraWechseln(werte.kamera, id); };
$('kameraHinten').onclick = () => (beschaeftigt ? ablauf() : kameraWechseln('environment'));
// Nach jedem Seitenwechsel muss der Bildschirmvorleser wissen, wo es weitergeht.
function zeige(id, fokus) {
  for (const s of ['start', 'haupt', 'einstellungen']) $(s).hidden = s !== id;
  $(fokus).focus();
  scrollTo(0, 0);
}
$('auf').onclick = () => {
  history.pushState('einstellungen', ''); // damit die Zurueck-Geste hier schliesst und nicht die App
  zeige('einstellungen', 'titelEinstellungen');
  $('themen').value = werte.themen.join('\n'); $('ohneVorleser').checked = werte.ohneVorleser;
  if (![...$('zeit').options].some((o) => Number(o.value) === werte.zeit)) $('zeit').add(new Option(`${werte.zeit} Sekunden`, werte.zeit));
  $('zeit').value = werte.zeit;
};
$('zu').onclick = () => history.back();
addEventListener('popstate', () => {
  if ($('einstellungen').hidden) return;
  const liste = $('themen').value.split('\n').map((z) => z.trim()).filter(Boolean);
  werte.themen = liste.length ? liste : THEMEN;
  werte.zeit = Math.min(30, Math.max(3, Number($('zeit').value) || 8));
  werte.ohneVorleser = $('ohneVorleser').checked;
  sichern();
  zeige('haupt', 'auf');
});
$('hilfe').onclick = () => ablauf(async ({ sagen }) => {
  for (const satz of [
    'So geht es.',
    'Ja-Nein-Frage: Stell zuerst deine Frage und tippe dann. Nach dem Ton warte ich auf Nicken oder Kopfschütteln.',
    'Auswahl vorlesen: Ich lese Themen vor. Sie nickt beim passenden und bestätigt es noch einmal.',
    'Wie schaut sie: Ich beschreibe ihr Gesicht, zum Beispiel lächelnd, traurig oder ratlos. Das ist nur ein Eindruck. Frag im Zweifel nach.',
    'Zum Zielen: Halte das Handy hochkant mit beiden Händen vor deine Brust, die Kamera zu ihr, und dreh dich mit dem ganzen Körper zu ihr. Eine Armlänge Abstand ist gut.',
    'Gesicht suchen: Ich helfe dir, die Kamera auszurichten. Rechts und links gelten aus Blickrichtung der Kamera. Je höher der Ton, desto besser.',
    'Mimik stumm: Ich sage Nicken und Lächeln nicht mehr von selbst an.',
    'Wenn sie ihre Augen etwa zwei Sekunden schließt und wieder öffnet, melde ich: Sie möchte etwas.',
    'Während ich spreche oder warte, bricht jede Taste ab.']) await sagen(satz);
});
$('lernenWeg').onclick = () => { werte.erkennung = {}; werte.ruhe = null; sichern(); erkennung = new Erkennung(); mimik = new Mimik(); sagen('Die Standardwerte gelten wieder.'); };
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
  werte.erkennung = { ...werte.erkennung, ...erg.einstellungen };
  if (auf.ruhe.length >= 15) { // ihr ruhiges Gesicht als Vergleich, zum Beispiel bei haengenden Mundwinkeln
    const alle = auf.ruhe.map((s) => merkmale(s.b));
    werte.ruhe = Object.fromEntries(Object.keys(MERKMALE).map((n) => [n, alle.map((m) => m[n]).sort((x, y) => x - y)[alle.length >> 1]]));
  }
  sichern();
  erkennung = new Erkennung(werte.erkennung); mimik = new Mimik(werte.ruhe, werte.erkennung.schwelleLaecheln);
  await sagen(erg.hinweise.length ? `${erg.hinweise.join(' ')} Dafür bleiben die bisherigen Werte.` : 'Fertig. Ich habe alles erkannt.');
});

// ---------- Kamera ----------
export function messwert(erg, t, { gesichter }) {
  if (gesichter !== 1) return { t, gesichter };
  const m = erg.facialTransformationMatrixes[0].data; // spaltenweise
  const b = Object.fromEntries(erg.faceBlendshapes[0].categories.map((c) => [c.categoryName, c.score]));
  return {
    t, gesichter: 1, b,
    R: [0, 1, 2].map((r) => [0, 1, 2].map((c) => m[c * 4 + r])),
    laecheln: (b.mouthSmileLeft + b.mouthSmileRight) / 2, augeL: b.eyeBlinkLeft, augeR: b.eyeBlinkRight,
  };
}
// art: 'user' = vordere Kamera, 'environment' = hintere Kamera
// art: 'user' = vordere Kamera, 'environment' = hintere Kamera
async function oeffneKamera(art, genau = false) {
  const video = $('kamera');
  // Viele Handys geben die zweite Kamera erst frei, wenn die erste aus ist.
  video.srcObject?.getTracks().forEach((s) => s.stop());
  const strom = await navigator.mediaDevices.getUserMedia({ video: { ...(werte.kameraId ? { deviceId: genau ? { exact: werte.kameraId } : werte.kameraId } : { facingMode: genau ? { exact: art } : art }), width: { ideal: 1280 }, height: { ideal: 720 } } });
  const spur = strom.getVideoTracks()[0];
  spur.onended = () => { piep(300, 220, 300, 220); sagen('Die Kamera ist ausgefallen. Bitte die App neu starten.'); };
  video.srcObject = strom;
  await video.play();
  // So weit wie moeglich: Je mehr im Bild ist, desto weniger muss man zielen. Den Rest macht der Zoom.
  const kann = spur.getCapabilities?.() ?? {}, wunsch = {};
  if (kann.zoom?.min < 1) wunsch.zoom = kann.zoom.min;
  if (kann.focusMode?.includes('continuous')) wunsch.focusMode = 'continuous';
  if (Object.keys(wunsch).length) await spur.applyConstraints({ advanced: [wunsch] }).catch(console.warn);
  werte.kamera = spur.getSettings().facingMode || art; sichern();
  beschrifte();
  kameraliste(); // nicht abwarten, manche Browser antworten hier nie
}
async function kameraliste() {
  const kameras = (await navigator.mediaDevices.enumerateDevices().catch(() => [])).filter((g) => g.kind === 'videoinput' && g.deviceId);
  $('alleKameras').hidden = kameras.length < 3;
  $('kameraListe').replaceChildren(new Option('Automatisch', ''), ...kameras.map((g, i) => new Option(`Kamera ${i + 1}: ${/front/i.test(g.label) ? 'vorne' : /back|rear|rück/i.test(g.label) ? 'hinten' : g.label || 'unbekannt'}`, g.deviceId)));
  $('kameraListe').value = werte.kameraId ?? '';
}
function beschrifte() {
  const hinten = werte.kamera === 'environment';
  $('kamera').classList.toggle('hinten', hinten);
  $('kameraVorn').setAttribute('aria-pressed', !hinten);
  $('kameraHinten').setAttribute('aria-pressed', hinten);
}
const kameraName = () => (werte.kamera === 'environment' ? 'Hintere Kamera.' : 'Vordere Kamera.');

async function kameraWechseln(ziel, id = null) {
  const bisher = werte.kamera, bisherId = werte.kameraId;
  if (ziel === bisher && id === bisherId) { sagen(`${kameraName()} ${lage.text}`); return; }
  beschaeftigt = true; // solange keine Ansagen und keine zweite Umschaltung
  try {
    let gewechselt = true;
    werte.kameraId = id;
    try { await oeffneKamera(ziel, true); }
    catch (x) { console.warn(x); gewechselt = false; werte.kameraId = bisherId; await oeffneKamera(bisher); }
    mimik.leeren();
    erkennung = new Erkennung(werte.erkennung); // alte Kopfhaltung gilt nicht mehr
    handy.neu(); abstaende = []; ausschnitt.neu();
    lage = lageHilfe(null); letzteSeite = '';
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
  if ($('los').ariaDisabled === 'true') return; // nicht disabled, sonst verliert der Vorleser die Taste
  $('los').ariaDisabled = 'true';
  let geduld;
  ton ??= new AudioContext();
  sensor ??= starteSensor();
  try {
    sagen('Ich starte. Einen Moment.');
    const video = $('kamera');
    await sensor;
    await oeffneKamera(werte.kamera);
    geduld = setInterval(() => sagen('Ich lade noch.'), 8000);
    const modell = await ladeModell();
    clearInterval(geduld);
    $('videoplatz').append(video);
    zeige('haupt', 'titel');
    const leinwand = Object.assign(document.createElement('canvas'), { width: 384, height: 384 }), stift = leinwand.getContext('2d');
    sperreWach();

    let letztesBild = -1, letzteZeit = 0, letzteAnzeige = 0, fehler = 0;
    setInterval(() => {
      if (video.readyState < 2 || video.currentTime === letztesBild || document.hidden) return;
      letztesBild = video.currentTime;
      try {
        const t = performance.now(), tBild = bildzeit(t, letztesBild);
        const B = video.videoWidth, H = video.videoHeight, a = ausschnitt.naechster(B, H), verfolgt = !!ausschnitt.ziel;
        stift.fillStyle = '#000'; stift.fillRect(0, 0, 384, 384);
        const m = 384 / a.s;
        stift.drawImage(video, (a.s / 2 - a.x) * m, (a.s / 2 - a.y) * m, B * m, H * m);
        const erg = modell.detectForVideo(leinwand, t), kaesten = erg.faceLandmarks.map((p) => kasten(p, a));
        const fund = ausschnitt.melde(kaesten);
        if (verfolgt && !ausschnitt.ziel) warter?.('weg'); // ein neu gefundenes Gesicht darf nicht fuer sie antworten
        if (!fund) return;
        const s = messwert(erg, t, fund);
        if (s.R) {
          s.K = inKamera(s.R, a, B, H);
          s.handy = handy.bild(tBild, s.K, werte.kamera === 'environment', screen.orientation?.angle ?? 0);
        }
        // Kurze Aussetzer nicht als verloren melden.
        if (fund.index >= 0) { lage = lageHilfe(kaesten[fund.index], B, H); letzteSeite = lage.seite; }
        else if (!ausschnitt.ziel) lage = lageHilfe(null);
        if (s.handy) handy.merke(t, strahl(kaesten[fund.index], B, H));
        const neu = s.b ? mimik.messwert(t, s.b) : null;
        if (aufnahme && s.gesichter === 1) aufnahme.push(s);
        for (const e of erkennung.messwert(s)) ereignis(e);
        if (neu) ausdruckAnsagen(neu);
        vonSelbstHelfen(t, handy.tempo(t));
        if (!$('einstellungen').hidden && t - letzteAnzeige > 500) {
          letzteAnzeige = t;
          $('werte').textContent = `${lage.text}\nBilder je Sekunde: ${Math.round(1000 / (t - letzteZeit))}   Gesichter: ${s.gesichter}   Zoom: ${(Math.max(B, H) / a.s).toFixed(1)}` +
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
    clearInterval(geduld);
    $('los').ariaDisabled = 'false';
    sagen(x.name === 'NotAllowedError' ? 'Die Kamera ist nicht erlaubt. Bitte freigeben und noch einmal starten.' : 'Der Start hat nicht geklappt. Bitte noch einmal versuchen.');
  }
};
