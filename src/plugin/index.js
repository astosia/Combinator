// Combinator: joins readings from other plugins into lines of short text: the source combinator/line,
// one entry for each line (up to 20), each with the name the user gave it and its text.
//
// Each line has up to eight parts: readings (a property of another plugin's source and, for a source
// with several entries, which one) and the user's own text, in order, with a separator between them
// ("07:30 | 16:25") or none. A reading can be converted (a Unix time to a time or "3h ago", seconds
// to a duration, °C to °F, wind speeds...), shortened (first word, number only...) and labelled.
// A line can be cut to a set number of characters. Times are written in the clock style chosen in
// settings (a plugin can't know the watch's), and Combinator's own words in the language chosen.
// Emoji are taken out, as watch fonts can't draw them. Find My Phone's source is never read:
// reading it makes the phone ring.
//
// A plugin starts fresh for every request, so the settings live in localStorage, written by the
// settings page (src/config.html) through the config-message channel below.

var SELF_UUID = '06e8017e-1d20-413a-be8e-e660ccc00414';
var STORE_KEY = 'combo-settings';
var MAX_LINES = 20;
var MAX_SUBSCRIPTIONS = 8;   // the Pebble app's limit for one plugin
var READINGS_PER_LINE = 8;   // readings and your own text, together
var MAX_CHARS = 99;
var STYLES = ['green', 'light', 'dark'];
var CUTS = ['all', 'first', 'number', 'droplast', 'chars'];
var CONVERSIONS = ['none', 'time', 'ago', 'duration', 'c2f', 'f2c', 'km2mi', 'mi2km',
  'ms2kmh', 'ms2mph', 'ms2kn', 'ms2bft', 'kmh2ms', 'kmh2mph', 'kmh2kn', 'kmh2bft',
  'mph2kmh', 'mph2ms', 'mph2kn', 'mph2bft', 'kn2kmh', 'kn2mph', 'kn2ms', 'kn2bft'];
var LABEL_MAX = 20;
var ROUNDINGS = ['asis', '0', '1', '2', 'n5', 'n10'];
var WHEN_OPS = ['always', 'gt', 'lt', 'eq', 'ne'];
var CASES = ['asis', 'upper', 'lower', 'title'];
var CHANGED_KEY = 'combo-changed';   // when each line's text last changed: { id: { text, at } }   // a line's max length (0: no limit)
var SEPARATORS = ['|', '/', ',', ';', ':', '.', 'space', 'none'];   // none: your own text parts go between
var READABLE_SHAPES = ['shortText', 'numericValue', 'timestamp', 'boolean', 'longText'];
// Combinator's own words, by language (other plugins' text comes as they write it): month
// abbreviations; time ago (`{n}` the amount), a time to come, and just now; the day letter in
// durations and times ago; on and off
var WORDS = {
  en: { months: 'JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC', ago: '{n} ago', ahead: 'in {n}', now: 'now', day: 'd', on: 'ON', off: 'OFF', days: 'SUN MON TUE WED THU FRI SAT', daysLong: 'Sunday Monday Tuesday Wednesday Thursday Friday Saturday', monthsLong: 'January February March April May June July August September October November December', week: 'WK' },
  es: { months: 'ENE FEB MAR ABR MAY JUN JUL AGO SEP OCT NOV DIC', ago: 'hace {n}', ahead: 'en {n}', now: 'ahora', day: 'd', on: 'SÍ', off: 'NO', days: 'DOM LUN MAR MIÉ JUE VIE SÁB', daysLong: 'Domingo Lunes Martes Miércoles Jueves Viernes Sábado', monthsLong: 'Enero Febrero Marzo Abril Mayo Junio Julio Agosto Septiembre Octubre Noviembre Diciembre', week: 'SEM' },
  fr: { months: 'JANV FÉVR MARS AVR MAI JUIN JUIL AOÛT SEPT OCT NOV DÉC', ago: 'il y a {n}', ahead: 'dans {n}', now: 'à l’instant', day: 'j', on: 'OUI', off: 'NON', days: 'DIM LUN MAR MER JEU VEN SAM', daysLong: 'Dimanche Lundi Mardi Mercredi Jeudi Vendredi Samedi', monthsLong: 'Janvier Février Mars Avril Mai Juin Juillet Août Septembre Octobre Novembre Décembre', week: 'SEM' },
  de: { months: 'JAN FEB MÄR APR MAI JUN JUL AUG SEP OKT NOV DEZ', ago: 'vor {n}', ahead: 'in {n}', now: 'jetzt', day: 'T', on: 'AN', off: 'AUS', days: 'SO MO DI MI DO FR SA', daysLong: 'Sonntag Montag Dienstag Mittwoch Donnerstag Freitag Samstag', monthsLong: 'Januar Februar März April Mai Juni Juli August September Oktober November Dezember', week: 'KW' },
  it: { months: 'GEN FEB MAR APR MAG GIU LUG AGO SET OTT NOV DIC', ago: '{n} fa', ahead: 'tra {n}', now: 'ora', day: 'g', on: 'SÌ', off: 'NO', days: 'DOM LUN MAR MER GIO VEN SAB', daysLong: 'Domenica Lunedì Martedì Mercoledì Giovedì Venerdì Sabato', monthsLong: 'Gennaio Febbraio Marzo Aprile Maggio Giugno Luglio Agosto Settembre Ottobre Novembre Dicembre', week: 'SETT' },
  pt: { months: 'JAN FEV MAR ABR MAI JUN JUL AGO SET OUT NOV DEZ', ago: 'há {n}', ahead: 'em {n}', now: 'agora', day: 'd', on: 'SIM', off: 'NÃO', days: 'DOM SEG TER QUA QUI SEX SÁB', daysLong: 'Domingo Segunda Terça Quarta Quinta Sexta Sábado', monthsLong: 'Janeiro Fevereiro Março Abril Maio Junho Julho Agosto Setembro Outubro Novembro Dezembro', week: 'SEM' },
  sv: { months: 'JAN FEB MAR APR MAJ JUN JUL AUG SEP OKT NOV DEC', ago: '{n} sedan', ahead: 'om {n}', now: 'nu', day: 'd', on: 'PÅ', off: 'AV', days: 'SÖN MÅN TIS ONS TOR FRE LÖR', daysLong: 'Söndag Måndag Tisdag Onsdag Torsdag Fredag Lördag', monthsLong: 'Januari Februari Mars April Maj Juni Juli Augusti September Oktober November December', week: 'V' },
  da: { months: 'JAN FEB MAR APR MAJ JUN JUL AUG SEP OKT NOV DEC', ago: '{n} siden', ahead: 'om {n}', now: 'nu', day: 'd', on: 'TIL', off: 'FRA', days: 'SØN MAN TIR ONS TOR FRE LØR', daysLong: 'Søndag Mandag Tirsdag Onsdag Torsdag Fredag Lørdag', monthsLong: 'Januar Februar Marts April Maj Juni Juli August September Oktober November December', week: 'UGE' },
  no: { months: 'JAN FEB MAR APR MAI JUN JUL AUG SEP OKT NOV DES', ago: '{n} siden', ahead: 'om {n}', now: 'nå', day: 'd', on: 'PÅ', off: 'AV', days: 'SØN MAN TIR ONS TOR FRE LØR', daysLong: 'Søndag Mandag Tirsdag Onsdag Torsdag Fredag Lørdag', monthsLong: 'Januar Februar Mars April Mai Juni Juli August September Oktober November Desember', week: 'UKE' },
  fi: { months: 'TAM HEL MAA HUH TOU KES HEI ELO SYY LOK MAR JOU', ago: '{n} sitten', ahead: '{n} päästä', now: 'nyt', day: 'pv', on: 'PÄÄLLÄ', off: 'POIS', days: 'SU MA TI KE TO PE LA', daysLong: 'Sunnuntai Maanantai Tiistai Keskiviikko Torstai Perjantai Lauantai', monthsLong: 'Tammikuu Helmikuu Maaliskuu Huhtikuu Toukokuu Kesäkuu Heinäkuu Elokuu Syyskuu Lokakuu Marraskuu Joulukuu', week: 'VK' },
  nl: { months: 'JAN FEB MRT APR MEI JUN JUL AUG SEP OKT NOV DEC', ago: '{n} geleden', ahead: 'over {n}', now: 'nu', day: 'd', on: 'AAN', off: 'UIT', days: 'ZO MA DI WO DO VR ZA', daysLong: 'Zondag Maandag Dinsdag Woensdag Donderdag Vrijdag Zaterdag', monthsLong: 'Januari Februari Maart April Mei Juni Juli Augustus September Oktober November December', week: 'WK' }
};
var LANGUAGES = ['auto'].concat(Object.keys(WORDS));

