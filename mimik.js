// Beschreibt den Gesichtsausdruck aus den Messwerten von MediaPipe (Blendshapes, 0..1). Ohne Browser testbar.
// Es sind Eindruecke, keine Gefuehle: Bei MS koennen Muskeln anders arbeiten. Darum immer "wirkt".
const mittel = (b, n) => ((b[n + 'Left'] ?? 0) + (b[n + 'Right'] ?? 0)) / 2;
export const MERKMALE = {
  laecheln: (b) => mittel(b, 'mouthSmile'), mundwinkelTief: (b) => mittel(b, 'mouthFrown'),
  brauenInnen: (b) => b.browInnerUp ?? 0, brauenHoch: (b) => mittel(b, 'browOuterUp'), brauenTief: (b) => mittel(b, 'browDown'),
  augenWeit: (b) => mittel(b, 'eyeWide'), kneifen: (b) => mittel(b, 'eyeSquint'), nase: (b) => mittel(b, 'noseSneer'),
  mundOffen: (b) => b.jawOpen ?? 0, pressen: (b) => mittel(b, 'mouthPress'), ziehen: (b) => mittel(b, 'mouthStretch'),
  oberlippe: (b) => mittel(b, 'mouthUpperUp'), schmollen: (b) => b.mouthShrugLower ?? 0, kuss: (b) => b.mouthPucker ?? 0,
  lid: (b) => mittel(b, 'eyeBlink'),
  blickLinks: (b) => ((b.eyeLookOutLeft ?? 0) + (b.eyeLookInRight ?? 0) - (b.eyeLookInLeft ?? 0) - (b.eyeLookOutRight ?? 0)) / 2,
  blickHoch: (b) => mittel(b, 'eyeLookUp') - mittel(b, 'eyeLookDown'),
  schief: (b) => (b.mouthSmileLeft ?? 0) - (b.mouthSmileRight ?? 0),
};
export const merkmale = (b) => Object.fromEntries(Object.entries(MERKMALE).map(([n, f]) => [n, f(b)]));

const TEXT = {
  lacht: 'Sie lacht.', laechelt: 'Sie lächelt.', schmerz: 'Ihr Gesicht ist verzerrt. Das können Schmerzen sein. Frag nach.',
  ueberrascht: 'Sie wirkt überrascht.', traurig: 'Sie wirkt traurig.', ratlos: 'Sie wirkt ratlos oder fragend.',
  ernst: 'Sie wirkt verärgert oder angestrengt.', angewidert: 'Sie rümpft die Nase.', kuss: 'Sie macht einen Kussmund.', neutral: 'Ihr Gesicht wirkt ruhig.',
};
export const ausdruckText = (a) => TEXT[a];

// m = Merkmale, schon um ihr ruhiges Gesicht bereinigt. Reihenfolge = Vorrang.
export function ausdruck(m, schwelleLaecheln = 0.45) {
  const freude = m.laecheln > schwelleLaecheln;
  if (freude && m.mundOffen > 0.25) return 'lacht';
  if (freude) return 'laechelt';
  if (m.brauenTief > 0.3 && m.kneifen > 0.35 && Math.max(m.nase, m.ziehen, m.oberlippe) > 0.25) return 'schmerz';
  if (m.brauenHoch > 0.3 && m.brauenInnen > 0.3 && (m.mundOffen > 0.2 || m.augenWeit > 0.25)) return 'ueberrascht';
  if (m.mundwinkelTief > 0.2 && (m.brauenInnen > 0.15 || m.schmollen > 0.3)) return 'traurig';
  if (m.nase > 0.3 || m.oberlippe > 0.4) return 'angewidert';
  if (m.brauenInnen > 0.35 || m.brauenHoch > 0.4) return 'ratlos';
  if (m.brauenTief > 0.35) return 'ernst';
  if (m.kuss > 0.75) return 'kuss';
  return 'neutral';
}

export class Mimik {
  constructor(ruhe = null, schwelleLaecheln) { this.ruhe = ruhe; this.schwelle = schwelleLaecheln; this.leeren(); }
  leeren() { this.glatt = null; this.t = null; this.mund = []; this.kandidat = null; this.seit = 0; this.jetzt = null; }

  // Liefert einen neuen Ausdruck, sobald er gut eine Sekunde anhaelt, sonst null.
  messwert(t, b) {
    const roh = merkmale(b);
    if (this.t !== null && t - this.t > 1000) this.leeren();
    const f = this.t === null ? 1 : 1 - Math.exp(-(t - this.t) / 300);
    this.t = t;
    this.glatt = this.glatt ? Object.fromEntries(Object.entries(roh).map(([n, v]) => [n, this.glatt[n] + f * (v - this.glatt[n])])) : roh;
    this.mund.push({ t, v: roh.mundOffen }); while (this.mund[0].t < t - 2000) this.mund.shift();
    const a = ausdruck(this.bereinigt(), this.schwelle);
    if (a !== this.kandidat) { this.kandidat = a; this.seit = t; }
    if (a === this.jetzt || t - this.seit < 1200) return null;
    this.jetzt = a;
    return a;
  }

  // Abweichung vom ruhigen Gesicht. Das Laecheln hat beim Anlernen eine eigene Schwelle und bleibt deshalb roh.
  bereinigt() {
    if (!this.ruhe) return this.glatt;
    return Object.fromEntries(Object.entries(this.glatt).map(([n, v]) => [n, n === 'laecheln' ? v : v - (this.ruhe[n] ?? 0)]));
  }

  // Bewegt sich der Mund mehrmals auf und zu, formt sie vermutlich Worte.
  formtWorte() {
    let wechsel = 0, dir = 0, letzter = this.mund[0]?.v ?? 0;
    for (const { v } of this.mund) if (Math.abs(v - letzter) > 0.08) { const d = Math.sign(v - letzter); if (d !== dir) wechsel++; dir = d; letzter = v; }
    return wechsel >= 4;
  }

  beschreibung() {
    if (!this.glatt) return null;
    const m = this.bereinigt(), a = ausdruck(m, this.schwelle), teile = [TEXT[a]];
    if (['neutral', 'ernst', 'ratlos', 'traurig'].includes(a)) {
      if (a !== 'ernst' && m.brauenTief > 0.25) teile.push('Die Stirn ist zusammengezogen.');
      if (a === 'neutral' && m.mundwinkelTief > 0.15) teile.push('Die Mundwinkel hängen etwas.');
      if (m.pressen > 0.3) teile.push('Die Lippen sind zusammengepresst.');
    }
    if (this.formtWorte()) teile.push('Ihr Mund bewegt sich, vielleicht formt sie Worte.');
    else if (a !== 'lacht' && m.mundOffen > 0.25) teile.push('Der Mund ist offen.');
    if (m.laecheln > 0.2 && Math.abs(m.schief) > 0.25) teile.push(`Ihr ${m.schief > 0 ? 'linker' : 'rechter'} Mundwinkel ist höher.`);
    if (this.glatt.lid < 0.5) {
      if (m.lid > 0.3 && a !== 'laechelt' && a !== 'lacht') teile.push('Die Augen sind halb geschlossen.');
      if (Math.abs(m.blickLinks) > 0.35) teile.push(`Sie blickt nach ${m.blickLinks > 0 ? 'links' : 'rechts'}, von ihr aus gesehen.`);
      else if (m.blickHoch > 0.35) teile.push('Sie blickt nach oben.');
      else if (m.blickHoch < -0.5) teile.push('Sie blickt nach unten.');
    }
    return teile;
  }
}
