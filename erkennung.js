// Macht aus Messwerten pro Kamerabild Ereignisse. Ohne Browser testbar.
// Messwert: { t (ms), gesichter, R (3x3 Kopfdrehung), laecheln, augeL, augeR (0..1) }
// K = R in den Achsen der ganzen Kamera, wenn nur ein Ausschnitt ausgewertet wurde, siehe ausschnitt.js
// Mit Bewegungssensor zusaetzlich handy: { W, tempo, sicher }, siehe bewegung.js
export const STANDARD = {
  schwelleNicken: 6,     // Grad je Bewegung
  schwelleSchuetteln: 8,
  schwelleLaecheln: 0.45,
  schwelleAugen: 0.5,
  bewegungen: 3,         // Hin- und Herbewegungen bis zur Erkennung
  fenster: 2500,         // ms
  rufVon: 1500, rufBis: 5000,
  blickFreund: null,     // Blickrichtung zum Partner {links, hoch}
};

const kopfLage = (s) => s.handy?.W ?? s.K ?? s.R;
const GRAD = 180 / Math.PI;

// Drehung von A nach B in Kopfachsen: x = Nicken, y = Schuetteln.
// Dadurch ist es egal, wie Handy und Kopf zueinander stehen.
export function relativ(A, B) {
  const m = (r, c) => A[0][r] * B[0][c] + A[1][r] * B[1][c] + A[2][r] * B[2][c];
  const spur = m(0, 0) + m(1, 1) + m(2, 2);
  const w = Math.acos(Math.max(-1, Math.min(1, (spur - 1) / 2)));
  const k = w < 1e-6 ? 0.5 : w / (2 * Math.sin(w));
  return { x: (m(2, 1) - m(1, 2)) * k * GRAD, y: (m(0, 2) - m(2, 0)) * k * GRAD };
}

// Blickrichtung des Gesichts zur Kamera, aus ihrer Sicht.
export function richtung(R) {
  return {
    links: Math.atan2(R[0][2], R[2][2]) * GRAD,
    hoch: Math.atan2(R[1][2], Math.hypot(R[0][2], R[2][2])) * GRAD,
  };
}

// Groessen aller Hin- und Herbewegungen ab der Schwelle (Zickzack).
export function ausschlaege(werte, schwelle) {
  if (!werte.length) return [];
  const aus = [];
  let tief = werte[0], hoch = werte[0], dir = 0, start = werte[0];
  for (const v of werte) {
    if (dir === 0) {
      tief = Math.min(tief, v); hoch = Math.max(hoch, v);
      if (v - tief >= schwelle) { dir = 1; start = tief; hoch = v; }
      else if (hoch - v >= schwelle) { dir = -1; start = hoch; tief = v; }
    } else if (dir === 1) {
      if (v > hoch) hoch = v;
      else if (hoch - v >= schwelle) { aus.push(hoch - start); start = hoch; dir = -1; tief = v; }
    } else {
      if (v < tief) tief = v;
      else if (v - tief >= schwelle) { aus.push(start - tief); start = tief; dir = 1; hoch = v; }
    }
  }
  if (dir === 1) aus.push(hoch - start);
  if (dir === -1) aus.push(start - tief);
  return aus;
}

const summe = (a) => a.reduce((s, v) => s + v, 0);
const spanne = (a) => Math.max(...a) - Math.min(...a);

export class Erkennung {
  constructor(einstellungen = {}) {
    this.e = { ...STANDARD, ...einstellungen };
    this.verlauf = [];
    this.basis = null;
    this.warteRuhe = false; // nach einer Antwort erst wieder Stillstand abwarten
    this.zuSeit = null; this.zuGemeldet = false;
    this.laechelnSeit = null; this.laechelt = false; this.ernstSeit = null;
    this.letztesGesicht = null; this.weg = false;
    this.mehrereSeit = null; this.mehrere = false;
    this.letzter = null;
    this.mitSensor = false; this.wackeltSeit = null; this.wackelt = false;
  }

  // Vor jeder Frage: alte Bewegungen duerfen nicht als Antwort zaehlen.
  leeren() { this.verlauf = []; }

