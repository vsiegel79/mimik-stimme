import test from 'node:test';
import assert from 'node:assert/strict';
import { Erkennung, anlernen, relativ } from '../erkennung.js';
import { Handybewegung, handyMatrix, kameraMatrix } from '../bewegung.js';
import { Mimik, ausdruck, merkmale } from '../mimik.js';
import { Ausschnitt, strahl, rueckweg, inKamera, lageHilfe } from '../ausschnitt.js';
import { jaNeinFrage, auswahl } from '../dialog.js';

const r = Math.PI / 180;
const mul = (A, B) => A.map((z) => [0, 1, 2].map((c) => z[0] * B[0][c] + z[1] * B[1][c] + z[2] * B[2][c]));
const X = (g) => [[1, 0, 0], [0, Math.cos(g * r), -Math.sin(g * r)], [0, Math.sin(g * r), Math.cos(g * r)]];
const Y = (g) => [[Math.cos(g * r), 0, Math.sin(g * r)], [0, 1, 0], [-Math.sin(g * r), 0, Math.cos(g * r)]];
const Z = (g) => [[Math.cos(g * r), -Math.sin(g * r), 0], [Math.sin(g * r), Math.cos(g * r), 0], [0, 0, 1]];
const I = X(0);
const rausch = (i, a) => Math.sin(i * 12.9898) * a;

// f(t) liefert Abweichungen vom Ruhezustand; lage = Haltung des Kopfs zur Kamera
function folge(dauer, f = () => ({}), { lage = I, start = 0 } = {}) {
  const aus = [];
  for (let t = 0, i = 0; t < dauer; t += 66, i++) {
    const v = { nick: 0, dreh: 0, laecheln: 0.05, auge: 0.1, gesichter: 1, ...f(t) };
    aus.push({ t: start + t, gesichter: v.gesichter, laecheln: v.laecheln, augeL: v.auge, augeR: v.auge,
      R: mul(lage, mul(Y(v.dreh + rausch(i, 0.3)), X(v.nick + rausch(i + 7, 0.3)))) });
  }
  return aus;
}
const lauf = (e, s) => s.flatMap((m) => e.messwert(m));
const welle = (t, a) => t > 2000 && t < 4000 ? a * Math.sin((t - 2000) / 1000 * 2 * Math.PI) : 0;

const lagen = { vorn: I, 'von der Seite': Y(30), 'von unten': X(-25), 'liegend, Kopf gekippt': mul(Z(40), X(15)), 'quer': Z(90) };
for (const [name, lage] of Object.entries(lagen)) {
  test(`Nicken = Ja, ${name}`, () => assert.deepEqual(lauf(new Erkennung(), folge(5000, (t) => ({ nick: welle(t, 8) }), { lage })), ['ja']));
  test(`Kopfschuetteln = Nein, ${name}`, () => assert.deepEqual(lauf(new Erkennung(), folge(5000, (t) => ({ dreh: welle(t, 12) }), { lage })), ['nein']));
}
test('Ruhe und leichtes Zittern melden nichts', () =>
  assert.deepEqual(lauf(new Erkennung(), folge(20000, (t) => ({ nick: 1.5 * Math.sin(t / 60), dreh: 1.5 * Math.sin(t / 70) }))), []));
test('Einmal wegschauen und dort bleiben ist keine Antwort', () =>
  assert.deepEqual(lauf(new Erkennung(), folge(9000, (t) => ({ dreh: t > 3000 ? 30 : 0 }))), []));
test('Einmal nach unten und zurueck ist keine Antwort', () =>
  assert.deepEqual(lauf(new Erkennung(), folge(6000, (t) => ({ nick: t > 2000 && t < 3000 ? 15 : 0 }))), []));
test('Nicken geht auch nach neuer Kopfhaltung', () =>
  assert.deepEqual(lauf(new Erkennung(), folge(12000, (t) => ({ dreh: t > 1000 ? 35 : 0, nick: t > 6000 ? welle(t - 5000, 8) : 0 }))), ['ja']));
