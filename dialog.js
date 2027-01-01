// Ablauf der Fragen. sagen(text) und warten(ms) -> 'ja' | 'nein' | 'unklar' | 'weg' | 'mehrere' | 'wackelt' | null | 'abbruch'
// warten() beginnt erst nach der Ansage und verwirft vorherige Bewegungen.
const PROBLEM = {
  weg: 'Ich sehe ihr Gesicht nicht. Die Antwort zählt nicht.',
  mehrere: 'Ich sehe zwei Gesichter. Die Antwort zählt nicht.',
  wackelt: 'Das Handy bewegt sich zu stark. Die Antwort zählt nicht. Bitte ruhig halten.',
};

export async function jaNeinFrage({ sagen, warten, zeit }) {
  await sagen('Ich warte auf ihre Antwort.');
  const a = await warten(zeit);
  if (a === 'abbruch') return a;
  await sagen(a === 'ja' ? 'Sie nickt. Ja.'
    : a === 'nein' ? 'Sie schüttelt den Kopf. Nein.'
    : PROBLEM[a] ?? (a === 'unklar' ? 'Unklar. Bitte noch einmal fragen.' : 'Keine Antwort erkannt.'));
  return a;
}

export async function auswahl({ sagen, warten, zeit, themen }) {
  await sagen('Ich lese vor. Bitte nicken, wenn es stimmt.');
  for (const thema of themen) {
    await sagen(`${thema}?`);
    let a = await warten(zeit);
    if (a === 'abbruch') return null;
    if (PROBLEM[a]) { await sagen(PROBLEM[a]); return null; }
    if (a !== 'ja' && a !== 'unklar') continue;
    await sagen(`${thema}, richtig?`);
    a = await warten(zeit);
    if (a === 'abbruch') return null;
    if (PROBLEM[a]) { await sagen(PROBLEM[a]); return null; }
    if (a === 'ja') { await sagen(`Sie hat ausgewählt: ${thema}.`); return thema; }
    await sagen('Nicht bestätigt. Ich lese weiter.');
  }
  await sagen('Ende der Liste. Nichts ausgewählt.');
  return null;
}
