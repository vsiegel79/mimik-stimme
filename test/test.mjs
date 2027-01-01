import test from 'node:test';
import assert from 'node:assert/strict';
import { Erkennung, anlernen, relativ } from '../erkennung.js';
import { Handybewegung, handyMatrix, kameraMatrix } from '../bewegung.js';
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