test('Kreisen ist unklar', () =>
  assert.deepEqual(lauf(new Erkennung(), folge(4300, (t) => ({ nick: welle(t, 12), dreh: welle(t, 12) }))), ['unklar']));
test('Augen 2 s zu = Ruf, Blinzeln nicht', () => {
  assert.deepEqual(lauf(new Erkennung(), folge(6000, (t) => ({ auge: t > 2000 && t < 4000 ? 0.8 : 0.1 }))), ['ruf']);
  assert.deepEqual(lauf(new Erkennung(), folge(6000, (t) => ({ auge: t % 1000 < 250 ? 0.8 : 0.1 }))), []);
});
test('Schlafen ist kein Ruf', () =>
  assert.deepEqual(lauf(new Erkennung(), folge(16000, (t) => ({ auge: t > 1000 && t < 14000 ? 0.8 : 0.1 }))), ['augen_lange_zu', 'augen_auf']));
test('Laecheln wird einmal gemeldet', () =>
  assert.deepEqual(lauf(new Erkennung(), folge(6000, (t) => ({ laecheln: t > 2000 ? 0.7 : 0.05 }))), ['laechelt']));
test('Gesicht weg und wieder da', () =>
  assert.deepEqual(lauf(new Erkennung(), folge(9000, (t) => ({ gesichter: t > 1000 && t < 6000 ? 0 : 1 }))), ['gesicht_weg', 'gesicht_da']));
test('Zwei Gesichter: Nicken zaehlt nicht', () =>
  assert.deepEqual(lauf(new Erkennung(), folge(5000, (t) => ({ gesichter: 2, nick: welle(t, 10) }))), ['mehrere']));
test('Langes Nicken zaehlt nur einmal, auch nach leeren()', () => {
  const e = new Erkennung(), s = folge(9000, (t) => ({ nick: t > 1000 && t < 7000 ? 8 * Math.sin(t / 1000 * 2 * Math.PI) : 0 }));
  const aus = [];
  for (const m of s) { const x = e.messwert(m); if (x.length) e.leeren(); aus.push(...x); }
  assert.deepEqual(aus, ['ja']);
});
test('Anlernen macht kleine Bewegungen erkennbar', () => {
  const klein = folge(5000, (t) => ({ nick: welle(t, 3) }));
  assert.deepEqual(lauf(new Erkennung(), klein), []);
  const erg = anlernen({ ruhe: folge(4000), nicken: klein, schuetteln: folge(5000, (t) => ({ dreh: welle(t, 4) })),
    laecheln: folge(3000, () => ({ laecheln: 0.35 })), augen: folge(3000, () => ({ auge: 0.6 })) });
  assert.deepEqual(erg.hinweise, []);
  assert.deepEqual(lauf(new Erkennung(erg.einstellungen), klein), ['ja']);
});
test('Anlernen warnt, wenn Zittern so gross ist wie Nicken', () => {
  const z = folge(5000, (t) => ({ nick: 4 * Math.sin(t / 150) }));
  assert.ok(anlernen({ ruhe: z, nicken: z }).hinweise.some((h) => h.startsWith('Nicken')));
});