// The words for the language chosen; "auto": the watch's language if the Pebble app says, else the
// phone's, else English
function words(settings) {
  var code = settings && settings.lang;
  if (!code || code === 'auto') {
    var found = '';
    try { found = (Pebble.getActiveWatchInfo && Pebble.getActiveWatchInfo().language) || ''; } catch (e) {}
    if (!found) { try { found = (typeof navigator !== 'undefined' && navigator.language) || ''; } catch (e) {} }
    code = String(found).slice(0, 2).toLowerCase();
    if (code === 'nb' || code === 'nn') code = 'no';
  }
  return WORDS[code] || WORDS.en;
}
function monthName(date, settings) { return words(settings).months.split(' ')[date.getMonth()]; }

// ---------------------------------------------------------------- date parts

// A date part (its `format`), from the phone's clock, in the language chosen: the day of the week
// (WED, Wednesday), the day of the month (9, 09), a date (9 DEC, DEC 9, 09/12, 12/09), the week
// number (WK 50, 50; ISO weeks, starting on Monday), the month (DEC, December), the year (2026, 26)
var DATE_FORMATS = ['weekday', 'weekdayLong', 'day', 'day2', 'dmon', 'mond', 'ddmm', 'mmdd', 'week', 'weekNum', 'month', 'monthLong', 'year', 'year2'];
function isoWeek(date) {
  var d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  d.setDate(d.getDate() + 3 - (d.getDay() + 6) % 7);   // the Thursday of this week
  var firstThursday = new Date(d.getFullYear(), 0, 4);
  return 1 + Math.round(((d - firstThursday) / 86400000 - 3 + (firstThursday.getDay() + 6) % 7) / 7);
}
function dateText(format, settings, date) {
  var w = words(settings);
  var day = date.getDate(), mon = date.getMonth();
  switch (format) {
    case 'weekday': return w.days.split(' ')[date.getDay()];
    case 'weekdayLong': return w.daysLong.split(' ')[date.getDay()];
    case 'day': return String(day);
    case 'day2': return pad2(day);
    case 'mond': return monthName(date, settings) + ' ' + day;
    case 'ddmm': return pad2(day) + '/' + pad2(mon + 1);
    case 'mmdd': return pad2(mon + 1) + '/' + pad2(day);
    case 'week': return w.week + ' ' + isoWeek(date);
    case 'weekNum': return String(isoWeek(date));
    case 'month': return monthName(date, settings);
    case 'monthLong': return w.monthsLong.split(' ')[mon];
    case 'year': return String(date.getFullYear());
    case 'year2': return pad2(date.getFullYear() % 100);
    default: return day + ' ' + monthName(date, settings);   // dmon
  }
}
function dateParts(settings) {
  return settings.lines.some(function (line) { return line.readings.some(function (r) { return r.kind === 'date'; }); });
}
var LINE_SOURCE = 'combinator/line';
var CATALOGUE_KEY = 'combo-catalogue';   // the installed plugins' sources, kept by the watchapp

