// Combinator's watchapp: shows Combinator's lines as text in the watch's own system fonts, in the
// style chosen on the settings page: green on black (white on black-and-white watches), black on
// white, or white on black. Each line's name, dim, then its text, bright. Up and
// down scroll; select asks the phone for the lines again.
//
// The phone (src/pkjs) sends all the lines in one string: "name\x1ftext" for each, "\x1e" between
// them. The last lines received are kept, so they show straight away next time.

#include <pebble.h>

#define MAX_LINES 20
#define LINES_BUF 1700
#define PERSIST_CHUNK 250
#define PERSIST_FIRST_KEY 1   // keys 1-7: the lines, in chunks (a key holds at most 256 bytes)
#define PERSIST_CHUNKS ((LINES_BUF + PERSIST_CHUNK - 1) / PERSIST_CHUNK)
#define BLINK_MS 600

#define PERSIST_STYLE_KEY 20
#define PERSIST_CLOCK_KEY 21

// The heading (ClockHead message): 0 "> COMBINATOR", 1 the time, 2 the time and date, kept up to
// date by the watch itself (in its own 12/24-hour style and language)
#define HEAD_NAME 0
#define HEAD_TIME 1
#define HEAD_TIME_DATE 2
static int s_clock_head = HEAD_NAME;
static char s_head[40] = "> COMBINATOR";
static int s_head_h;

// The style (Style message): 0 green on black, 1 black on white, 2 white on black
#define STYLE_GREEN 0
#define STYLE_LIGHT 1
#define STYLE_DARK 2
static int s_style = STYLE_GREEN;
static GColor s_text_color, s_dim_color, s_back_color;
#define TEXT_COLOR s_text_color
#define DIM_COLOR s_dim_color

static void prv_apply_style(int style) {
  s_style = (style >= STYLE_GREEN && style <= STYLE_DARK) ? style : STYLE_GREEN;
  switch (s_style) {
    case STYLE_LIGHT:
      s_back_color = GColorWhite;
      s_text_color = GColorBlack;
      s_dim_color = PBL_IF_COLOR_ELSE(GColorDarkGray, GColorBlack);
      break;
    case STYLE_DARK:
      s_back_color = GColorBlack;
      s_text_color = GColorWhite;
      s_dim_color = PBL_IF_COLOR_ELSE(GColorLightGray, GColorWhite);
      break;
    default:
      s_back_color = GColorBlack;
      s_text_color = PBL_IF_COLOR_ELSE(GColorGreen, GColorWhite);
      s_dim_color = PBL_IF_COLOR_ELSE(GColorIslamicGreen, GColorWhite);
  }
}

static Window *s_window;
static ScrollLayer *s_scroll;
static Layer *s_content;
static GFont s_name_font;
static GFont s_text_font;

static char s_raw[LINES_BUF];        // as received
static char s_buf[LINES_BUF];        // split up in place: the pointers below point into it
static char *s_names[MAX_LINES];
static char *s_texts[MAX_LINES];
static time_t s_updated[MAX_LINES];  // when each line last changed (0: not sent): shown as "5m" and so on
static int s_count;
static char s_status[32];
static bool s_received;              // lines have arrived since the app opened
static bool s_cursor_on = true;
static AppTimer *s_blink;

// Layout, in content coordinates
static int s_inset;
static int s_line_gap;
static int s_name_h;
static int s_text_h[MAX_LINES];
static int s_label_h[MAX_LINES];   // a long name wraps onto more than one row
static int s_cursor_y;

// ---------------------------------------------------------------- the lines

static void prv_parse(void) {
  strncpy(s_buf, s_raw, sizeof s_buf - 1);
  s_buf[sizeof s_buf - 1] = 0;
  s_count = 0;
  if (!s_buf[0]) return;
  char *p = s_buf;
  while (p && s_count < MAX_LINES) {
    char *next = strchr(p, '\x1e');
    if (next) *next++ = 0;
    char *text = strchr(p, '\x1f');
    if (text) *text++ = 0;
    char *when = text ? strchr(text, '\x1f') : NULL;
    if (when) *when++ = 0;
    s_names[s_count] = p;
    s_texts[s_count] = text ? text : "";
    s_updated[s_count] = when ? (time_t)atol(when) : 0;
    s_count++;
    p = next;
  }
}

static void prv_save(void) {
  for (int i = 0; i < PERSIST_CHUNKS; i++) {
    int at = i * PERSIST_CHUNK;
    int left = (int)strlen(s_raw) + 1 - at;
    if (left <= 0) { persist_delete(PERSIST_FIRST_KEY + i); continue; }
    persist_write_data(PERSIST_FIRST_KEY + i, s_raw + at, left < PERSIST_CHUNK ? left : PERSIST_CHUNK);
  }
}