// Handy in der Hand: simulierter Sensor (60 Hz) und Kamera, deren Bilder verspaetet ankommen.
const T = (A) => [0, 1, 2].map((i) => [0, 1, 2].map((j) => A[j][i]));
function inDerHand(dauer, kopf, haltung, { hinten = false, bildschirm = 0, verzug = 110, falsch = false, e = new Erkennung() } = {}) {
  const h = new Handybewegung(), aus = [];
  const C = kameraMatrix(hinten, bildschirm);
  const ruhe = mul(handyMatrix(...haltung(0)), C); // Gesicht schaut anfangs zur Kamera
  let ts = 0, i = 0;
  for (let t = 0; t < dauer; t += 66, i++) {
    for (; ts <= t; ts += 16) h.sensor(ts, ...haltung(ts));
    const ta = t - verzug, v = { nick: 0, dreh: 0, ...kopf(ta) };
    const welt = mul(ruhe, mul(Y(v.dreh + rausch(i, 0.3)), X(v.nick + rausch(i + 7, 0.3))));
    const R = mul(T(mul(handyMatrix(...haltung(ta)), C)), welt);
    const s = { t, gesichter: 1, R, laecheln: 0, augeL: 0, augeR: 0 };
    s.handy = h.bild(t, falsch ? mul(R, I) : R, falsch ? !hinten : hinten, bildschirm);
    aus.push(...e.messwert(s).map((x) => [Math.round(t / 1000), x]));
  }
  return { aus, h };
}
const namen = (l) => l.aus.map((a) => a[1]).filter((n) => n !== 'wackelt');
const S = (t, hz, a) => a * Math.sin(t / 1000 * hz * 2 * Math.PI);
const wackeln = (t) => [20 + S(t, 0.7, 4), 75 + S(t, 1, 4), S(t, 0.4, 3)]; // kippt im Takt eines Nickens um 8 Grad
const spaet = (a) => (t) => t > 8000 ? welle(t - 6000, a) : 0;
for (const [name, o] of Object.entries({ vorn: {}, hinten: { hinten: true }, 'quer vorn': { bildschirm: 90 }, 'quer hinten': { hinten: true, bildschirm: 270 }, 'kaum Verzug': { verzug: 10 }, 'viel Verzug': { verzug: 210 } })) {
  test(`Handy wackelt, Kopf ruhig: keine Antwort, ${name}`, () => assert.deepEqual(namen(inDerHand(20000, () => ({}), wackeln, o)), []));
  test(`Nicken trotz wackelndem Handy, ${name}`, () => assert.deepEqual(namen(inDerHand(12000, (t) => ({ nick: spaet(9)(t) }), wackeln, o)), ['ja']));
  test(`Kopfschuetteln trotz wackelndem Handy, ${name}`, () => assert.deepEqual(namen(inDerHand(12000, (t) => ({ dreh: spaet(12)(t) }), wackeln, o)), ['nein']));
}
test('Gegenprobe: ohne Ausgleich waere das Wackeln eine Antwort', () => {
  const C = kameraMatrix(false), e = new Erkennung();
  const s = folge(10000).map((m) => ({ ...m, R: T(mul(handyMatrix(...wackeln(m.t)), C)) }));
  assert.notDeepEqual(lauf(e, s), []);
});
test('Handy liegt still: wie bisher', () =>
  assert.deepEqual(namen(inDerHand(5000, (t) => ({ nick: welle(t, 8) }), () => [0, 70, 0])), ['ja']));
test('Starkes Schwenken meldet wackelt und keine Antwort', () => {
  const l = inDerHand(12000, () => ({}), (t) => [S(t, 1, 25), 75 + S(t, 1, 15), 0]);
  assert.deepEqual(namen(l), []); assert.ok(l.aus.some((a) => a[1] === 'wackelt'));
});
test('Passt der Ausgleich nicht zum Geraet, gibt es keine falsche Antwort', () => {
  const l = inDerHand(20000, () => ({}), wackeln, { falsch: true });
  assert.ok(!(l.h.guete > 0.5), `guete ${l.h.guete}`); assert.deepEqual(namen(l), []);
});
test('Handy langsam um das Gesicht schwenken ist keine Antwort', () =>
  assert.deepEqual(namen(inDerHand(15000, () => ({}), (t) => [t / 400, 75 + S(t, 1.5, 1), 0])), []));

