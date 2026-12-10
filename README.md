# Combinator

A Pebble plugin that combines readings from your other plugins into short lines of text, such as
sunrise and sunset from a weather plugin as `07:30 | 16:25`, or `25 days, 4|5` from several.

The plugin runs on the phone, inside the Pebble app (2.0 or later). Any watchface or app that shows
plugin text can show its lines, and Combinator's own watchapp shows them all at once.

## What it offers

One source, `combinator/line`, with one entry for each line you set up (up to 20). Each entry has the
line's `name` and its `text` (as short and long text), and an id that stays the same when the line is
renamed.

## Setting up lines

Everything is set up on the plugin's settings page, which shows each line as it will look (pinned to
the top of the screen while you scroll through that line's settings) and saves each change as it's
made. It starts with one line, "Combo 1"; "Add another line" adds more, and lines can be moved up
and down the list. Tap a line's name (or its pencil) to rename it, e.g. "Aurora combo".

A line has up to eight **parts**, in any order (Move up / Move down). Each part is a reading from
another plugin, **your own text** (e.g. `wk`, or a separator of your own), or a **date**: the day of
the week (`WED`, `Wednesday`), the day of the month (`9`, `09`), a date (`9 DEC`, `DEC 9`, `09/12`,
`12/09`), the week number (`WK 50`, `50`; ISO weeks), the month (`DEC`, `December`) or the year
(`2026`, `26`), from the phone's clock, in the language chosen. A line with a date part is refreshed
just after midnight.

For a reading:

- **Source:** pick from the sources found (or type to narrow the list, or to look one up by name),
  then **Which** entry for a source with several (by position, or always a particular one), then the
  **Reading**, each shown with what it reads now.
- **Convert:** turn its number into something else first: a Unix time (seconds or milliseconds) into
  a time, or a date if it isn't today, or a time ago (`3h ago`); seconds into a duration (`1h 30m`);
  °C↔°F or km↔miles; or a wind speed between m/s, km/h, mph and knots, or to a Beaufort force (`F5`).
  A line with a time-ago part is refreshed every 15 minutes.
- **Show:** how much of it: all of it, the first word (`8 days` → `8`), the number only
  (`12°C` → `12`), all but the last word, or the first few characters.
- **Round:** its number to a whole number, 1 or 2 decimal places, or the nearest 5 or 10
  (`4.5678` → `4.6`).
- **Show only when its number is** above, below, equal to or not equal to one you choose (e.g. the
  rain chance only above 20); otherwise it's left out. A reading with no number always shows.
- **When not answering:** show `--`, or leave it out. A line where nothing answers and every reading
  is left out is blank.
- **Label before / after:** text added right next to it, exactly as typed, with no separator:
  `8` with `d` after makes `8d`.

For the whole line:

- **Separator:** `|` or `/` (with a space either side), `,` `;` `:` `.` (with a space after), a space,
  or **none**. With none, the parts are joined exactly as they are, so your own text parts can be the
  separators: a different one in each gap, with spaces only where you put them.
- **Max length:** the most characters the line may have (blank: no limit), to match what your
  watchface's slot shows. Longer text is cut, ending in nothing, `…` or `...` as you choose; the
  preview shows what's cut off, struck through, and counts the characters.
- **Capitals:** as they come, ALL CAPITALS, all lower case or Title Case.
- **Copy** makes a copy of the line just below it, to change from there.
- If your lines read more than 8 sources between them, the settings page says which lines have
  parts that update only every 15–30 minutes (the Pebble app keeps only 8 up to date).

And for every line:

- **Times** are shown in the clock style chosen on the settings page (24-hour or 12-hour, AM/PM,
  leading zero), since a plugin can't see the watch's own setting. A time more than a day away is
  shown as a date, e.g. `15 DEC`.
- **Language:** Combinator's own words (months in dates, `3h ago`, ON/OFF, the day letter) in English,
  Spanish, French, German, Italian, Portuguese, Swedish, Danish, Norwegian, Finnish or Dutch, or
  automatically the watch's (else the phone's). Other plugins' readings come in their own words.