static void prv_load(void) {
  memset(s_raw, 0, sizeof s_raw);
  for (int i = 0; i < PERSIST_CHUNKS; i++) {
    if (!persist_exists(PERSIST_FIRST_KEY + i)) break;
    persist_read_data(PERSIST_FIRST_KEY + i, s_raw + i * PERSIST_CHUNK, PERSIST_CHUNK);
  }
  s_raw[sizeof s_raw - 1] = 0;
  prv_parse();
}

// ---------------------------------------------------------------- the heading

static void prv_make_head(void) {
  if (s_clock_head == HEAD_NAME) {
    snprintf(s_head, sizeof s_head, "%s", "> COMBINATOR");
    return;
  }
  time_t now = time(NULL);
  struct tm *t = localtime(&now);
  char clock[8], date[24] = "";
  strftime(clock, sizeof clock, clock_is_24h_style() ? "%H:%M" : "%I:%M", t);
  char *shown = (!clock_is_24h_style() && clock[0] == '0') ? clock + 1 : clock;
  if (s_clock_head == HEAD_TIME_DATE) {
    strftime(date, sizeof date, " %a %e %b", t);
    for (char *c = date; *c; c++) if (*c >= 'a' && *c <= 'z') *c -= 32;   // capitals, as the lines' dates
    // (one space for strftime's padded day: " WED  9 DEC" -> " WED 9 DEC")
    char *dbl = strstr(date, "  ");
    if (dbl) memmove(dbl, dbl + 1, strlen(dbl));
  }
  snprintf(s_head, sizeof s_head, "> %s%s", shown, date);
}

static void prv_layout(void);
static void prv_tick(struct tm *tick_time, TimeUnits changed) {
  prv_make_head();
  prv_layout();
  layer_mark_dirty(s_content);
}

// Each minute while there's a clock heading or a line's "5m" to keep up to date
static void prv_update_ticks(void) {
  bool ages = false;
  for (int i = 0; i < s_count; i++) if (s_updated[i]) ages = true;
  tick_timer_service_unsubscribe();
  if (s_clock_head != HEAD_NAME || ages) tick_timer_service_subscribe(MINUTE_UNIT, prv_tick);
}

static void prv_apply_clock_head(int head) {
  s_clock_head = (head >= HEAD_NAME && head <= HEAD_TIME_DATE) ? head : HEAD_NAME;
  prv_update_ticks();
  prv_make_head();
}

// A line's name, with how long since it changed: "Aurora  5m"
static char s_label[MAX_LINES][48];
static void prv_make_labels(void) {
  time_t now = time(NULL);
  for (int i = 0; i < s_count; i++) {
    if (!s_updated[i]) { snprintf(s_label[i], sizeof s_label[i], "%s", s_names[i]); continue; }
    long ago = (long)(now - s_updated[i]);
    if (ago < 0) ago = 0;
    char age[8];
    if (ago < 60) snprintf(age, sizeof age, "%s", "now");
    else if (ago < 3600) snprintf(age, sizeof age, "%ldm", ago / 60);
    else if (ago < 86400) snprintf(age, sizeof age, "%ldh", ago / 3600);
    else snprintf(age, sizeof age, "%ldd", ago / 86400);
    snprintf(s_label[i], sizeof s_label[i], "%s  %s", s_names[i], age);
  }
}

// ---------------------------------------------------------------- drawing

static int prv_text_height(const char *text, GFont font, int width) {
  if (!text[0]) text = "--";
  return graphics_text_layout_get_content_size(text, font, GRect(0, 0, width, 2000),
                                               GTextOverflowModeWordWrap, GTextAlignmentLeft).h;
}

// Works out where everything goes, and sizes the scrolling content to fit
static void prv_layout(void) {
  GRect bounds = layer_get_bounds(window_get_root_layer(s_window));
  int width = bounds.size.w - 2 * s_inset;
  int y = PBL_IF_ROUND_ELSE(bounds.size.h / 8, 2);
  // the heading: "> COMBINATOR" (dim), or the time (bright, in the text font)
  prv_make_labels();
  s_head_h = s_clock_head == HEAD_NAME ? s_name_h : prv_text_height(s_head, s_text_font, width);
  y += s_head_h + s_line_gap;
  for (int i = 0; i < s_count; i++) {
    s_label_h[i] = prv_text_height(s_label[i], s_name_font, width);
    s_text_h[i] = prv_text_height(s_texts[i], s_text_font, width);
    y += s_label_h[i] + s_text_h[i] + s_line_gap;
  }
  s_cursor_y = y;
  y += s_name_h + PBL_IF_ROUND_ELSE(bounds.size.h / 4, 6);
  if (s_count == 0) y += 3 * s_name_h;
  layer_set_frame(s_content, GRect(0, 0, bounds.size.w, y));
  scroll_layer_set_content_size(s_scroll, GSize(bounds.size.w, y));
}

