// Rechnet die Drehung des Handys aus der gemessenen Kopfdrehung heraus. Ohne Browser testbar.
// Aus "Kopf zur Kamera" und "Handy zur Umgebung" wird "Kopf zur Umgebung".
const RAD = Math.PI / 180;
const mal = (A, B) => A.map((z) => [0, 1, 2].map((c) => z[0] * B[0][c] + z[1] * B[1][c] + z[2] * B[2][c]));
const winkel = (A, B) => { // Grad zwischen zwei Drehungen
  let spur = 0;
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) spur += A[r][c] * B[r][c];
  return Math.acos(Math.max(-1, Math.min(1, (spur - 1) / 2))) / RAD;
};

// Werte des Ereignisses deviceorientation -> Drehmatrix Handy zu Umgebung (Z, dann X, dann Y)
export function handyMatrix(alpha, beta, gamma) {
  const [ca, sa, cb, sb, cg, sg] = [alpha, beta, gamma].flatMap((g) => [Math.cos(g * RAD), Math.sin(g * RAD)]);
  return [
    [ca * cg - sa * sb * sg, -sa * cb, ca * sg + sa * sb * cg],
    [sa * cg + ca * sb * sg, ca * cb, sa * sg - ca * sb * cg],
    [-cb * sg, sb, cb * cg]];
}
// Kameraachsen -> Handyachsen. Die vordere Kamera schaut entgegengesetzt zur hinteren.
export function kameraMatrix(hinten, bildschirm = 0) {
  const c = Math.cos(bildschirm * RAD), s = Math.sin(bildschirm * RAD), v = hinten ? 1 : -1;
  return [[c * v, s, 0], [-s * v, c, 0], [0, 0, v]];
}

const VERZUG = Array.from({ length: 16 }, (_, i) => -50 + i * 20); // ms, Kamerabild kommt spaeter als der Sensor

export class Handybewegung {
  constructor() { this.sensoren = []; this.neu(); }

  // Nach einem Kamerawechsel: Verzug und Pruefung beginnen von vorn.
  neu() { this.gemerkt = null; this.bilder = []; this.verzug = 80; this.guete = null; this.zaehler = 0; }

  sensor(t, alpha, beta, gamma) {
    if (alpha == null || beta == null || gamma == null) return; // Geraet ohne Sensor
    this.sensoren.push({ t, O: handyMatrix(alpha, beta, gamma) });
    while (this.sensoren.length > 2 && this.sensoren[1].t < t - 6000) this.sensoren.shift();
  }

  #lage(t) {
    const s = this.sensoren;
    let i = s.length - 1;
    while (i > 0 && s[i].t > t) i--;
    const a = s[i], b = s[i + 1];
    // Steht das Handy still, kommen keine Ereignisse. Dann gilt die letzte Lage weiter.
    if (!b || a.t > t || b.t - a.t > 150) return a.O;
    const f = (t - a.t) / (b.t - a.t);
    return a.O.map((z, r) => z.map((v, c) => v + f * (b.O[r][c] - v)));
  }

  // t = Aufnahmezeit des Bilds. Ergebnis: W = Kopf zur Umgebung, tempo = Grad in 0,5 s,
  // sicher = Ausgleich hat sich an echten Bewegungen bestaetigt. null = kein Sensor.
  bild(t, R, hinten = false, bildschirm = 0) {
    if (!this.sensoren.length) return null;
    const C = kameraMatrix(hinten, bildschirm);
    this.bilder.push({ t, K: mal(C, R) });
    while (this.bilder[0].t < t - 3000) this.bilder.shift();
    if (++this.zaehler % 5 === 0) this.#abgleich();
    const jetzt = this.#lage(t - this.verzug);
    this.OC = mal(jetzt, C); this.C = C;
    let tempo = 0;
    for (let d = 50; d <= 500; d += 50) tempo = Math.max(tempo, winkel(jetzt, this.#lage(t - this.verzug - d)));
    return { W: mal(jetzt, mal(C, R)), tempo, sicher: this.guete !== null && this.guete > 0.5 };
  }

  // Grad Handydrehung in der letzten halben Sekunde, auch ohne Gesicht im Bild.
  tempo(t) { return this.sensoren.length ? winkel(this.sensoren.at(-1).O, this.#lage(t - 500)) : 0; }

  // Merkt sich, wo im Raum das Gesicht ist. strahl = Richtung dorthin in Kameraachsen.
  merke(t, strahl) { this.gemerkt = { t, v: this.OC.map((z) => z[0] * strahl[0] + z[1] * strahl[1] + z[2] * strahl[2]) }; }

  // Wohin muesste die Kamera jetzt schwenken? Grad nach rechts und nach oben. Geht auch, wenn kein Gesicht im Bild ist.
  wohin(t) {
    if (!this.gemerkt || !(this.guete > 0.5) || t - this.gemerkt.t > 60000) return null;
    const M = mal(this.sensoren.at(-1).O, this.C), g = this.gemerkt.v;
    const [x, y, z] = [0, 1, 2].map((c) => M[0][c] * g[0] + M[1][c] * g[1] + M[2][c] * g[2]);
    return { rechts: Math.atan2(x, -z) / RAD, hoch: Math.atan2(y, Math.hypot(x, z)) / RAD };
  }

  // Sucht den Verzug, bei dem der Kopf am ruhigsten wirkt, und prueft, ob der Ausgleich ueberhaupt hilft.
  #abgleich() {
    const b = this.bilder, paare = [];
    for (let i = 3; i < b.length; i++) if (b[i].t - b[i - 3].t < 600) paare.push([b[i - 3], b[i]]);
    if (paare.length < 20) return;
    const roh = paare.reduce((s, [p, q]) => s + winkel(p.K, q.K) ** 2, 0);
    let best = null;
    for (const v of VERZUG) {
      let rest = 0, handy = 0;
      for (const [p, q] of paare) {
        const A = this.#lage(p.t - v), B = this.#lage(q.t - v);
        handy += winkel(A, B) ** 2;
        rest += winkel(mal(A, p.K), mal(B, q.K)) ** 2;
      }
      if (!best || rest < best.rest) best = { v, rest, handy };
    }
    // Nur aussagekraeftig, wenn sich das Handy deutlich bewegt und nicht vor allem der Kopf.
    if (best.handy / paare.length < 1.5 || best.handy < 0.5 * roh) return;
    const g = (roh - best.rest) / best.handy;
    this.guete = this.guete === null ? g : 0.7 * this.guete + 0.3 * g;
    this.verzug += 0.3 * (best.v - this.verzug);
  }
}