- A reading that can't be read at the moment shows as `--`.
- **Emoji** are taken out, as typed and from other plugins' readings: watch fonts can't draw them.

## Showing a line on a watch

In the Pebble app, open Plugins › Complications, pick a slot and choose the source
"Combinator: line", your line under "Which" (they're listed in the settings page's order, by name),
and the reading "Text". Then choose that slot in your watchface. Moving or removing a line changes
its place in the list, so check your slots afterwards, or choose "Always this one" under "Which",
which follows the line by its id.

A watchface that lets you pick plugin readings itself can show a line directly: choose
"Combinator", "Line", then the line.

## The watchapp

Combinator's watchapp shows every line: its name, dimmer, then its text, in the watch's own system
fonts. Its look is chosen on the settings page: green on black (white on black-and-white watches),
black on white, or white on black. Its heading is "> COMBINATOR", or a live clock: the time, or the
time and date, kept up to the minute by the watch itself, in its own 12/24-hour style and language.
Next to each line's name it can show how long since that line last changed (`5m`, `3h`, `2d`).
Up and down scroll; select asks the phone for the lines again.
The cursor blinks for a few seconds after the app opens, a button is pressed or new lines arrive,
then stays still, so leaving the app open costs little battery.

Opening the watchapp also lets Combinator see every installed plugin (see below).

## How it works

- `src/plugin/index.js` answers requests for the lines. For each line it reads the sources its
  readings come from with `Pebble.readSource`, reading each source once, and subscribes to them with
  `Pebble.subscribeSource`, so a line is worked out again whenever one of them changes. It
  subscribes to the first 8 sources (the Pebble app's limit); any others are read again on each
  refresh (every 15 to 30 minutes).
- The settings are kept in `localStorage`, as a plugin starts fresh for every request.
- `src/config.html` is the settings page. It talks to the plugin with `Pebble.sendMessage('plugin', …)`.
- A plugin can't list the installed plugins: the Pebble app gives that only to a watchapp's
  PebbleKit JS. So the watchapp's phone side (`src/pkjs/index.js`) lists them each time it's
  opened and keeps the list in `localStorage`, which the plugin shares. Until then, the settings page
  offers the sources Combinator finds by asking: the common ones (the Pebble app's own phone,
  calendar, music and watch sources, and the usual weather, stocks, reminders and home categories),
  the ones on the Pebble app's Complications tab, and any already in a line. (The Pebble app's music
  source is Android only: on an iPhone the settings page lists it as such.) Any other can be typed
  in the Source box: just the first word works for most (`muninn`), or as the Pebble app shows it
  (`Muninn: stats`).
- The watchapp's phone side subscribes to `combinator/line` and sends the lines to the watch
  whenever they change (`src/c/main.c` shows them); the watch keeps the last ones, so they show
  straight away next time.

## Permissions

A plugin reads other plugins with its own permissions, and has to require at least the same of
anything that reads it. So Combinator asks for **Location** (weather plugins need it), **Calendar**,
**ReadMusic**, **ReadWatchSettings** and **ReadApps** (the Pebble app's own watch sources), all
optional, and asks the same of watchfaces showing its lines (the Pebble app asks you to allow them).

Not **FindMyPhone**: just reading the Find My Phone source makes the phone ring, so Combinator never
reads it. A plugin's own permissions (like Shapeshifter's "Automations") can't be passed on: the
Pebble app won't load a plugin that asks its readers for another plugin's permission.

Limits from the Pebble app: a plugin can subscribe to at most 8 sources at once (changes are
debounced by a second), and it can't read itself or a plugin that reads it.

## Building

Build with SDK 4.44 or later:

```sh
pebble build      # writes build/<folder name>.pbw
```

The pbw holds the watchapp (all seven platforms), its PebbleKit JS, and the plugin's script and
settings page. Change `version` in `package.json` for every build you install: the Pebble app keeps
the old plugin otherwise.