static void prv_draw_text(GContext *ctx, const char *text, GFont font, GColor color, GRect box) {
  graphics_context_set_text_color(ctx, color);
  graphics_draw_text(ctx, text, font, box, GTextOverflowModeWordWrap, GTextAlignmentLeft, NULL);
}

static void prv_content_update(Layer *layer, GContext *ctx) {
  GRect bounds = layer_get_bounds(window_get_root_layer(s_window));
  int width = bounds.size.w - 2 * s_inset;
  int x = s_inset;
  int y = PBL_IF_ROUND_ELSE(bounds.size.h / 8, 2);
  if (s_clock_head == HEAD_NAME) prv_draw_text(ctx, s_head, s_name_font, DIM_COLOR, GRect(x, y, width, s_name_h + 4));
  else prv_draw_text(ctx, s_head, s_text_font, TEXT_COLOR, GRect(x, y, width, s_head_h + 4));
  y += s_head_h + s_line_gap;
  for (int i = 0; i < s_count; i++) {
    prv_draw_text(ctx, s_label[i], s_name_font, DIM_COLOR, GRect(x, y, width, s_label_h[i] + 4));
    y += s_label_h[i];
    prv_draw_text(ctx, s_texts[i][0] ? s_texts[i] : "--", s_text_font, TEXT_COLOR, GRect(x, y, width, s_text_h[i] + 4));
    y += s_text_h[i] + s_line_gap;
  }
  if (s_count == 0) {
    prv_draw_text(ctx, s_received ? "NO LINES YET. SET THEM UP IN COMBINATOR'S SETTINGS IN THE PEBBLE APP."
                                  : "WAITING FOR THE PHONE...",
                  s_name_font, TEXT_COLOR, GRect(x, y, width, 4 * s_name_h));
    y += prv_text_height(s_received ? "NO LINES YET. SET THEM UP IN COMBINATOR'S SETTINGS IN THE PEBBLE APP."
                                    : "WAITING FOR THE PHONE...", s_name_font, width) + s_line_gap;
    s_cursor_y = y;
  }
  // the prompt, a status if there is one, and a blinking block cursor
  char prompt[40];
  snprintf(prompt, sizeof prompt, s_status[0] ? "> %s " : "> ", s_status);
  prv_draw_text(ctx, prompt, s_name_font, s_status[0] ? DIM_COLOR : TEXT_COLOR, GRect(x, s_cursor_y, width, s_name_h + 4));
  if (s_cursor_on) {
    GSize used = graphics_text_layout_get_content_size(prompt, s_name_font, GRect(0, 0, width, s_name_h + 4),
                                                       GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft);
    int cell = s_name_h * 4 / 10;   // a block about a character wide, the height of the capitals
    int cx = x + used.w + (s_status[0] ? 2 : cell / 2);
    if (cx + cell <= x + width) {
      graphics_context_set_fill_color(ctx, TEXT_COLOR);
      graphics_fill_rect(ctx, GRect(cx, s_cursor_y + s_name_h * 30 / 100, cell, s_name_h * 50 / 100), 0, GCornerNone);
    }
  }
}

// The cursor blinks for a while after the app opens, a button is pressed or new lines arrive, then
// stays on: each blink redraws the screen, which would cost battery with the app left open (as it
// is while you're in the settings page)
#define BLINKS_PER_WAKE 20   // 12 seconds
static int s_blinks_left = BLINKS_PER_WAKE;

static void prv_blink(void *data) {
  if (--s_blinks_left <= 0) {
    s_cursor_on = true;
    s_blink = NULL;
  } else {
    s_cursor_on = !s_cursor_on;
    s_blink = app_timer_register(BLINK_MS, prv_blink, NULL);
  }
  layer_mark_dirty(s_content);
}

static void prv_wake_cursor(void) {
  s_blinks_left = BLINKS_PER_WAKE;
  if (!s_blink) s_blink = app_timer_register(BLINK_MS, prv_blink, NULL);
}

static void prv_scrolled(ScrollLayer *scroll_layer, void *context) { prv_wake_cursor(); }

// ---------------------------------------------------------------- the phone

// If text was cut short in the middle of a character (UTF-8: 2-4 bytes), drop the part left over
static void prv_utf8_tidy(char *s) {
  size_t n = strlen(s);
  size_t start = n;
  size_t floor = n < 4 ? 0 : n - 4;
  while (start > floor && ((uint8_t)s[start - 1] & 0xC0) == 0x80) start--;   // continuation bytes
  if (start == 0) return;
  uint8_t lead = (uint8_t)s[start - 1];
  size_t need = lead >= 0xF0 ? 4 : lead >= 0xE0 ? 3 : lead >= 0xC0 ? 2 : 1;
  if (need > 1 && (n - (start - 1)) < need) s[start - 1] = '\0';
}