// ---------------------------------------------------------------- settings

// { lines: [{ id, name, readings: [{ plugin, category, item, property, which }], sep }], sources, clock, zero, ampm }
// A line's id stays the same when it's renamed, so a watch can keep asking for that line.
// which: "1"-"5" for a position in the source's list, or "id:<instanceId>" for a particular entry
function normalise(raw) {
  raw = raw && typeof raw === 'object' ? raw : {};
  var lines = [];
  var ids = {};
  var given = Array.isArray(raw.lines) ? raw.lines.filter(function (line) { return line && typeof line === 'object'; }) : [];
  // (settings from the first version had four fixed lines: keep only those in use)
  if (given.length && given.every(function (line) { return !line.id; })) {
    given = given.filter(function (line) { return Array.isArray(line.readings) && line.readings.some(Boolean); });
  }
  if (!given.length) given = [{}];
  for (var i = 0; i < Math.min(given.length, MAX_LINES); i++) {
    var line = given[i];
    var id = /^[a-z0-9]{1,16}$/.test(String(line.id || '')) && !ids[line.id] ? String(line.id) : newLineId(ids);
    ids[id] = true;
    // (default names were "Line 1", "Line 2"...: now "Combo 1"...; names you've given are kept)
    var name = noEmoji(line.name).trim().slice(0, 30).replace(/^Line (\d+)$/, 'Combo $1') || ('Combo ' + (i + 1));
    var readings = (Array.isArray(line.readings) ? line.readings : []).filter(function (r) {
      return r && (r.kind === 'text' || r.kind === 'date' || (r.category && r.item && r.property && r.plugin !== SELF_UUID));
    }).slice(0, READINGS_PER_LINE).map(function (r) {
      // your own text, as an element of the line
      if (r.kind === 'text') return { kind: 'text', text: noEmoji(r.text).slice(0, LABEL_MAX) };
      // a date part, from the phone's clock
      if (r.kind === 'date') return { kind: 'date', format: DATE_FORMATS.indexOf(r.format) !== -1 ? r.format : 'dmon' };
      var chars = parseInt(r.chars, 10);
      return {
        plugin: r.plugin ? String(r.plugin) : '',
        category: String(r.category),
        item: String(r.item),
        property: String(r.property),
        which: /^([1-5]|id:.+)$/.test(String(r.which)) ? String(r.which) : '1',
        label: r.label ? String(r.label).slice(0, 60) : '',
        // how much of it to show (shortened()), and text just before and after it, exactly as typed
        conv: CONVERSIONS.indexOf(r.conv) !== -1 ? r.conv : 'none',
        cut: CUTS.indexOf(r.cut) !== -1 ? r.cut : 'all',
        chars: chars > 0 ? Math.min(chars, MAX_CHARS) : 3,
        before: noEmoji(r.before).slice(0, LABEL_MAX),
        after: noEmoji(r.after).slice(0, LABEL_MAX),
        // its number rounded (roundedText()); left out instead of "--" when it isn't answering; and
        // shown only when its number is above / below / equal to / not `when.value`
        round: ROUNDINGS.indexOf(r.round) !== -1 ? r.round : 'asis',
        missing: r.missing === 'hide' ? 'hide' : 'dash',
        when: r.when && WHEN_OPS.indexOf(r.when.op) !== -1 && isFinite(parseFloat(r.when.value))
              ? { op: r.when.op, value: parseFloat(r.when.value) } : { op: 'always', value: 0 }
      };
    });
    var max = parseInt(line.max, 10);
    lines.push({ id: id, name: name, readings: readings, sep: SEPARATORS.indexOf(line.sep) !== -1 ? line.sep : '|',
                 max: max > 0 ? Math.min(max, MAX_CHARS) : 0,
                 // when cut to its max length: end in nothing, "…" or "..."; and its capitals
                 ellipsis: ['none', 'char', 'dots'].indexOf(line.ellipsis) !== -1 ? line.ellipsis : 'none',
                 textCase: CASES.indexOf(line.textCase) !== -1 ? line.textCase : 'asis' });
  }
  // sources typed in on the settings page, kept so they're offered again
  var sources = (Array.isArray(raw.sources) ? raw.sources : []).filter(function (x) {
    return x && x.category && x.item;
  }).slice(0, 8).map(function (x) {
    return { plugin: x.plugin ? String(x.plugin) : '', category: String(x.category), item: String(x.item) };
  });
  return {
    lines: lines,
    sources: sources,
    clock: raw.clock === '12' ? '12' : '24',
    zero: raw.zero === undefined ? true : !!raw.zero,
    ampm: !!raw.ampm,
    // the Combinator watchapp's look: green on black, black on white or white on black
    style: STYLES.indexOf(raw.style) !== -1 ? raw.style : 'green',
    // the language of Combinator's own words (months, "ago", ON/OFF...)
    lang: LANGUAGES.indexOf(raw.lang) !== -1 ? raw.lang : 'auto',
    // the watchapp's heading: "> COMBINATOR", or a live clock (the time, or the time and date)
    clockHead: ['name', 'time', 'timedate'].indexOf(raw.clockHead) !== -1 ? raw.clockHead : 'name',
    // the watchapp shows how long since each line changed ("5m")
    ages: raw.ages !== false
  };
}

