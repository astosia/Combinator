// Combinator's watchapp, phone side.
//
// - Keeps the list of installed plugins' sources in localStorage, which Combinator's plugin shares, so
//   its settings page can offer every source (a plugin can't list them itself).
// - Reads Combinator's own lines (combinator/line) and sends them to the watch as they change.

var keys = require('message_keys');
var SELF_UUID = '06e8017e-1d20-413a-be8e-e660ccc00414';
var CATALOGUE_KEY = 'combo-catalogue';
var READABLE_SHAPES = ['shortText', 'numericValue', 'timestamp', 'boolean', 'longText'];
var COMBO_HOLDS = ['Location', 'Calendar', 'ReadMusic', 'ReadWatchSettings', 'ReadApps'];   // as in package.json: what Combinator can read with

// The permissions a source asks of whoever reads it that Combinator doesn't hold
function needsOf(source) {
  return (source.callerPermissions || []).map(function (p) { return typeof p === 'string' ? p : (p && p.name) || ''; })
    .filter(function (name) { return name && COMBO_HOLDS.indexOf(name) === -1; });
}
// Find My Phone's source: reading it makes the phone ring, so Combinator never does
function ringsPhone(source) {
  return (source.callerPermissions || []).some(function (p) { return (typeof p === 'string' ? p : (p && p.name)) === 'FindMyPhone'; });
}
var MAX_SEND = 1600;   // the watch keeps this much text, in bytes

// ---------------------------------------------------------------- the plugin list

// Every installed plugin's sources with a reading Combinator can show as text, and the names of the
// plugins with none (so the settings page can say why they're not offered)
function catalogueFrom(plugins) {
  var out = [];
  var skipped = [];
  (plugins || []).forEach(function (plugin) {
    if (!plugin || plugin.uuid === SELF_UUID) return;
    var before = out.length;
    (plugin.sources || []).forEach(function (source) {
      if (!source || source.category === 'preferences' || source.category === 'combinator' || source.category === 'combo') return;
      var readable = Object.keys(source.properties || {}).filter(function (property) {
        return (source.properties[property] || []).some(function (shape) { return READABLE_SHAPES.indexOf(shape) !== -1; });
      });
      if (!readable.length) return;
      (source.items || []).forEach(function (item) {
        out.push({ plugin: String(plugin.uuid || ''), pluginName: String(plugin.name || ''), category: String(source.category),
                   item: String(item), multiple: !!source.supportsMultiple, needs: needsOf(source),
                   rings: ringsPhone(source) });
      });
    });
    var ownSettings = (plugin.sources || []).length && (plugin.sources || []).every(function (src) { return src && src.category === 'preferences'; });
    if (out.length === before && !ownSettings) {   // (the Pebble app's own settings aren't readings)
      skipped.push({ name: String(plugin.name || plugin.uuid || ''),
                     reason: (plugin.sources || []).length ? 'only pictures or charts' : 'no readings, only actions' });
    }
  });
  return { sources: out.slice(0, 100), skipped: skipped.slice(0, 30) };
}

function keepCatalogue() {
  if (typeof Pebble.enumeratePlugins !== 'function') return;
  try {
    var found = catalogueFrom(Pebble.enumeratePlugins());
    localStorage.setItem(CATALOGUE_KEY, JSON.stringify({ at: Date.now(), sources: found.sources, skipped: found.skipped }));
  } catch (e) {
    console.log('Combinator: listing plugins failed: ' + e);
  }
}

// ---------------------------------------------------------------- the lines, to the watch

// "name\x1ftext" for each line, "\x1e" between lines (the watch splits them)
var lastSent = null;
var sending = false;
var pending = null;

function send(message) {
  if (sending) { pending = message; return; }
  sending = true;
  Pebble.sendAppMessage(message, function () {
    sending = false;
    if (pending) { var next = pending; pending = null; send(next); }
  }, function () {
    sending = false;
    var next = pending || message;
    pending = null;
    setTimeout(function () { send(next); }, 1500);
  });
}