// Gesichter als Kaesten; findet nur, was im Ausschnitt liegt und gross genug ist.
const K = (x, y, g) => ({ x, y, g, b: g * 0.8, h: g });
function suche(a, gesichter, mal = 1) {
  let m;
  for (let i = 0; i < mal; i++) {
    const q = a.naechster(1280, 720);
    m = a.melde(gesichter.filter((k) => Math.abs(k.x - q.x) < q.s / 2 && Math.abs(k.y - q.y) < q.s / 2 && k.g > 0.15 * q.s));
  }
  return m;
}
test('Ausschnitt findet ein kleines Gesicht und zoomt heran', () => {
  const a = new Ausschnitt(); suche(a, [K(300, 300, 120)], 4);
  assert.equal(a.ziel?.x, 300); assert.ok(a.naechster(1280, 720).s < 400);
});
test('Ausschnitt folgt und beachtet eine zweite Person daneben nicht', () => {
  const a = new Ausschnitt(); suche(a, [K(300, 300, 150)], 4);
  for (let x = 300; x < 700; x += 15) assert.deepEqual(suche(a, [K(1100, 300, 200), K(x, 300, 150)]), { gesichter: 1, index: 0 });
  assert.ok(Math.abs(a.ziel.x - 690) < 20);
});
test('Zwei Gesichter von Anfang an: keines wird ausgewaehlt', () => {
  const a = new Ausschnitt();
  assert.equal(suche(a, [K(300, 300, 200), K(900, 300, 200)], 8).gesichter, 2); assert.equal(a.ziel, null);
});
test('Zweites Gesicht direkt daneben macht die Antwort ungueltig', () => {
  const a = new Ausschnitt(); suche(a, [K(300, 300, 200)], 4);
  assert.equal(suche(a, [K(300, 300, 200), K(480, 300, 200)]).gesichter, 2);
});
test('Ausschnitt springt nicht auf ein anderes Gesicht', () => {
  const a = new Ausschnitt(); suche(a, [K(300, 300, 200)], 4);
  assert.equal(suche(a, [K(500, 300, 200)]).gesichter, 0); // im Ausschnitt, aber zu weit weg
  suche(a, [], 12); assert.equal(a.ziel, null);
});
test('Ausschnitt am Bildrand: Kopfdrehung bleibt beim Schwenken gleich', () => {
  // Kamera schwenkt um 15 Grad nach rechts, das Gesicht wandert nach links. Im Ausschnitt sieht es gleich aus.
  const f = 640 / Math.tan(31.5 * r), x = 640 - f * Math.tan(15 * r);
  const w = relativ(mul(Y(-15), inKamera(I, { x, y: 360 }, 1280, 720)), I);
  assert.ok(Math.hypot(w.x, w.y) < 0.1, JSON.stringify(w));
  const y = 360 - f * Math.tan(10 * r); // kippt nach unten, das Gesicht wandert nach oben
  const v = relativ(mul(X(-10), inKamera(I, { x: 640, y }, 1280, 720)), I);
  assert.ok(Math.hypot(v.x, v.y) < 0.1, JSON.stringify(v));
});
test('Ausrichthilfe nennt die richtige Richtung', () => {
  const h = (x, y, g = 250) => lageHilfe(K(x, y, g), 1280, 720);
  assert.equal(h(640, 360).kurz, 'Gut'); assert.equal(h(250, 360).kurz, 'nach links'); assert.equal(h(1100, 360).kurz, 'nach rechts');
  assert.equal(h(640, 150).kurz, 'höher'); assert.equal(h(640, 600).kurz, 'tiefer'); assert.equal(h(640, 360, 60).kurz, 'Näher heran');
  assert.equal(h(640, 360, 700).kurz, 'Weiter weg'); assert.equal(lageHilfe(null).gut, false);
});