// How much of a reading to show (its `cut`): all of it; the first word ("8 days" -> "8"); just the
// number ("12°C" -> "12", "-3.5 mm" -> "-3.5"); all but the last word ("Rain at 14:00" -> "Rain at");
// or its first `chars` characters. Where that leaves nothing (no number, a single word), all of it.
function shortened(text, r) {
  if (!text || !r || !r.cut || r.cut === 'all') return text;
  var words = text.trim().split(/\s+/);
  var out = text;
  if (r.cut === 'first') out = words[0];
  else if (r.cut === 'droplast') out = words.length > 1 ? words.slice(0, -1).join(' ') : text;
  else if (r.cut === 'number') { var m = text.match(/[-−]?\d+(?:[.,]\d+)?/); out = m ? m[0] : text; }
  else if (r.cut === 'chars') out = Array.from(text).slice(0, r.chars || 3).join('');
  return out || text;
}

// Emoji (and the symbol blocks they share): watch fonts can't draw them, so they're taken out of
// anything that goes to the watch. Written without the regex "u" flag, for older JavaScript engines.
var EMOJI = /\uD83C[\uDC00-\uDFFF]|\uD83D[\uDC00-\uDFFF]|\uD83E[\uDC00-\uDFFF]|\uDB40[\uDC20-\uDC7F]|[⌀-⏿☀-➿⬀-⯿︎️‍⃣]|[\uD800-\uDFFF]/g;
function noEmoji(text) { return String(text || '').replace(EMOJI, '').replace(/  +/g, ' '); }

// A line's text cut to its max length, in characters (not bytes: "°" counts as one)
// (`ellipsis`: what a cut line ends in, within its max length: nothing, "…" or "...")
function limited(text, max, ellipsis) {
  if (!max || !text) return text;
  var chars = Array.from(text);
  if (chars.length <= max) return text;
  var end = ellipsis === 'char' ? '…' : ellipsis === 'dots' ? '...' : '';
  var keep = Math.max(0, max - Array.from(end).length);
  return chars.slice(0, keep).join('').replace(/\s+$/, '') + end;
}

// A reading's number rounded (its `round`): to 0, 1 or 2 decimal places, or to the nearest 5 or
// 10; the first number in the text, the rest kept ("12.345 mm" -> "12.3 mm")
function roundedText(text, round) {
  if (!text || !round || round === 'asis') return text;
  return text.replace(/[-−]?\d+(?:[.,]\d+)?/, function (m) {
    var comma = m.indexOf(',') !== -1;
    var v = parseFloat(m.replace('−', '-').replace(',', '.'));
    var out;
    if (round === 'n5' || round === 'n10') out = String(Math.round(v / (round === 'n5' ? 5 : 10)) * (round === 'n5' ? 5 : 10));
    else out = v.toFixed(parseInt(round, 10));
    return comma ? out.replace('.', ',') : out;
  });
}

// Whether a reading passes its "show only when" (its `when`), by its first number; with no number,
// it shows
function passes(text, when) {
  if (!when || when.op === 'always') return true;
  var m = String(text || '').match(/[-−]?\d+(?:[.,]\d+)?/);
  if (!m) return true;
  var v = parseFloat(m[0].replace('−', '-').replace(',', '.'));
  switch (when.op) {
    case 'gt': return v > when.value;
    case 'lt': return v < when.value;
    case 'eq': return v === when.value;
    case 'ne': return v !== when.value;
  }
  return true;
}

