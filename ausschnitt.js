// Haelt den Bildausschnitt auf einem Gesicht (digitaler Gimbal). Ohne Browser testbar.
// Alle Angaben in Bildpunkten des ganzen Kamerabilds. Ein Ausschnitt ist ein Quadrat { x, y, s } um seine Mitte.
const DURCHGAENGE = 4; // Suche: ganzes Bild, dann drei vergroesserte Teile. So werden auch kleine Gesichter gefunden.

export function kasten(punkte, a) {
  const x = punkte.map((p) => p.x), y = punkte.map((p) => p.y);
  const l = Math.min(...x), r = Math.max(...x), o = Math.min(...y), u = Math.max(...y);
  return { x: a.x + ((l + r) / 2 - 0.5) * a.s, y: a.y + ((o + u) / 2 - 0.5) * a.s, b: (r - l) * a.s, h: (u - o) * a.s, g: Math.max(r - l, u - o) * a.s };
}

export class Ausschnitt {
  constructor() { this.neu(); }
  neu() { this.ziel = null; this.fehlt = 0; this.schritt = 0; this.funde = []; this.anzahl = 0; }

  naechster(B, H) {
    if (this.ziel) return { x: this.ziel.x, y: this.ziel.y, s: this.ziel.g * 2.6 };
    const lang = Math.max(B, H);
    if (this.schritt === 0) return { x: B / 2, y: H / 2, s: lang };
    const v = [0.5, 0.27, 0.73][this.schritt - 1];
    return { x: B > H ? v * B : B / 2, y: B > H ? H / 2 : v * H, s: 0.55 * lang };
  }

  // kaesten = Gesichter im zuletzt ausgewerteten Ausschnitt.
  // Ergebnis: { gesichter, index } oder null, solange ein Suchdurchgang laeuft.
  melde(kaesten) {
    if (this.ziel) {
      const z = this.ziel, abstand = (k) => Math.hypot(k.x - z.x, k.y - z.y);
      const index = kaesten.reduce((best, k, i) => (best < 0 || abstand(k) < abstand(kaesten[best]) ? i : best), -1);
      const k = kaesten[index];
      // Ein Sprung oder eine ganz andere Groesse deutet auf ein anderes Gesicht hin.
      if (k && abstand(k) < 0.7 * z.g && k.g < 1.6 * z.g && k.g > z.g / 1.6) {
        this.fehlt = 0;
        this.ziel = { ...k, g: z.g + 0.3 * (k.g - z.g) };
        return { gesichter: kaesten.length, index };
      }
      if (++this.fehlt > 12) this.neu();
      return { gesichter: 0, index: -1 };
    }
    for (const k of kaesten) {
      const gleich = this.funde.findIndex((f) => Math.hypot(f.x - k.x, f.y - k.y) < 0.8 * Math.max(f.g, k.g));
      if (gleich < 0) this.funde.push(k); else this.funde[gleich] = k;
    }
    if (++this.schritt < DURCHGAENGE) return this.anzahl > 1 ? { gesichter: this.anzahl, index: -1 } : null;
    const { funde } = this;
    this.schritt = 0; this.funde = []; this.anzahl = funde.length;
    // Nur wenn genau ein Gesicht zu sehen ist, steht fest, auf wen geachtet werden soll.
    if (funde.length === 1) { this.ziel = funde[0]; this.fehlt = 0; return null; }
    return { gesichter: funde.length, index: -1 };
  }
}

const brennweite = (B, H) => Math.max(B, H) / 2 / Math.tan(31.5 * Math.PI / 180); // ueblich, lange Seite etwa 63 Grad
export const strahl = (k, B, H) => [k.x - B / 2, H / 2 - k.y, -brennweite(B, H)];

// Der Ausschnitt schaut schraeg an der Bildmitte vorbei. Dreht die Messung in die Achsen der ganzen Kamera.
export function inKamera(R, a, B, H) {
  const [dx, dy, minusF] = strahl(a, B, H), f = -minusF;
  const gier = -Math.atan2(dx, f), nick = Math.atan2(dy, Math.hypot(dx, f));
  const cg = Math.cos(gier), sg = Math.sin(gier), cn = Math.cos(nick), sn = Math.sin(nick);
  const Q = [[cg, sg * sn, sg * cn], [0, cn, -sn], [-sg, cg * sn, cg * cn]];
  return Q.map((z) => [0, 1, 2].map((c) => z[0] * R[0][c] + z[1] * R[1][c] + z[2] * R[2][c]));
}

// Hilfe zum Ausrichten, aus Blickrichtung der Kamera. text = kurze Ansage, guete 0..1 fuer die Tonhoehe.
export function lageHilfe(k, B, H) {
  if (!k) return { text: 'Kein Gesicht im Bild.', kurz: 'Kein Gesicht. Langsam schwenken.', gut: false, guete: 0, seite: '' };
  const x = (k.x / B - 0.5) * 2, y = (k.y / H - 0.5) * 2; // -1..1
  const rand = k.x - k.b / 2 < 0.02 * B || k.x + k.b / 2 > 0.98 * B || k.y - k.h / 2 < 0.02 * H || k.y + k.h / 2 > 0.98 * H;
  const seite = Math.abs(x) < 0.3 && Math.abs(y) < 0.3 ? '' : Math.abs(x) >= Math.abs(y) ? (x < 0 ? 'links' : 'rechts') : (y < 0 ? 'oben' : 'unten');
  const wohin = { links: 'nach links', rechts: 'nach rechts', oben: 'höher', unten: 'tiefer' }[seite];
  const guete = Math.max(0, 1 - Math.hypot(x, y));
  const aus = (text, kurz, gut) => ({ text, kurz, gut, guete, seite });
  if (k.g > 0.9 * Math.min(B, H)) return aus('Das Gesicht ist zu nah. Bitte das Handy weiter weg halten.', 'Weiter weg', false);
  if (k.g < 0.07 * Math.max(B, H)) return aus('Das Gesicht ist weit weg. Bitte näher heran.', 'Näher heran', false);
  if (rand) return aus(`Das Gesicht ist am Rand. Bitte das Handy ${wohin ? wohin + ' drehen' : 'weiter weg halten'}.`, wohin ?? 'Weiter weg', false);
  return aus('Das Gesicht ist gut im Bild.', wohin ?? 'Gut', true);
}

// Kein Gesicht im Bild, aber der Bewegungssensor weiss noch, wo es war.
export function rueckweg(w) {
  if (!w) return null;
  const x = Math.abs(w.rechts), y = Math.abs(w.hoch);
  if (Math.max(x, y) < 12) return 'Langsam schwenken';
  return (Math.max(x, y) > 60 ? 'weit ' : '') + (x >= y ? (w.rechts < 0 ? 'nach links' : 'nach rechts') : (w.hoch > 0 ? 'höher' : 'tiefer'));
}