function clean(text) { return String(text || '').replace(/[\x1e\x1f]/g, ' '); }
// the first n characters (whole ones: never half of a pair of UTF-16 units)
function chars(text, n) { return Array.from(text).slice(0, n).join(''); }
// its size in UTF-8, as the watch gets it
function utf8Bytes(text) { return unescape(encodeURIComponent(text)).length; }

// The watchapp's style, from the settings the plugin keeps (the same localStorage): 0 green on
// black, 1 black on white, 2 white on black. (Saving settings refreshes the lines, so this is sent then.)
var STYLE_NUMBERS = { green: 0, light: 1, dark: 2 };
var lastStyle = -1;
// the watchapp's heading: 0 "> COMBINATOR", 1 the time, 2 the time and date
var HEAD_NUMBERS = { name: 0, time: 1, timedate: 2 };
var lastHead = -1;
// whether the watchapp shows how long since each line changed
function showAges() {
  try { return JSON.parse(localStorage.getItem('combo-settings') || '{}').ages !== false; } catch (e) { return true; }
}
function currentHead() {
  try {
    var saved = JSON.parse(localStorage.getItem('combo-settings') || '{}');
    return HEAD_NUMBERS[saved.clockHead] || 0;
  } catch (e) { return 0; }
}
function currentStyle() {
  try {
    var saved = JSON.parse(localStorage.getItem('combo-settings') || '{}');
    return STYLE_NUMBERS[saved.style] || 0;
  } catch (e) { return 0; }
}

function sendLines(instances) {
  var parts = (instances || []).map(function (instance) {
    var p = instance.properties || {};
    var name = p.name && p.name.shortText ? p.name.shortText.text : '';
    var text = p.text && p.text.shortText ? p.text.shortText.text : '';
    // when it last changed, in seconds, for the watch's "5m" (unless that's turned off)
    var at = p.updated && p.updated.timestamp ? Math.round(p.updated.timestamp.value / 1000) : 0;
    return chars(clean(name), 30) + '\x1f' + chars(clean(text), 60) + (at && showAges() ? '\x1f' + at : '');
  });
  var lines = parts.join('\x1e');
  // (bytes, not characters: "°" is two, letters like "ä" two, some three)
  while (utf8Bytes(lines) > MAX_SEND && parts.length) { parts.pop(); lines = parts.join('\x1e'); }
  var style = currentStyle(), head = currentHead();
  if (lines === lastSent && style === lastStyle && head === lastHead) return;
  lastSent = lines;
  lastStyle = style;
  lastHead = head;
  send({ Lines: lines, Status: '', Style: style, ClockHead: head });
}

var subscription = null;

function subscribe() {
  if (subscription) { try { subscription.unsubscribe(); } catch (e) {} subscription = null; }
  if (typeof Pebble.subscribeToSource !== 'function') {
    send({ Status: 'NEEDS PEBBLE APP 2.0' });
    return;
  }
  try {
    subscription = Pebble.subscribeToSource({
      plugin: SELF_UUID, category: 'combinator', item: 'line', properties: ['name', 'text', 'updated'],
      onData: function (envelope) { sendLines(envelope && envelope.instances); },
      onError: function (err) {
        console.log('Combinator lines: ' + (err && err.code));
        send({ Status: String((err && err.code) || 'ERROR').replace(/_/g, ' ') });
      }
    });
  } catch (e) {
    send({ Status: 'NO PLUGINS' });
  }
}

Pebble.addEventListener('ready', function () {
  keepCatalogue();
  subscribe();
});

// The watch asks again (select button)
Pebble.addEventListener('appmessage', function (e) {
  var payload = (e && e.payload) || {};
  if (payload.Refresh !== undefined || payload[keys.Refresh] !== undefined) {
    lastSent = null;
    keepCatalogue();
    subscribe();
  }
});