  messwert(s) {
    const aus = [];
    this.letztesGesicht ??= s.t;

    if (!s.gesichter) {
      this.verlauf = []; this.zuSeit = null; this.laechelnSeit = null; this.letzter = null;
      this.mehrereSeit = null; this.mehrere = false;
      if (!this.weg && s.t - this.letztesGesicht > 3000) { this.weg = true; aus.push('gesicht_weg'); }
      return aus;
    }
    this.letztesGesicht = s.t;
    if (this.weg) { this.weg = false; aus.push('gesicht_da'); }

    // Bei zwei Gesichtern ist unklar, wer nickt. Dann lieber gar nichts melden.
    if (s.gesichter > 1) {
      this.verlauf = []; this.zuSeit = null; this.laechelnSeit = null; this.letzter = null;
      this.mehrereSeit ??= s.t;
      if (!this.mehrere && s.t - this.mehrereSeit > 1500) { this.mehrere = true; aus.push('mehrere'); }
      return aus;
    }
    this.mehrereSeit = null; this.mehrere = false;
    this.letzter = s;

    this.#kopf(s, aus);
    this.#augen(s, aus);
    this.#laecheln(s, aus);
    return aus;
  }

  #kopf(s, aus) {
    const h = s.handy, R = kopfLage(s);
    if (this.mitSensor !== !!h) { this.mitSensor = !!h; this.basis = null; this.verlauf = []; }

    // Bewegt sich das Handy zu stark oder ist der Ausgleich noch nicht bestaetigt, zaehlt nichts als Antwort.
    if (h && h.tempo > (h.sicher ? 12 : 3)) {
      this.verlauf = [];
      this.wackeltSeit ??= s.t;
      if (!this.wackelt && s.t - this.wackeltSeit > 1000) { this.wackelt = true; aus.push('wackelt'); }
      return;
    }
    this.wackeltSeit = null; this.wackelt = false;

    this.basis ??= R;
    this.verlauf.push({ t: s.t, tempo: h?.tempo ?? 0, ...relativ(this.basis, R) });
    while (this.verlauf[0].t < s.t - this.e.fenster) this.verlauf.shift();

    // Liegt der Kopf ruhig in neuer Haltung, gilt diese als Ausgangslage.
    const ruhe = this.verlauf.filter((v) => v.t > s.t - 1200);
    const p = ruhe[ruhe.length - 1];
    if (s.t - this.verlauf[0].t > 1200 && Math.hypot(p.x, p.y) > 3 &&
        spanne(ruhe.map((v) => v.x)) < 2.5 && spanne(ruhe.map((v) => v.y)) < 2.5) {
      this.basis = R; this.verlauf = [];
      return;
    }
    if (this.warteRuhe) {
      const kurz = this.verlauf.filter((v) => v.t > s.t - 700);
      if (s.t - this.verlauf[0].t < 700 ||
          spanne(kurz.map((v) => v.x)) >= this.e.schwelleNicken ||
          spanne(kurz.map((v) => v.y)) >= this.e.schwelleSchuetteln) return;
      this.warteRuhe = false; this.verlauf = [];
      return;
    }