// A line's capitals (its `textCase`)
function cased(text, textCase) {
  if (textCase === 'upper') return text.toUpperCase();
  if (textCase === 'lower') return text.toLowerCase();
  if (textCase === 'title') return text.toLowerCase().replace(/(^|[\s\-\/(|])(\S)/g, function (m, a, b) { return a + b.toUpperCase(); });
  return text;
}

function newLineId(taken) {
  for (;;) {
    var id = 'l' + Math.floor(Math.random() * 0x7fffffff).toString(36);
    if (!taken[id]) return id;
  }
}

function loadSettings() {
  try {
    return normalise(JSON.parse(localStorage.getItem(STORE_KEY) || '{}'));
  } catch (e) {
    return normalise({});
  }
}

// ---------------------------------------------------------------- text

function pad2(n) { return (n < 10 ? '0' : '') + n; }

function clockText(date, settings) {
  var h = date.getHours(), m = date.getMinutes();
  if (settings.clock === '12') {
    var h12 = h % 12 || 12;
    return (settings.zero ? pad2(h12) : String(h12)) + ':' + pad2(m) + (settings.ampm ? (h < 12 ? ' AM' : ' PM') : '');
  }
  return (settings.zero ? pad2(h) : String(h)) + ':' + pad2(m);
}

// One reading as text: its short text; else its number (a space before a unit that's a word:
// "2 DAYS", "4.6%"); a time in the chosen clock style, or "30 SEP" when more than a day away;
// ON/OFF; or its long text
function readingText(payloads, settings, now) {
  if (!payloads) return '';
  if (payloads.shortText && payloads.shortText.text) return String(payloads.shortText.text);
  var number = payloads.numericValue;
  if (number && typeof number.value === 'number') {
    var v = number.value;
    var shown = Math.abs(v) < 100 && Math.round(v) !== v ? Math.round(v * 10) / 10 : Math.round(v);
    var unit = number.unit && number.unit !== 'ms' ? String(number.unit).trim() : '';
    return shown + (/^[A-Za-z]/.test(unit) ? ' ' : '') + unit;
  }
  if (payloads.timestamp && typeof payloads.timestamp.value === 'number') {
    var t = payloads.timestamp.value;
    if (t > 100000000000) t = t / 1000;   // milliseconds
    var when = new Date(t * 1000);
    var day = 24 * 60 * 60 * 1000;
    if (Math.abs(when.getTime() - now) < day) return clockText(when, settings);
    return when.getDate() + ' ' + monthName(when, settings);
  }
  if (payloads.boolean) return payloads.boolean.value ? words(settings).on : words(settings).off;
  if (payloads.longText && payloads.longText.text) return String(payloads.longText.text);
  return '';
}

// ---------------------------------------------------------------- conversions

// A reading's number: its numeric value or timestamp, or the first number in its text ("1765224300",
// "12.5 km", "-3,5"); null if there isn't one
function readingNumber(payloads) {
  if (!payloads) return null;
  if (payloads.numericValue && typeof payloads.numericValue.value === 'number') return payloads.numericValue.value;
  if (payloads.timestamp && typeof payloads.timestamp.value === 'number') return payloads.timestamp.value;
  var text = (payloads.shortText && payloads.shortText.text) || (payloads.longText && payloads.longText.text) || '';
  var m = String(text).match(/[-−]?\d+(?:[.,]\d+)?/);
  return m ? parseFloat(m[0].replace('−', '-').replace(',', '.')) : null;
}

// a number to show, to `places` decimal places (whole numbers from 100 up), without trailing zeros
function shownNumber(v, places) {
  if (Math.abs(v) >= 100) places = 0;
  var f = Math.pow(10, places);
  return String(Math.round(v * f) / f);
}

// Unit conversions: [factor, offset, unit shown, decimal places]
var UNIT_CONVERSIONS = {
  c2f: [9 / 5, 32, '°F', 0], f2c: [5 / 9, -32 * 5 / 9, '°C', 0],
  km2mi: [0.621371, 0, ' mi', 1], mi2km: [1.609344, 0, ' km', 1],
  // wind speed
  ms2kmh: [3.6, 0, ' km/h', 0], ms2mph: [2.236936, 0, ' mph', 0], ms2kn: [1.943844, 0, ' kn', 0],
  kmh2ms: [1 / 3.6, 0, ' m/s', 1], kmh2mph: [0.621371, 0, ' mph', 0], kmh2kn: [0.539957, 0, ' kn', 0],
  mph2kmh: [1.609344, 0, ' km/h', 0], mph2ms: [0.44704, 0, ' m/s', 1], mph2kn: [0.868976, 0, ' kn', 0],
  kn2kmh: [1.852, 0, ' km/h', 0], kn2mph: [1.150779, 0, ' mph', 0], kn2ms: [0.514444, 0, ' m/s', 1]
};

// Wind speed in m/s as a Beaufort force ("F5"): the force whose band it falls in
var BEAUFORT_MS = [0.5, 1.6, 3.4, 5.5, 8.0, 10.8, 13.9, 17.2, 20.8, 24.5, 28.5, 32.7];   // the top of forces 0-11
var TO_MS = { ms2bft: 1, kmh2bft: 1 / 3.6, mph2bft: 0.44704, kn2bft: 0.514444 };
function beaufort(ms) {
  var force = 0;
  while (force < BEAUFORT_MS.length && Math.abs(ms) >= BEAUFORT_MS[force]) force++;
  return 'F' + force;
}

// A reading converted (its `conv`): a Unix time (seconds or milliseconds) as a clock time today or
// else a date, or as how long ago ("5m ago", "in 3h"); seconds as a duration ("1h 30m"); or a unit
// to another. Without a number to convert, it's shown as it is.
function convertedText(payloads, r, settings, now) {
  var conv = r && r.conv;
  if (!conv || conv === 'none') return readingText(payloads, settings, now);
  var n = readingNumber(payloads);
  if (n === null || !isFinite(n)) return readingText(payloads, settings, now);
  if (conv === 'time' || conv === 'ago') {
    var ms = Math.abs(n) > 100000000000 ? n : n * 1000;
    if (conv === 'time') {
      var when = new Date(ms);
      if (Math.abs(ms - now) < 24 * 60 * 60 * 1000) return clockText(when, settings);
      return when.getDate() + ' ' + monthName(when, settings);
    }
    var ago = Math.round((now - ms) / 1000);
    var span = Math.abs(ago);
    var w = words(settings);
    var amount = span < 60 ? null : span < 3600 ? Math.floor(span / 60) + 'm'
               : span < 48 * 3600 ? Math.floor(span / 3600) + 'h' : Math.floor(span / 86400) + w.day;
    if (!amount) return w.now;
    return (ago >= 0 ? w.ago : w.ahead).replace('{n}', amount);
  }
  if (conv === 'duration') {
    var secs = Math.round(Math.abs(n));
    var d = Math.floor(secs / 86400), h = Math.floor(secs % 86400 / 3600), m = Math.floor(secs % 3600 / 60), sec = secs % 60;
    var out = d ? d + words(settings).day + ' ' + h + 'h' : h ? h + 'h ' + m + 'm' : m ? m + 'm' + (sec ? ' ' + sec + 's' : '') : sec + 's';
    return (n < 0 ? '-' : '') + out;
  }
  if (TO_MS[conv]) return beaufort(n * TO_MS[conv]);
  var unit = UNIT_CONVERSIONS[conv];
  // (rounded to the decimal places chosen, from the full number, rather than its usual places)
  var places = r.round === '0' || r.round === '1' || r.round === '2' ? parseInt(r.round, 10) : unit && unit[3];
  if (unit) return (r.round === '0' || r.round === '1' || r.round === '2' ? (n * unit[0] + unit[1]).toFixed(places)
                                                                          : shownNumber(n * unit[0] + unit[1], places)) + unit[2];
  return readingText(payloads, settings, now);
}

function joiner(sep) {
  if (sep === 'none') return '';   // the parts joined as they are: separators are your own text parts
  if (sep === '|' || sep === '/') return ' ' + sep + ' ';
  if (sep === 'space') return ' ';
  return sep + ' ';
}

// ---------------------------------------------------------------- reading other plugins

function sourceKey(r) { return (r.plugin || '') + '|' + r.category + '|' + r.item; }

// One request per source, asking for every property the line wants from it
function requestsFor(readings) {
  var byKey = {};
  var order = [];
  readings.forEach(function (r) {
    if (r.kind === 'text' || r.kind === 'date') return;   // (your own text, a date: nothing to read)
    var key = sourceKey(r);
    if (!byKey[key]) {
      byKey[key] = { category: r.category, item: r.item, properties: [] };
      if (r.plugin) byKey[key].plugin = r.plugin;
      order.push(key);
    }
    if (byKey[key].properties.indexOf(r.property) === -1) byKey[key].properties.push(r.property);
  });
  return order.map(function (key) { return { key: key, request: byKey[key] }; });
}

function pickInstance(instances, which) {
  instances = instances || [];
  if (String(which).indexOf('id:') === 0) {
    var id = String(which).slice(3);
    return instances.filter(function (x) { return String(x.instanceId) === id; })[0] || null;
  }
  return instances[(parseInt(which, 10) || 1) - 1] || null;
}

// The lines' texts: each line's readings joined by its separator ("--" for one that can't be read
// now; nothing at all if none can). Each source is read once, whichever lines use it.
// `subscribe` (only while answering a source request) asks to be called again when a source
// changes: the first 8 sources (the Pebble app's limit); the rest are read again on each refresh.
async function lineTexts(settings, subscribe) {
  var all = [];
  var ringing = ringingSources();
  settings.lines.forEach(function (line) {
    all = all.concat(line.readings.filter(function (r) { return r.kind || !rings(r, ringing); }));
  });
  var now = Date.now();
  var envelopes = {};
  await Promise.all(requestsFor(all).map(async function (entry, n) {
    if (subscribe && n < MAX_SUBSCRIPTIONS) {
      try { Pebble.subscribeSource(entry.request); } catch (e) { console.log('subscribe ' + entry.key + ': ' + (e && e.message || e)); }
    }
    try {
      envelopes[entry.key] = await Pebble.readSource(entry.request);
    } catch (e) {
      console.log('read ' + entry.key + ': ' + ((e && (e.code || e.message)) || e));
      envelopes[entry.key] = null;
    }
  }));
  return settings.lines.map(function (line) {
    var answered = 0, missing = 0;
    var texts = line.readings.map(function (r) {
      if (r.kind === 'text') return r.text;
      if (r.kind === 'date') return dateText(r.format, settings, new Date(now));
      var envelope = envelopes[sourceKey(r)];
      var instance = envelope && pickInstance(envelope.instances, r.which);
      var payloads = instance && instance.properties && instance.properties[r.property];
      var converted = noEmoji(convertedText(payloads, r, settings, now)).trim();
      if (!converted) {   // (not answering at the moment)
        if (r.missing === 'hide') return '';
        missing++;
        return '--';
      }
      answered++;
      if (!passes(converted, r.when)) return '';   // "show only when" not met
      return r.before + shortened(roundedText(converted, r.round), r) + r.after;
    });
    // nothing answering and nothing to show but dashes or your own text: the line is blank
    var readings = line.readings.filter(function (r) { return !r.kind; }).length;
    if (readings && !answered && line.readings.every(function (r) { return !r.kind ? r.missing === 'hide' : true; })) return '';
    return cased(texts.filter(function (t) { return t !== ''; }).join(joiner(line.sep)), line.textCase);
  });
}

// ---------------------------------------------------------------- the lines (combinator/line)

// When each line's text last changed (ms), kept in localStorage by line id
function changeTimes(settings, texts) {
  var kept = {};
  try { kept = JSON.parse(localStorage.getItem(CHANGED_KEY) || '{}') || {}; } catch (e) { kept = {}; }
  var now = Date.now(), out = [], next = {};
  settings.lines.forEach(function (line, i) {
    var was = kept[line.id];
    var at = was && was.text === texts[i] ? was.at : now;
    next[line.id] = { text: texts[i], at: at };
    out.push(at);
  });
  try { localStorage.setItem(CHANGED_KEY, JSON.stringify(next)); } catch (e) {}
  return out;
}

function validUntil(settings) {
  var now = Date.now();
  var until = now + (agoParts(settings) ? 15 : 30) * 60 * 1000;
  if (dateParts(settings)) {
    var midnight = new Date(now);
    midnight.setHours(24, 0, 30, 0);
    until = Math.min(until, midnight.getTime());
  }
  return until;
}

function agoParts(settings) {
  return settings.lines.some(function (line) { return line.readings.some(function (r) { return r.conv === 'ago'; }); });
}

// One entry for each line, in order: its id, its name and its text
Pebble.registerSourceHandler(async function (request, respond) {
  if (request.category + '/' + request.item !== LINE_SOURCE) {
    respond.error('INVALID_REQUEST', 'No such source');
    return;
  }
  var settings = loadSettings();
  // each cut to its line's max length (the settings page's preview shows the whole text, and what's cut)
  var texts = (await lineTexts(settings, true)).map(function (text, i) {
    return limited(text, settings.lines[i].max, settings.lines[i].ellipsis);
  });
  var changed = changeTimes(settings, texts);
  respond.data({
    // a time more than a day away is shown as a date, so look again now and then
    // ("5m ago" goes stale: with a time-ago part, every 15 minutes)
    // (a date part: just after midnight too)
    validUntilMs: validUntil(settings),
    instances: settings.lines.map(function (line, i) {
      return {
        instanceId: line.id,
        properties: {
          name: { shortText: { text: line.name } },
          text: { shortText: { text: texts[i] }, longText: { text: texts[i] } },
          // when its text last changed (the watchapp shows "5m" and so on)
          updated: { timestamp: { value: changed[i] } }
        }
      };
    })
  });
});

// ---------------------------------------------------------------- the settings page

// A plugin can't list the installed plugins, so the settings page offers the sources it can find by
// asking: the common ones below (the Pebble app's own and the usual plugin categories), the ones on
// the Pebble app's Plugins > Complications tab, any already in a line, and any typed in. Each that
// answers is shown with its entries and readings, and what they read now, as the Pebble app does.
var KNOWN_SOURCES = [
  ['weather', 'location'], ['weather', 'sun'], ['weather', 'moon'], ['weather', 'aurora'],
  ['phone', 'phone_state'], ['calendar', 'event'], ['music', 'track'], ['music', 'identified'],
  ['finance', 'stock'], ['reminders', 'list'], ['people', 'location'], ['home', 'light'],
  ['watch', 'switch_setting'], ['watch', 'number_setting'], ['watch', 'text_setting'], ['watch', 'app_setting'],
  ['watch', 'app']
];
var PROBE_TIMEOUT_MS = 6000;
var PROBE_INSTANCES = 10;

// (The Pebble app's plugin runtime has no working timers: depending on the app version setTimeout
// is missing, or there but throws "setTimeout is not available to plugins". readSource times out
// by itself there, so this only adds a limit where timers work, as in tests.)
function withTimeout(promise, ms) {
  var timer, fail;
  var timedOut = new Promise(function (resolve, reject) { fail = reject; });
  try {   // (outside the Promise executor, where a throw would only become a rejection)
    timer = setTimeout(function () { var e = new Error('timed out'); e.code = 'TIMEOUT'; fail(e); }, ms);
  } catch (e) {
    return promise;   // no setTimeout at all (ReferenceError), or one that refuses
  }
  timedOut.catch(function () {});   // (no unhandled rejection once the reading wins)
  return Promise.race([promise, timedOut]).then(
    function (v) { try { clearTimeout(timer); } catch (e) {} return v; },
    function (e) { try { clearTimeout(timer); } catch (e2) {} throw e; });
}

function textOf(payload) { return payload && payload.shortText ? String(payload.shortText.text || '') : ''; }

// The sources on the Pebble app's Plugins > Complications tab (preferences/complications)
async function preferredSources() {
  try {
    var envelope = await withTimeout(Pebble.readSource({ category: 'preferences', item: 'complications' }), PROBE_TIMEOUT_MS);
    return (envelope.instances || []).map(function (instance) {
      var p = instance.properties || {};
      return { category: textOf(p.category), item: textOf(p.item) };
    }).filter(function (s) { return s.category && s.item; });
  } catch (e) {
    return [];
  }
}

// An entry's name: its name / title / label, else its first short text, else its id
function instanceName(instance, i) {
  var p = instance.properties || {};
  var name = textOf(p.name) || textOf(p.title) || textOf(p.label);
  if (!name) {
    Object.keys(p).some(function (key) { name = textOf(p[key]); return name; });
  }
  return name || String(instance.instanceId || ('Entry ' + (i + 1)));
}

// What one source offers: its entries (id, name, each reading's text now) and its readings in
// order. `error` (and nothing else) if it can't be read.
async function describeSource(source, settings) {
  if (rings(source, ringingSources())) {   // (not even to look: it would ring the phone)
    return { plugin: source.plugin || '', pluginName: source.pluginName || '', category: source.category, item: source.item,
             custom: !!source.custom, needs: ['FindMyPhone'], error: 'PERMISSION_DENIED' };
  }
  var request = { category: source.category, item: source.item, limit: PROBE_INSTANCES };
  if (source.plugin) request.plugin = source.plugin;
  var out = { plugin: source.plugin || '', pluginName: source.pluginName || '', category: source.category, item: source.item,
              custom: !!source.custom, needs: source.needs || [] };
  try {
    var envelope = await withTimeout(Pebble.readSource(request), PROBE_TIMEOUT_MS);
    var now = Date.now();
    var properties = [];
    out.instances = (envelope.instances || []).slice(0, PROBE_INSTANCES).map(function (instance, i) {
      var values = {};
      Object.keys(instance.properties || {}).forEach(function (property) {
        var payload = instance.properties[property];
        var readable = payload && READABLE_SHAPES.some(function (shape) { return payload[shape] !== undefined; });
        if (!readable) return;   // icons, images, series
        if (properties.indexOf(property) === -1) properties.push(property);
        values[property] = readingText(payload, settings, now);
      });
      return { id: String(instance.instanceId || ''), name: instanceName(instance, i), values: values };
    });
    out.properties = properties;
  } catch (e) {
    out.error = String((e && (e.code || e.message)) || e);
  }
  return out;
}

// ---- the installed plugins' sources, from Combinator's watchapp ----
// A plugin can't list the installed plugins, but a watchapp's PebbleKit JS can
// (Pebble.enumeratePlugins). Combinator's own watchapp keeps the list in localStorage, which this
// plugin shares with it, each time it's opened (src/pkjs/index.js).
function loadCatalogue() {
  try { return JSON.parse(localStorage.getItem(CATALOGUE_KEY) || 'null'); } catch (e) { return null; }
}

// Sources never read: Find My Phone's (reading it makes the phone ring), as the watchapp's plugin
// list marks them; by category/item, with and without the plugin's uuid
function ringingSources() {
  var out = {};
  var catalogue = loadCatalogue();
  ((catalogue && catalogue.sources) || []).forEach(function (s) {
    if (s.rings || (s.needs || []).indexOf('FindMyPhone') !== -1) {
      out[(s.plugin || '') + '|' + s.category + '|' + s.item] = true;
      out['|' + s.category + '|' + s.item] = true;
    }
  });
  return out;
}
// (also by name, for a plugin list from before sources were marked, or none yet)
var RINGING_NAME = /find.?my.?phone|find.?phone|phone.?finder|ring.?phone/i;
function rings(r, ringing) {
  return !!(ringing[sourceKey(r)] || ringing['|' + r.category + '|' + r.item] ||
            RINGING_NAME.test(r.category + ' ' + r.item + ' ' + (r.pluginName || '')));
}

async function findSources(settings, extra) {
  var list = [];
  var seen = {};
  var catalogue = loadCatalogue();
  var names = {};   // plugin uuid -> its name, from the watchface's list
  var add = function (s, custom) {
    if (!s || !s.category || !s.item || (s.category === 'combinator' || s.category === 'combo') || s.category === 'preferences') return;
    // the same source with and without its plugin's uuid is still the same source
    var loose = '|' + s.category + '|' + s.item;
    var key = sourceKey(s);
    if (seen[key] || (!s.plugin && seen[loose])) return;
    seen[key] = true;
    seen[loose] = true;
    list.push({ plugin: s.plugin || '', category: String(s.category), item: String(s.item), custom: !!custom,
                pluginName: s.pluginName || '', needs: Array.isArray(s.needs) ? s.needs : [] });
  };
  ((catalogue && catalogue.sources) || []).forEach(function (s) { add(s); });
  KNOWN_SOURCES.forEach(function (s) { add({ category: s[0], item: s[1] }); });
  (await preferredSources()).forEach(function (s) { add(s); });
  settings.lines.forEach(function (line) { line.readings.forEach(function (r) { if (!r.kind) add(r); }); });
  (settings.sources || []).concat(extra || []).forEach(function (s) { add(s, true); });
  return Promise.all(list.map(function (s) { return describeSource(s, settings); }));
}

function catalogueInfo() {
  var c = loadCatalogue();
  return c ? { at: c.at, count: (c.sources || []).length, skipped: c.skipped || [] } : null;
}

// Sources for what's typed in the settings page's Source box: "Muninn: stats" or "muninn stats"
// (category and item, as the Pebble app shows them), or just "muninn", tried with the item names
// plugins usually use. Only those that answer come back.
var USUAL_ITEMS = ['location', 'stats', 'status', 'state', 'current', 'now', 'today', 'summary', 'info', 'data',
                   'main', 'default', 'battery', 'usage', 'account', 'balance', 'next', 'list', 'event', 'track',
                   'item', 'device', 'sun', 'moon', 'aurora', 'stock', 'score', 'game', 'tasks', 'value'];
function typedCandidates(text) {
  var clean = String(text || '').trim().toLowerCase();
  if (!clean) return [];
  var parts = clean.indexOf(':') !== -1 ? clean.split(':') : clean.split(/\s+/);
  var category = parts.shift().trim().replace(/\s+/g, '_');
  var item = parts.join(' ').trim().replace(/\s+/g, '_');
  if (!category) return [];
  if (item) return [{ category: category, item: item }];
  var items = USUAL_ITEMS.slice();
  KNOWN_SOURCES.forEach(function (s) { if (s[0] === category && items.indexOf(s[1]) === -1) items.unshift(s[1]); });
  return items.map(function (i) { return { category: category, item: i }; });
}

async function lookUp(text, settings) {
  var found = await Promise.all(typedCandidates(text).map(function (s) { return describeSource(s, settings); }));
  return found.filter(function (s) { return !s.error; });
}

async function previews(settings) {
  return lineTexts(settings, false);
}

Pebble.registerConfigHandler(async function (message, respond) {
  var type = message && message.type;
  try {
    if (type === 'load') {
      var settings = loadSettings();
      respond({ settings: settings, previews: await previews(settings) });
    } else if (type === 'sources') {
      respond({ sources: await findSources(normalise(message.settings || loadSettings()), message.extra), catalogue: catalogueInfo() });
    } else if (type === 'lookup') {
      respond({ sources: await lookUp(message.text, normalise(message.settings || loadSettings())) });
    } else if (type === 'preview') {
      respond({ previews: await previews(normalise(message.settings)) });
    } else if (type === 'save') {
      var saved = normalise(message.settings);
      localStorage.setItem(STORE_KEY, JSON.stringify(saved));
      Pebble.refreshSources([LINE_SOURCE]);
      respond({ ok: true, settings: saved, previews: await previews(saved) });
    } else {
      respond({ error: 'Unknown message' });
    }
  } catch (e) {
    respond({ error: String((e && (e.code || e.message)) || e) });
  }
});

// (for tests in Node)
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { normalise: normalise, readingText: readingText, joiner: joiner, clockText: clockText,
                     lineTexts: lineTexts, requestsFor: requestsFor, pickInstance: pickInstance, findSources: findSources,
                     typedCandidates: typedCandidates, lookUp: lookUp, shortened: shortened, convertedText: convertedText, noEmoji: noEmoji, dateText: dateText, isoWeek: isoWeek, limited: limited, roundedText: roundedText, passes: passes, cased: cased };
}