test('Der Sensor fuehrt zum verlorenen Gesicht zurueck', () => {
  for (const [hinten, vz] of [[true, 1], [false, 1]]) {
    const h = new Handybewegung(); h.guete = 1;
    h.sensor(0, 0, 90, 0); h.bild(0, I, hinten); h.merke(0, strahl({ x: 640, y: 360 }, 1280, 720));
    // Handy aufrecht. alpha waechst gegen den Uhrzeigersinn (von oben), die Kamera schaut dann weiter links.
    h.sensor(100, 30 * vz, 90, 0); assert.ok(Math.abs(h.wohin(100).rechts - 30) < 0.1); assert.equal(rueckweg(h.wohin(100)), 'nach rechts');
    h.sensor(200, 280, 90, 0); assert.equal(rueckweg(h.wohin(200)), 'weit nach links');
  }
  const h = new Handybewegung(); h.guete = 1;
  h.sensor(0, 0, 90, 0); h.bild(0, I, true); h.merke(0, [0, 0, -1]);
  h.sensor(100, 0, 60, 0); // oben weiter vom Nutzer weg gekippt: hintere Kamera schaut nach unten
  assert.equal(rueckweg(h.wohin(100)), 'höher');
  h.guete = null; assert.equal(h.wohin(100), null);
});
const lr = (o) => Object.fromEntries(Object.entries(o).flatMap(([n, v]) => /^(mouthS[mt]|mouthF|mouthU|mouthPr|browO|browD|eye|nose)/.test(n) ? [[n + 'Left', v], [n + 'Right', v]] : [[n, v]]));
for (const [name, o] of Object.entries({
  neutral: {}, laechelt: { mouthSmile: 0.7, eyeSquint: 0.5 }, lacht: { mouthSmile: 0.8, jawOpen: 0.4 }, traurig: { mouthFrown: 0.35, browInnerUp: 0.3 },
  ratlos: { browInnerUp: 0.6, browOuterUp: 0.2 }, ueberrascht: { browInnerUp: 0.6, browOuterUp: 0.6, jawOpen: 0.4 },
  ernst: { browDown: 0.6 }, schmerz: { browDown: 0.6, eyeSquint: 0.6, mouthStretch: 0.4 }, kuss: { mouthPucker: 0.95 } }))
  test(`Ausdruck ${name}`, () => assert.equal(ausdruck(merkmale(lr(o))), name));
test('Ausdruck wird nach gut einer Sekunde einmal gemeldet, ein Zucken nicht', () => {
  const m = new Mimik(), aus = [];
  for (let t = 0; t < 8000; t += 66) { const a = m.messwert(t, lr(t > 2000 && t < 2400 || t > 4000 ? { mouthFrown: 0.5, browInnerUp: 0.4 } : {})); if (a) aus.push(a); }
  assert.deepEqual(aus, ['neutral', 'traurig']);
});
test('Haengende Mundwinkel in Ruhe gelten nach dem Anlernen nicht als traurig', () => {
  const b = lr({ mouthFrown: 0.35, browInnerUp: 0.2 });
  const ohne = new Mimik(), mit = new Mimik(merkmale(b)); ohne.messwert(0, b); mit.messwert(0, b);
  assert.equal(ohne.beschreibung()[0], 'Sie wirkt traurig.'); assert.equal(mit.beschreibung()[0], 'Ihr Gesicht wirkt ruhig.');
});
test('Mundbewegungen werden als moegliche Worte erwaehnt', () => {
  const m = new Mimik(); for (let t = 0; t < 2000; t += 66) m.messwert(t, { jawOpen: 0.15 + 0.15 * Math.sin(t / 100) });
  assert.ok(m.beschreibung().some((s) => s.includes('Worte')));
});

function gespraech(antworten) {
  const gesagt = [];
  return { gesagt, sagen: async (t) => { gesagt.push(t); }, warten: async () => antworten.shift() ?? null, zeit: 1 };
}
test('Frage: keine Antwort wird nicht als Ja oder Nein ausgegeben', async () => {
  const g = gespraech([null]); await jaNeinFrage(g);
  assert.equal(g.gesagt.at(-1), 'Keine Antwort erkannt.');
});
test('Auswahl braucht Bestaetigung', async () => {
  const themen = ['Durst', 'Schmerzen'];
  assert.equal(await auswahl({ ...gespraech(['ja', null, null]), themen }), null);
  assert.equal(await auswahl({ ...gespraech(['nein', 'ja', 'ja']), themen }), 'Schmerzen');
  assert.equal(await auswahl({ ...gespraech(['ja', 'weg']), themen }), null);
});