static void prv_inbox(DictionaryIterator *iter, void *context) {
  Tuple *lines = dict_find(iter, MESSAGE_KEY_Lines);
  Tuple *status = dict_find(iter, MESSAGE_KEY_Status);
  Tuple *style = dict_find(iter, MESSAGE_KEY_Style);
  Tuple *head = dict_find(iter, MESSAGE_KEY_ClockHead);
  if (head && (int)head->value->int32 != s_clock_head) {
    prv_apply_clock_head((int)head->value->int32);
    persist_write_int(PERSIST_CLOCK_KEY, s_clock_head);
  }
  if (style && (int)style->value->int32 != s_style) {
    prv_apply_style((int)style->value->int32);
    persist_write_int(PERSIST_STYLE_KEY, s_style);
    window_set_background_color(s_window, s_back_color);
  }
  if (status && status->type == TUPLE_CSTRING) {
    snprintf(s_status, sizeof s_status, "%s", status->value->cstring);
  }
  if (lines && lines->type == TUPLE_CSTRING) {
    s_received = true;
    if (strcmp(s_raw, lines->value->cstring) != 0) {
      snprintf(s_raw, sizeof s_raw, "%s", lines->value->cstring);
      prv_utf8_tidy(s_raw);
      prv_save();
    }
    prv_parse();
    prv_update_ticks();
  }
  prv_layout();
  layer_mark_dirty(s_content);
  prv_wake_cursor();
}

static void prv_select(ClickRecognizerRef recognizer, void *context) {
  DictionaryIterator *out;
  if (app_message_outbox_begin(&out) == APP_MSG_OK) {
    dict_write_uint8(out, MESSAGE_KEY_Refresh, 1);
    app_message_outbox_send();
    snprintf(s_status, sizeof s_status, "%s", "REFRESHING");
    layer_mark_dirty(s_content);
    prv_wake_cursor();
  }
}

static void prv_click_config(void *context) {
  window_single_click_subscribe(BUTTON_ID_SELECT, prv_select);
}

// ---------------------------------------------------------------- the window

static void prv_window_load(Window *window) {
  Layer *root = window_get_root_layer(window);
  GRect bounds = layer_get_bounds(root);
  prv_apply_style(persist_exists(PERSIST_STYLE_KEY) ? persist_read_int(PERSIST_STYLE_KEY) : STYLE_GREEN);
  window_set_background_color(window, s_back_color);
  bool big = bounds.size.w >= 200;
  // the biggest system fonts that suit: names a size up from before, the readings bigger still
  s_name_font = fonts_get_system_font(big ? FONT_KEY_GOTHIC_28 : FONT_KEY_GOTHIC_24);
  s_text_font = fonts_get_system_font(big ? FONT_KEY_BITHAM_30_BLACK : FONT_KEY_GOTHIC_28_BOLD);
  s_name_h = big ? 32 : 28;   // a row of the name font
  s_line_gap = big ? 8 : 6;
  s_inset = PBL_IF_ROUND_ELSE(bounds.size.w / 8, 6);

  s_scroll = scroll_layer_create(bounds);
  scroll_layer_set_shadow_hidden(s_scroll, true);
  scroll_layer_set_callbacks(s_scroll, (ScrollLayerCallbacks) { .click_config_provider = prv_click_config,
                                                                 .content_offset_changed_handler = prv_scrolled });
  scroll_layer_set_click_config_onto_window(s_scroll, window);
  s_content = layer_create(bounds);
  layer_set_update_proc(s_content, prv_content_update);
  scroll_layer_add_child(s_scroll, s_content);
  layer_add_child(root, scroll_layer_get_layer(s_scroll));
  prv_layout();
  s_blink = app_timer_register(BLINK_MS, prv_blink, NULL);
}

static void prv_window_unload(Window *window) {
  if (s_blink) app_timer_cancel(s_blink);
  layer_destroy(s_content);
  scroll_layer_destroy(s_scroll);
}

static void prv_init(void) {
  setlocale(LC_ALL, "");   // the date in the heading in the watch's language
  prv_load();
  prv_apply_clock_head(persist_exists(PERSIST_CLOCK_KEY) ? persist_read_int(PERSIST_CLOCK_KEY) : HEAD_NAME);
  s_window = window_create();
  window_set_window_handlers(s_window, (WindowHandlers) { .load = prv_window_load, .unload = prv_window_unload });
  app_message_register_inbox_received(prv_inbox);
  app_message_open(LINES_BUF + 64, 64);
  window_stack_push(s_window, true);
}

static void prv_deinit(void) {
  tick_timer_service_unsubscribe();
  window_destroy(s_window);
}

int main(void) {
  prv_init();
  app_event_loop();
  prv_deinit();
}