    // Je unruhiger das Handy, desto deutlicher muss die Kopfbewegung sein.
    const mindestens = 0.5 * Math.max(...this.verlauf.map((v) => v.tempo));
    const n = ausschlaege(this.verlauf.map((v) => v.x), Math.max(this.e.schwelleNicken, mindestens));
    const k = ausschlaege(this.verlauf.map((v) => v.y), Math.max(this.e.schwelleSchuetteln, mindestens));
    const nickt = n.length >= this.e.bewegungen, schuettelt = k.length >= this.e.bewegungen;
    if (!nickt && !schuettelt) return;
    const sn = summe(n), sk = summe(k);
    if (nickt && sn > 1.6 * sk) aus.push('ja');
    else if (schuettelt && sk > 1.6 * sn) aus.push('nein');
    else aus.push('unklar');
    this.verlauf = [];
    this.warteRuhe = true;
  }

  #augen(s, aus) {
    const zu = s.augeL > this.e.schwelleAugen && s.augeR > this.e.schwelleAugen;
    if (zu) {
      this.zuSeit ??= s.t;
      if (!this.zuGemeldet && s.t - this.zuSeit > 8000) { this.zuGemeldet = true; aus.push('augen_lange_zu'); }
    } else if (this.zuSeit !== null) {
      const dauer = s.t - this.zuSeit;
      if (dauer >= this.e.rufVon && dauer <= this.e.rufBis) aus.push('ruf');
      if (this.zuGemeldet) aus.push('augen_auf');
      this.zuSeit = null; this.zuGemeldet = false;
    }
  }

  #laecheln(s, aus) {
    if (s.laecheln > this.e.schwelleLaecheln) {
      this.ernstSeit = null;
      this.laechelnSeit ??= s.t;
      if (!this.laechelt && s.t - this.laechelnSeit > 600) { this.laechelt = true; aus.push('laechelt'); }
    } else {
      this.laechelnSeit = null;
      this.ernstSeit ??= s.t;
      if (s.t - this.ernstSeit > 1000) this.laechelt = false;
    }
  }

  // gesicht = Saetze zum Ausdruck aus mimik.js
  beschreibung(gesicht) {
    if (this.mehrereSeit !== null) return 'Ich sehe mehr als ein Gesicht.';
    const s = this.letzter;
    if (!s) return 'Ich sehe ihr Gesicht gerade nicht.';
    const teile = gesicht ? [...gesicht] : [this.laechelt ? 'Sie lächelt.' : 'Sie lächelt nicht.'];
    teile.push(s.augeL > this.e.schwelleAugen && s.augeR > this.e.schwelleAugen ? 'Die Augen sind zu.' : 'Die Augen sind offen.');
    const r = richtung(s.R), f = this.e.blickFreund;
    if (f && Math.hypot(r.links - f.links, r.hoch - f.hoch) < 12) teile.push('Ihr Gesicht ist zu dir gedreht.');
    else if (Math.abs(r.links) > 18) teile.push(`Ihr Kopf ist nach ${r.links > 0 ? 'links' : 'rechts'} gedreht, von ihr aus gesehen.`);
    else if (r.hoch < -18) teile.push('Ihr Kopf ist gesenkt.');
    else teile.push('Ihr Gesicht ist zum Handy gedreht.');
    return teile.join(' ');
  }
}

// Anlernen: aus Aufnahmen ihrer eigenen Bewegungen passende Schwellen ableiten.
export function anlernen(auf) {
  const e = {}, hinweise = [];
  const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] ?? 0;
  const quantil = (a, q) => [...a].sort((x, y) => x - y)[Math.floor((a.length - 1) * q)] ?? 0;
  const achse = (liste, a) => liste.length ? liste.map((s) => relativ(kopfLage(liste[0]), kopfLage(s))[a]) : [];
  const genug = (l) => l && l.length >= 15;

  if (!genug(auf.ruhe)) return { einstellungen: e, hinweise: ['Ich habe das Gesicht in Ruhe nicht gut gesehen.'] };

  for (const [name, a, feld, min, max] of [
    ['nicken', 'x', 'schwelleNicken', 2.5, 12], ['schuetteln', 'y', 'schwelleSchuetteln', 3, 15]]) {
    const groessen = genug(auf[name]) ? ausschlaege(achse(auf[name], a), 2) : [];
    const gross = median(groessen.filter((g) => g > 0.4 * Math.max(...groessen)));
    const zittern = Math.max(0, ...ausschlaege(achse(auf.ruhe, a), 1));
    const wert = gross * 0.5;
    if (groessen.length < 3 || wert < min || wert < zittern * 1.3) {
      hinweise.push(`${name === 'nicken' ? 'Nicken' : 'Kopfschütteln'} konnte ich nicht sicher erkennen.`);
    } else e[feld] = Math.min(max, wert);
  }
  for (const [name, feld, mess, text] of [
    ['laecheln', 'schwelleLaecheln', (s) => s.laecheln, 'Lächeln'],
    ['augen', 'schwelleAugen', (s) => Math.min(s.augeL, s.augeR), 'Augen schließen']]) {
    const ruhe = median(auf.ruhe.map(mess)), aktiv = genug(auf[name]) ? quantil(auf[name].map(mess), 0.75) : 0;
    if (aktiv - ruhe < 0.2) hinweise.push(`${text} konnte ich nicht sicher erkennen.`);
    else e[feld] = ruhe + (aktiv - ruhe) * 0.55;
  }
  if (genug(auf.freund)) {
    const r = auf.freund.map((s) => richtung(s.R));
    e.blickFreund = { links: median(r.map((v) => v.links)), hoch: median(r.map((v) => v.hoch)) };
  }
  return { einstellungen: e, hinweise };
}
