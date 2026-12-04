// Sprüche. Welcher kommt, hängt von der Frage ab, damit alle Geräte denselben zeigen.
const Q = {
  high: ['Zu einfach? Die nächste wird gemeiner.', 'Fast alle richtig. Wer hat hier geschummelt?', 'Das war ein Geschenk. Mehr gibt es heute nicht.', 'Okay, ihr seid gut. Noch.'],
  mid: ['Solide. Der Rest: nachsitzen.', 'Halb richtig ist auch halb falsch.', 'Die eine Hälfte jubelt, die andere googelt heimlich.', 'Geteilte Meinung, eindeutige Antwort.'],
  low: ['Autsch. Das tat weh.', 'Wow. Mutig falsch.', 'Das Meeting dazu ist für Montag angesetzt.', 'Keine Sorge, das bleibt unter uns. Und dem Beamer.'],
  none: ['Niemand. Wirklich niemand.', 'Null Treffer. Respekt, das muss man erst mal schaffen.'],
  rightT: ['Richtig!', 'Volltreffer!', 'Zack, sitzt!', 'Genau so!'],
  right: ['Gönn dir einen Schluck.', 'Das war nicht geraten. Oder?', 'Streber:in!', 'Die Konkurrenz schwitzt.'],
  wrongT: ['Leider falsch', 'Daneben!', 'Knapp vorbei ist auch vorbei', 'Ups.'],
  wrong: ['Kopf hoch, Bier hilft.', 'Das bleibt unter uns.', 'Nächste Runde wird besser. Vielleicht.', 'Immerhin warst du schnell.'],
  slow: ['Die Frage ist schon in Rente.', 'Schläfst du schon?', 'Auch nichts sagen ist eine Antwort. Eine falsche.'],
  count: ['Finger auf die Knöpfe!', 'Bier abstellen. Jetzt.', 'Konzentration, bitte.', 'Jetzt wird es ernst.'],
  lead: ['{n} führt. Noch.', '{n} ganz oben. Wer hält dagegen?', 'Alle gegen {n}!', '{n} lässt sich feiern. Zu früh?'],
  up: ['Du kletterst!', 'Aufwärts geht es.', 'Weiter so, Plätze sammeln.'],
  down: ['Rutschpartie.', 'Das war ein Abstieg.', 'Zurückschlagen, sofort!'],
  same: ['Platz gehalten.', 'Stabil. Wie die Kaffeemaschine.', 'Kein Wackeln, keine Bewegung.']
};
export const quip = (kind, n = 0) => Q[kind][Math.abs(n) % Q[kind].length];
export const revealQuip = (right, total, i) => {
  if (!total) return '';
  if (!right) return quip('none', i);
  const r = right / total;
  return quip(r >= 0.75 ? 'high' : r >= 0.4 ? 'mid' : 'low', i);
};
