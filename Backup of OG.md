// ────────────────────────────────────────────────
// Bucksbell V2 — licensed copy
// Licensed to: nagaraj1795@gmail.com
// Licence ID: 128fe6f1-3c5a-4e9e-8d31-8872db751274
// Personal use only. Redistribution is prohibited and
// traceable to this licence.
// ────────────────────────────────────────────────
// © Bucksbell V2
//@version=6
//
//  BUCKSBELL V2
//
//  A signal posts a limit entry and waits for price to come back to it.
//  On fill, a stop and four targets are drawn and the trade is tracked as a
//  bordered block. Where the block ends, the signal has ended.
//
//  Presets for 1H and 5M. Alerts cover the full lifecycle:
//  armed, filled, cancelled, closed.
//
//  Not financial advice. Trading carries risk of loss.
//
indicator("Bucksbell V2", overlay=true, max_labels_count=500, max_lines_count=500, max_boxes_count=500)

// ── Preset ──────────────────────────────────────────────────────────────────
grp_pre = "① Preset"
preset  = input.string("Auto (match timeframe)", "Trading preset",
     options=["Auto (match timeframe)", "1H — swing", "5M — scalp", "Custom"],
     group=grp_pre,
     tooltip="Auto reads your chart and applies the swing settings at 30 minutes and above, the scalp settings below that. Choose Custom to set the entry depth and final target yourself.")

tf_min  = timeframe.in_seconds() / 60.0
is_fast = preset == "5M — scalp" or (preset == "Auto (match timeframe)" and tf_min < 30)
is_cust = preset == "Custom"

// ── Engine ──────────────────────────────────────────────────────────────────
grp_core = "② Engine"
src       = input.source(close, "Price source",     group=grp_core)
ema_start = input.int(20, "Ribbon start length",    minval=1, group=grp_core)
ema_step  = input.int(4,  "Ribbon step",            minval=1, group=grp_core)
atr_len   = input.int(14, "ATR length",             group=grp_core)
macd_fast = input.int(12, "MACD fast",              group=grp_core)
macd_slow = input.int(26, "MACD slow",              group=grp_core)
macd_sig  = input.int(9,  "MACD signal",            group=grp_core)
stoch_len = input.int(14, "Stoch RSI length",       group=grp_core)
stoch_k   = input.int(3,  "Stoch %K",               group=grp_core)
bb_len    = input.int(20, "Bollinger length",       group=grp_core)
bb_mult   = input.float(2.0, "Bollinger deviation", group=grp_core)

grp_setup = "③ Setups"
en_A = input.bool(true, "A · TREND — ribbon reclaim",  group=grp_setup)
en_B = input.bool(true, "B · PULLBACK — dip in trend", group=grp_setup)
en_C = input.bool(true, "C · SQUEEZE — band break",    group=grp_setup)

// ── Risk & targets ──────────────────────────────────────────────────────────
grp_risk   = "④ Risk & targets"
atr_mult   = input.float(2.0, "Stop distance (× ATR)", step=0.1, group=grp_risk,
     tooltip="How far the stop sits from your entry, measured in ATR. A wider stop keeps you in longer and risks more per trade.")
c_pull     = input.float(0.7, "Custom entry depth (× ATR)", step=0.05, minval=0.0, group=grp_risk,
     tooltip="Only used when Preset = Custom. How far back from the signal bar the limit order is posted. The swing preset uses 0.7, the scalp preset uses 0.4.")
pull_expiry= input.int(6, "Cancel unfilled entry after N bars", minval=1, group=grp_risk,
     tooltip="How long the limit order stays live. If price has not reached it within this many bars, the order is cancelled.")
entry_mode = input.string("Pullback limit", "Entry style", options=["Pullback limit", "Market (close)"], group=grp_risk,
     tooltip="Pullback posts a limit back from the signal bar and waits for price to come to you. Market enters at the close of the signal bar instead.")
c_runner   = input.string("TP4", "Custom final target", options=["TP2", "TP3", "TP4"], group=grp_risk,
     tooltip="Only used when Preset = Custom. The target at which the trade is treated as finished. Both presets run to TP4.")
close_flip = input.bool(true, "Close when an opposite signal appears", group=grp_risk,
     tooltip="On by default. A trade is closed as soon as a signal in the other direction fires, even if it was moving toward a target. Turn this off to let every trade run to its stop or its final target instead — new signals are then ignored until the current one is finished.")

pull_atr   = is_cust ? c_pull   : (is_fast ? 0.4   : 0.7)
runner_tgt = is_cust ? c_runner : "TP4"
n_tgt      = runner_tgt == "TP2" ? 2 : runner_tgt == "TP3" ? 3 : 4

// ── Advanced filters ────────────────────────────────────────────────────────
grp_filt   = "⑤ Advanced filters"
use_vol    = input.bool(false, "ATR above its 50-bar average", group=grp_filt,
     tooltip="Only take signals once volatility has expanded past its recent average. Off by default.")
use_adx    = input.bool(false, "ADX above threshold", group=grp_filt,
     tooltip="Only take signals while ADX reads above the threshold below. Off by default.")
adx_min    = input.float(18, "     ADX threshold", step=1, group=grp_filt)
use_streng = input.bool(false, "Ribbon fanned out", group=grp_filt,
     tooltip="Only take signals while the moving averages are separated by at least the amount below. Off by default.")
streng_min = input.float(0.5, "     Minimum |fast−slow| ÷ ATR", step=0.1, group=grp_filt)
use_confirm= input.bool(false, "Require a confirmation candle", group=grp_filt,
     tooltip="Wait for a candle closing in the signal's direction before acting. This costs you a bar of entry price. Off by default.")
cool_bars  = input.int(0, "Cooldown bars after a signal", minval=0, group=grp_filt,
     tooltip="Block new signals for this many bars after one fires. Zero allows an immediate re-entry.")

// ── Chart markers ───────────────────────────────────────────────────────────
grp_mark    = "⑥ Chart markers"
marker_mode = input.string("Compact", "Entry tag", options=["Arrows only", "Compact", "Detailed"], group=grp_mark,
     tooltip="Arrows only draws the triangles and the signal blocks, with no text. Compact adds a short tag on a leader line. Detailed writes the setup name in full.")
marker_off  = input.float(1.1, "Entry tag distance (× ATR)", step=0.1, minval=0.2, group=grp_mark,
     tooltip="How far the entry tag sits outside the recent price range. Raise it if tags feel close to the candles on your chart.")
clear_bars  = input.int(5, "Keep clear of the last N bars", minval=1, maxval=60, group=grp_mark,
     tooltip="The tag is placed outside the high and low of this many recent bars, so it clears the neighbouring wicks as well as its own candle.")
stack_step  = input.float(0.7, "Stack spacing when tags collide (× ATR)", step=0.1, minval=0.0, group=grp_mark,
     tooltip="When two tags land close together in time, the second is pushed this much further out so they never overlap.")
show_leader = input.bool(true, "Draw a leader line from the entry tag to its candle", group=grp_mark)
show_levels = input.bool(true, "Draw entry / stop / target lines", group=grp_mark)
show_zones  = input.bool(true, "Draw the signal block", group=grp_mark,
     tooltip="Each signal is drawn as a bordered block running from the entry bar to the bar the trade ended on — reward above the entry, risk below it. Where the block ends, the signal has ended.")
block_edge  = input.int(22, "Block border strength", minval=0, maxval=90, group=grp_mark,
     tooltip="0 is a solid border, 90 is nearly invisible.")
block_fill  = input.int(100, "Block shading (100 = none)", minval=60, maxval=100, group=grp_mark,
     tooltip="100 leaves the block as a clean outline with no fill. Lower it for a faint tint inside.")

// ── Panels ──────────────────────────────────────────────────────────────────
grp_panel = "⑦ Panels"
show_ctx  = input.bool(true, "Multi-timeframe bias panel", group=grp_panel)
show_mon  = input.bool(true, "Trade monitor panel",        group=grp_panel)
ctx_pos   = input.string("Top Right", "Bias panel position", options=["Top Right","Top Left","Middle Right"], group=grp_panel)
mon_pos   = input.string("Bottom Right", "Monitor position", options=["Bottom Right","Bottom Left","Middle Left"], group=grp_panel)

// ── Theme ───────────────────────────────────────────────────────────────────
grp_theme = "⑧ Theme"
c_up   = input.color(#00d4b1, "Bullish",          group=grp_theme)
c_dn   = input.color(#ff4d6d, "Bearish",          group=grp_theme)
c_gold = input.color(#f0b90b, "Highlight",        group=grp_theme)
c_bg   = input.color(#0b0e14, "Panel background", group=grp_theme)
c_line = input.color(#2a3140, "Panel border",     group=grp_theme)
c_txt  = color.new(#e8edf5, 0)
c_dim  = color.new(#8b95a8, 0)

// ────────────────────────────────────────────────────────────────────────────
e1  = ta.ema(src, ema_start)
e2  = ta.ema(src, ema_start + ema_step)
e3  = ta.ema(src, ema_start + ema_step*2)
e4  = ta.ema(src, ema_start + ema_step*3)
e5  = ta.ema(src, ema_start + ema_step*4)
e6  = ta.ema(src, ema_start + ema_step*5)
e7  = ta.ema(src, ema_start + ema_step*6)
e8  = ta.ema(src, ema_start + ema_step*7)
e9  = ta.ema(src, ema_start + ema_step*8)
e10 = ta.ema(src, ema_start + ema_step*9)

ribbon_bull = e1>e2 and e2>e3 and e3>e4 and e4>e5 and e5>e10
ribbon_bear = e1<e2 and e2<e3 and e3<e4 and e4<e5 and e5<e10

[macdLine, signalLine, histLine] = ta.macd(src, macd_fast, macd_slow, macd_sig)
macd_bull = histLine > 0
macd_bear = histLine < 0

rsi_val     = ta.rsi(src, stoch_len)
lowest_rsi  = ta.lowest(rsi_val, stoch_len)
highest_rsi = ta.highest(rsi_val, stoch_len)
stoch_rsi   = 100 * (rsi_val - lowest_rsi) / math.max(highest_rsi - lowest_rsi, 1)
stoch_k_val = ta.sma(stoch_rsi, stoch_k)
stoch_smooth= ta.sma(stoch_k_val, 3)
stoch_bull_cross = ta.crossover(stoch_k_val, stoch_smooth)
stoch_bear_cross = ta.crossunder(stoch_k_val, stoch_smooth)

bb_basis = ta.sma(src, bb_len)
bb_dev   = bb_mult * ta.stdev(src, bb_len)
bb_break_bull = ta.crossover(src, bb_basis + bb_dev)
bb_break_bear = ta.crossunder(src, bb_basis - bb_dev)

ribbon_cross_up   = ta.crossover(src, e1)
ribbon_cross_down = ta.crossunder(src, e1)

atr          = ta.atr(atr_len)
ema_strength = math.abs(e1 - e10) / atr
atr_avg      = ta.sma(atr, 50)

zone_hi = ta.highest(high, clear_bars)
zone_lo = ta.lowest(low,  clear_bars)

adx_len  = 14
upMove   = high - high[1]
downMove = low[1] - low
plusDM   = (upMove > downMove and upMove > 0)   ? upMove   : 0.0
minusDM  = (downMove > upMove and downMove > 0) ? downMove : 0.0
trur     = ta.rma(ta.tr, adx_len)
plusDI   = 100 * ta.rma(plusDM,  adx_len) / trur
minusDI  = 100 * ta.rma(minusDM, adx_len) / trur
dx       = 100 * math.abs(plusDI - minusDI) / math.max(plusDI + minusDI, 1)
adx_val  = ta.rma(dx, adx_len)

trend_ok = not use_streng  or (ema_strength > streng_min)
vol_ok   = not use_vol     or (atr > atr_avg)
adx_ok   = not use_adx     or (adx_val > adx_min)
confirm_bull = not use_confirm or (close > open and close > close[1])
confirm_bear = not use_confirm or (close < open and close < close[1])

var int last_trade_bar = na
cooldown_ok = cool_bars <= 0 or na(last_trade_bar) or (bar_index - last_trade_bar > cool_bars)

setupA_buy  = en_A and ribbon_bull and macd_bull and ribbon_cross_up
setupA_sell = en_A and ribbon_bear and macd_bear and ribbon_cross_down
setupB_buy  = en_B and ribbon_bull and low <= e5  and close > e3 and stoch_bull_cross and stoch_k_val < 40
setupB_sell = en_B and ribbon_bear and high >= e5 and close < e3 and stoch_bear_cross and stoch_k_val > 60
setupC_buy  = en_C and bb_break_bull and close > e1 and macd_bull
setupC_sell = en_C and bb_break_bear and close < e1 and macd_bear

raw_buy  = setupA_buy  or setupB_buy  or setupC_buy
raw_sell = setupA_sell or setupB_sell or setupC_sell

buy_signal  = raw_buy  and trend_ok and vol_ok and adx_ok and confirm_bull and cooldown_ok
sell_signal = raw_sell and trend_ok and vol_ok and adx_ok and confirm_bear and cooldown_ok

rib_col = ribbon_bull ? color.new(c_up, 70) : ribbon_bear ? color.new(c_dn, 70) : color.new(#5a6478, 80)
plot(e1,  color=rib_col, linewidth=1, title="Ribbon 1")
plot(e2,  color=rib_col, linewidth=1, title="Ribbon 2")
plot(e3,  color=rib_col, linewidth=1, title="Ribbon 3")
plot(e4,  color=rib_col, linewidth=1, title="Ribbon 4")
plot(e5,  color=rib_col, linewidth=1, title="Ribbon 5")
plot(e6,  color=rib_col, linewidth=1, title="Ribbon 6")
plot(e7,  color=rib_col, linewidth=1, title="Ribbon 7")
plot(e8,  color=rib_col, linewidth=1, title="Ribbon 8")
plot(e9,  color=rib_col, linewidth=1, title="Ribbon 9")
plot(e10, color=rib_col, linewidth=2, title="Ribbon 10")

// ────────────────────────────────────────────────────────────────────────────
var float  entry_p    = na
var float  sl_p       = na
var float  tp1_p      = na
var float  tp2_p      = na
var float  tp3_p      = na
var float  tp4_p      = na
var float  risk_d     = na
var int    entry_idx  = na
var string active_dir = "None"
var string exec_eng   = "None"
var bool   tp1_hit = false
var bool   tp2_hit = false
var bool   tp3_hit = false
var bool   tp4_hit = false
var float  best_r  = 0.0

var string pend_dir = "None"
var float  pend_px  = na
var float  pend_atr = na
var int    pend_bar = na
var string pend_eng = "None"

var line l_entry = na
var line l_sl    = na
var line l_tp1   = na
var line l_tp2   = na
var line l_tp3   = na
var line l_tp4   = na
var box  z_win   = na
var box  z_loss  = na
var line pend_line = na
var label lb_entry = na
var label lb_sl    = na
var label lb_tp1   = na
var label lb_tp2   = na
var label lb_tp3   = na
var label lb_tp4   = na

var int   lbl_bar_dn = -9999
var float lbl_y_dn   = na
var int   lbl_bar_up = -9999
var float lbl_y_up   = na

var int    n_total  = 0
var string last_res = "—"
var float  last_r   = 0.0

// ── Exit ────────────────────────────────────────────────────────────────────
run_p = runner_tgt == "TP2" ? tp2_p : runner_tgt == "TP3" ? tp3_p : tp4_p

string exit_why = ""
float  exit_px  = na

if active_dir == "Long"
    if high >= tp1_p
        tp1_hit := true
    if high >= tp2_p
        tp2_hit := true
    if high >= tp3_p
        tp3_hit := true
    if high >= tp4_p
        tp4_hit := true
    r_live = risk_d > 0 ? (high - entry_p) / risk_d : 0.0
    best_r := math.max(best_r, r_live)
    if low <= sl_p
        exit_why := "STOP"
        exit_px  := math.min(sl_p, open)
    else if high >= run_p
        exit_why := runner_tgt
        exit_px  := math.max(run_p, open)
    else if sell_signal and close_flip
        exit_why := "FLIP"
        exit_px  := close
else if active_dir == "Short"
    if low <= tp1_p
        tp1_hit := true
    if low <= tp2_p
        tp2_hit := true
    if low <= tp3_p
        tp3_hit := true
    if low <= tp4_p
        tp4_hit := true
    r_live = risk_d > 0 ? (entry_p - low) / risk_d : 0.0
    best_r := math.max(best_r, r_live)
    if high >= sl_p
        exit_why := "STOP"
        exit_px  := math.max(sl_p, open)
    else if low <= run_p
        exit_why := runner_tgt
        exit_px  := math.min(run_p, open)
    else if buy_signal and close_flip
        exit_why := "FLIP"
        exit_px  := close

if exit_why != ""
    was_long = active_dir == "Long"
    r_done   = risk_d > 0 ? (was_long ? (exit_px - entry_p) : (entry_p - exit_px)) / risk_d : 0.0

    n_total  := n_total + 1
    last_r   := r_done
    last_res := exit_why

    alert("⏹ CLOSED " + syminfo.ticker + " (" + timeframe.period + ")" +
         "\nReason: " + (exit_why == "FLIP" ? "opposite signal — exit now" : exit_why == "STOP" ? "stop loss" : "target " + exit_why) +
         "\nResult: " + str.tostring(r_done, "0.00") + "R at " + str.tostring(exit_px, format.mintick) +
         "\nBest reached: " + str.tostring(best_r, "0.00") + "R",
         alert.freq_once_per_bar_close)

    if show_levels and not na(l_entry)
        line.set_x2(l_entry, bar_index)
        line.set_x2(l_sl,    bar_index)
        line.set_x2(l_tp1,   bar_index)
        line.set_x2(l_tp2,   bar_index)
        if not na(l_tp3)
            line.set_x2(l_tp3, bar_index)
        if not na(l_tp4)
            line.set_x2(l_tp4, bar_index)
    if show_zones and not na(z_win)
        box.set_right(z_win,  bar_index)
        box.set_right(z_loss, bar_index)
    label.delete(lb_entry)
    label.delete(lb_sl)
    label.delete(lb_tp1)
    label.delete(lb_tp2)
    label.delete(lb_tp3)
    label.delete(lb_tp4)
    l_entry := na
    l_sl    := na
    l_tp1   := na
    l_tp2   := na
    l_tp3   := na
    l_tp4   := na
    z_win   := na
    z_loss  := na
    active_dir := "None"
    best_r     := 0.0

// ── Entry ───────────────────────────────────────────────────────────────────
eng_buy  = setupB_buy  ? "PULLBACK" : setupC_buy  ? "SQUEEZE" : "TREND"
eng_sell = setupB_sell ? "PULLBACK" : setupC_sell ? "SQUEEZE" : "TREND"

int    open_dir = 0
float  open_px  = na
float  open_atr = na
string open_eng = "None"

if pend_dir != "None"
    kill = (pend_dir == "Long" and sell_signal) or (pend_dir == "Short" and buy_signal)
    fill = bar_index > pend_bar and not kill and ((pend_dir == "Long" and low <= pend_px) or (pend_dir == "Short" and high >= pend_px))
    if fill
        open_dir := pend_dir == "Long" ? 1 : -1
        open_px  := pend_px
        open_atr := pend_atr
        open_eng := pend_eng
    if fill or kill or (bar_index - pend_bar >= pull_expiry)
        if not na(pend_line)
            line.set_x2(pend_line, bar_index)
            pend_line := na
        if kill or (not fill and bar_index - pend_bar >= pull_expiry)
            alert("⊘ CANCELLED " + syminfo.ticker + " (" + timeframe.period + ")" +
                 "\n" + (kill ? "Opposite signal appeared" : "Price never came back — order expired"),
                 alert.freq_once_per_bar_close)
        pend_dir := "None"

if buy_signal and active_dir == "None" and pend_dir == "None" and open_dir == 0
    if entry_mode == "Market (close)"
        open_dir := 1
        open_px  := close
        open_atr := atr
        open_eng := eng_buy
    else
        pend_dir := "Long"
        pend_px  := close - pull_atr*atr
        pend_atr := atr
        pend_bar := bar_index
        pend_eng := eng_buy
        last_trade_bar := bar_index
        pend_line := line.new(bar_index, pend_px, bar_index + pull_expiry, pend_px, color=color.new(c_up, 35), style=line.style_dashed, width=1)
        alert("◷ BUY LIMIT ARMED " + syminfo.ticker + " (" + timeframe.period + ") · " + eng_buy +
             "\nLimit: " + str.tostring(pend_px, format.mintick) +
             "\nValid " + str.tostring(pull_expiry) + " bars. Stop and targets follow on fill.",
             alert.freq_once_per_bar_close)

if sell_signal and active_dir == "None" and pend_dir == "None" and open_dir == 0
    if entry_mode == "Market (close)"
        open_dir := -1
        open_px  := close
        open_atr := atr
        open_eng := eng_sell
    else
        pend_dir := "Short"
        pend_px  := close + pull_atr*atr
        pend_atr := atr
        pend_bar := bar_index
        pend_eng := eng_sell
        last_trade_bar := bar_index
        pend_line := line.new(bar_index, pend_px, bar_index + pull_expiry, pend_px, color=color.new(c_dn, 35), style=line.style_dashed, width=1)
        alert("◷ SELL LIMIT ARMED " + syminfo.ticker + " (" + timeframe.period + ") · " + eng_sell +
             "\nLimit: " + str.tostring(pend_px, format.mintick) +
             "\nValid " + str.tostring(pull_expiry) + " bars. Stop and targets follow on fill.",
             alert.freq_once_per_bar_close)

if open_dir != 0
    entry_p := open_px
    risk_d  := open_atr * atr_mult
    sl_p    := open_dir > 0 ? open_px - risk_d : open_px + risk_d
    tp1_p   := open_dir > 0 ? open_px + open_atr : open_px - open_atr
    tp2_p   := open_dir > 0 ? open_px + open_atr*2 : open_px - open_atr*2
    tp3_p   := open_dir > 0 ? open_px + open_atr*3 : open_px - open_atr*3
    tp4_p   := open_dir > 0 ? open_px + open_atr*4 : open_px - open_atr*4
    entry_idx  := bar_index
    active_dir := open_dir > 0 ? "Long" : "Short"
    exec_eng   := open_eng
    tp1_hit := false
    tp2_hit := false
    tp3_hit := false
    tp4_hit := false
    best_r  := 0.0
    last_trade_bar := bar_index

    if marker_mode != "Arrows only"
        txt = marker_mode == "Detailed" ? (open_dir > 0 ? "BUY · " : "SELL · ") + open_eng : (open_dir > 0 ? "▲ " : "▼ ") + str.substring(open_eng, 0, 2)

        float y_e = na
        if open_dir > 0
            y_e := zone_lo - open_atr*marker_off
            if bar_index - lbl_bar_dn < clear_bars and not na(lbl_y_dn)
                y_e := math.min(y_e, lbl_y_dn - open_atr*stack_step)
            lbl_bar_dn := bar_index
            lbl_y_dn   := y_e
        else
            y_e := zone_hi + open_atr*marker_off
            if bar_index - lbl_bar_up < clear_bars and not na(lbl_y_up)
                y_e := math.max(y_e, lbl_y_up + open_atr*stack_step)
            lbl_bar_up := bar_index
            lbl_y_up   := y_e

        if show_leader
            line.new(bar_index, open_dir > 0 ? low : high, bar_index, y_e, color = color.new(open_dir > 0 ? c_up : c_dn, 60), width=1, style=line.style_dotted)

        label.new(x = bar_index, y = y_e,
             text  = txt,
             color = open_dir > 0 ? color.new(c_up, 10) : color.new(c_dn, 10),
             textcolor = color.white,
             style = open_dir > 0 ? label.style_label_up : label.style_label_down,
             size  = size.small)

    run_px = n_tgt == 2 ? tp2_p : n_tgt == 3 ? tp3_p : tp4_p

    if show_levels
        l_entry := line.new(bar_index, entry_p, bar_index, entry_p, color=color.new(c_gold, 0), width=2)
        l_sl    := line.new(bar_index, sl_p,    bar_index, sl_p,    color=color.new(c_dn, 20), width=1, style=line.style_dashed)
        l_tp1   := line.new(bar_index, tp1_p,   bar_index, tp1_p,   color=color.new(c_up, 45), width=1)
        l_tp2   := line.new(bar_index, tp2_p,   bar_index, tp2_p,   color=color.new(c_up, 55), width=1)
        if n_tgt >= 3
            l_tp3 := line.new(bar_index, tp3_p, bar_index, tp3_p,   color=color.new(c_up, 65), width=1)
        if n_tgt >= 4
            l_tp4 := line.new(bar_index, tp4_p, bar_index, tp4_p,   color=color.new(c_up, 75), width=1)
    if show_zones
        z_win  := box.new(left=bar_index, top = open_dir > 0 ? run_px : entry_p, right=bar_index, bottom = open_dir > 0 ? entry_p : run_px, bgcolor=color.new(c_up, block_fill), border_color=color.new(c_up, block_edge), border_width=1)
        z_loss := box.new(left=bar_index, top = open_dir > 0 ? entry_p : sl_p,  right=bar_index, bottom = open_dir > 0 ? sl_p : entry_p,  bgcolor=color.new(c_dn, block_fill), border_color=color.new(c_dn, block_edge), border_width=1)

    alert((open_dir > 0 ? "▲ BUY " : "▼ SELL ") + syminfo.ticker + " (" + timeframe.period + ") · " + open_eng +
         "\nEntry " + str.tostring(entry_p, format.mintick) +
         "\nStop  " + str.tostring(sl_p, format.mintick) + "   (risk " + str.tostring(risk_d, "#.##") + ")" +
         "\nTP1 " + str.tostring(tp1_p, format.mintick) + "   TP2 " + str.tostring(tp2_p, format.mintick) +
         "\nTP3 " + str.tostring(tp3_p, format.mintick) + "   TP4 " + str.tostring(tp4_p, format.mintick),
         alert.freq_once_per_bar_close)

plotshape(open_dir > 0, title="Buy",  style=shape.triangleup,   location=location.belowbar, color=color.new(c_up, 0), size=size.tiny)
plotshape(open_dir < 0, title="Sell", style=shape.triangledown, location=location.abovebar, color=color.new(c_dn, 0), size=size.tiny)

alertcondition(buy_signal,  "Buy signal",  "Bucksbell V2 BUY {{ticker}} {{interval}} @ {{close}}")
alertcondition(sell_signal, "Sell signal", "Bucksbell V2 SELL {{ticker}} {{interval}} @ {{close}}")
alertcondition(buy_signal or sell_signal, "Any signal", "Bucksbell V2 signal {{ticker}} {{interval}} @ {{close}}")

// ── Live rendering ──────────────────────────────────────────────────────────
if active_dir != "None" and show_zones and not na(z_win)
    box.set_right(z_win,  barstate.islast ? bar_index + 14 : bar_index)
    box.set_right(z_loss, barstate.islast ? bar_index + 14 : bar_index)

if active_dir != "None" and show_levels and not na(l_entry)
    x2 = barstate.islast ? bar_index + 14 : bar_index
    line.set_x2(l_entry, x2)
    line.set_x2(l_sl,    x2)
    line.set_x2(l_tp1,   x2)
    line.set_x2(l_tp2,   x2)
    if not na(l_tp3)
        line.set_x2(l_tp3, x2)
    if not na(l_tp4)
        line.set_x2(l_tp4, x2)
    if barstate.islast
        label.delete(lb_entry)
        label.delete(lb_sl)
        label.delete(lb_tp1)
        label.delete(lb_tp2)
        label.delete(lb_tp3)
        label.delete(lb_tp4)
        lb_entry := label.new(x2, entry_p, "ENTRY  " + str.tostring(entry_p, format.mintick), color=color.new(c_gold, 0), textcolor=#0b0e14, style=label.style_label_left, size=size.small)
        lb_sl    := label.new(x2, sl_p,    "STOP   " + str.tostring(sl_p, format.mintick),    color=color.new(c_dn, 15), textcolor=color.white, style=label.style_label_left, size=size.small)
        lb_tp1   := label.new(x2, tp1_p, (tp1_hit ? "✓ " : "") + "TP1  " + str.tostring(tp1_p, format.mintick), color=color.new(c_up, tp1_hit ? 15 : 55), textcolor=color.white, style=label.style_label_left, size=size.small)
        lb_tp2   := label.new(x2, tp2_p, (tp2_hit ? "✓ " : "") + "TP2  " + str.tostring(tp2_p, format.mintick), color=color.new(c_up, tp2_hit ? 15 : 60), textcolor=color.white, style=label.style_label_left, size=size.small)
        if n_tgt >= 3
            lb_tp3 := label.new(x2, tp3_p, (tp3_hit ? "✓ " : "") + "TP3  " + str.tostring(tp3_p, format.mintick), color=color.new(c_up, tp3_hit ? 15 : 65), textcolor=color.white, style=label.style_label_left, size=size.small)
        if n_tgt >= 4
            lb_tp4 := label.new(x2, tp4_p, (tp4_hit ? "✓ " : "") + "TP4  " + str.tostring(tp4_p, format.mintick), color=color.new(c_up, tp4_hit ? 15 : 70), textcolor=color.white, style=label.style_label_left, size=size.small)

bars_held = active_dir != "None" ? bar_index - entry_idx : 0

// ── Higher timeframe bias ───────────────────────────────────────────────────
f_state() =>
    q1  = ta.ema(close, ema_start)
    q2  = ta.ema(close, ema_start + ema_step)
    q3  = ta.ema(close, ema_start + ema_step*2)
    q4  = ta.ema(close, ema_start + ema_step*3)
    q5  = ta.ema(close, ema_start + ema_step*4)
    q10 = ta.ema(close, ema_start + ema_step*9)
    up = q1>q2 and q2>q3 and q3>q4 and q4>q5 and q5>q10
    dn = q1<q2 and q2<q3 and q3<q4 and q4<q5 and q5<q10
    up ? 1 : dn ? -1 : 0

s15 = request.security(syminfo.tickerid, "15",  f_state(), lookahead=barmerge.lookahead_off)
s60 = request.security(syminfo.tickerid, "60",  f_state(), lookahead=barmerge.lookahead_off)
s240= request.security(syminfo.tickerid, "240", f_state(), lookahead=barmerge.lookahead_off)
sD  = request.security(syminfo.tickerid, "D",   f_state(), lookahead=barmerge.lookahead_off)

f_word(s) => s ==  1 ? "BULL" : s == -1 ? "BEAR" : "FLAT"
f_arrow(s)=> s ==  1 ? "▲"    : s == -1 ? "▼"    : "─"
f_tint(s) => s ==  1 ? color.new(c_up, 30) : s == -1 ? color.new(c_dn, 30) : color.new(#5a6478, 55)

// ── Panels ──────────────────────────────────────────────────────────────────
f_ctxpos(p) => p == "Top Left" ? position.top_left : p == "Middle Right" ? position.middle_right : position.top_right
f_monpos(p) => p == "Bottom Left" ? position.bottom_left : p == "Middle Left" ? position.middle_left : position.bottom_right

var table ctx = table.new(position.top_right,    3, 8, bgcolor=color.new(c_bg, 6), border_color=color.new(c_line, 25), border_width=1, frame_color=color.new(c_line, 10), frame_width=1)
var table mon = table.new(position.bottom_right, 3, 9, bgcolor=color.new(c_bg, 4), border_color=color.new(c_line, 25), border_width=1, frame_color=color.new(c_line, 10), frame_width=1)

if barstate.islast
    table.set_position(ctx, f_ctxpos(ctx_pos))
    table.set_position(mon, f_monpos(mon_pos))

    if show_ctx
        table.cell(ctx, 0, 0, "MARKET BIAS", text_color=c_txt, text_size=size.small, bgcolor=color.new(c_gold, 82))
        table.cell(ctx, 1, 0, "", bgcolor=color.new(c_gold, 82))
        table.cell(ctx, 2, 0, "", bgcolor=color.new(c_gold, 82))
        table.merge_cells(ctx, 0, 0, 2, 0)

        agree = (s15==1?1:s15==-1?-1:0) + (s60==1?1:s60==-1?-1:0) + (s240==1?1:s240==-1?-1:0) + (sD==1?1:sD==-1?-1:0)

        table.cell(ctx, 0, 1, "15M", text_color=c_dim, text_size=size.tiny)
        table.cell(ctx, 1, 1, f_arrow(s15), text_color=c_txt, text_size=size.tiny)
        table.cell(ctx, 2, 1, f_word(s15),  text_color=c_txt, text_size=size.tiny, bgcolor=f_tint(s15))
        table.cell(ctx, 0, 2, "1H",  text_color=c_dim, text_size=size.tiny)
        table.cell(ctx, 1, 2, f_arrow(s60), text_color=c_txt, text_size=size.tiny)
        table.cell(ctx, 2, 2, f_word(s60),  text_color=c_txt, text_size=size.tiny, bgcolor=f_tint(s60))
        table.cell(ctx, 0, 3, "4H",  text_color=c_dim, text_size=size.tiny)
        table.cell(ctx, 1, 3, f_arrow(s240), text_color=c_txt, text_size=size.tiny)
        table.cell(ctx, 2, 3, f_word(s240),  text_color=c_txt, text_size=size.tiny, bgcolor=f_tint(s240))
        table.cell(ctx, 0, 4, "1D",  text_color=c_dim, text_size=size.tiny)
        table.cell(ctx, 1, 4, f_arrow(sD), text_color=c_txt, text_size=size.tiny)
        table.cell(ctx, 2, 4, f_word(sD),  text_color=c_txt, text_size=size.tiny, bgcolor=f_tint(sD))

        align_txt = agree >=  3 ? "STACKED BULL" : agree <= -3 ? "STACKED BEAR" : agree > 0 ? "LEANING UP" : agree < 0 ? "LEANING DOWN" : "MIXED"
        table.cell(ctx, 0, 5, "ALIGN", text_color=c_dim, text_size=size.tiny)
        table.cell(ctx, 1, 5, str.tostring(math.abs(agree)) + "/4", text_color=c_txt, text_size=size.tiny)
        table.cell(ctx, 2, 5, align_txt, text_color=c_txt, text_size=size.tiny, bgcolor = agree >= 3 ? color.new(c_up,30) : agree <= -3 ? color.new(c_dn,30) : color.new(#5a6478,55))

        regime = adx_val > 25 ? "TRENDING" : adx_val > 18 ? "BUILDING" : "RANGING"
        table.cell(ctx, 0, 6, "ADX", text_color=c_dim, text_size=size.tiny)
        table.cell(ctx, 1, 6, str.tostring(adx_val, "#"), text_color=c_txt, text_size=size.tiny)
        table.cell(ctx, 2, 6, regime, text_color=c_txt, text_size=size.tiny, bgcolor = adx_val > 25 ? color.new(c_up,45) : adx_val > 18 ? color.new(c_gold,45) : color.new(#5a6478,60))

        table.cell(ctx, 0, 7, "NOTE", text_color=c_dim, text_size=size.tiny)
        table.cell(ctx, 1, 7, "", text_color=c_dim, text_size=size.tiny)
        table.cell(ctx, 2, 7, adx_val > 18 ? "trending conditions" : "chop — size down", text_color = adx_val > 18 ? c_txt : c_gold, text_size=size.tiny)

    if show_mon
        in_trade = active_dir != "None"
        waiting  = pend_dir  != "None"
        dcol     = active_dir == "Long" ? c_up : active_dir == "Short" ? c_dn : #5a6478

        table.cell(mon, 0, 0, "◆ BUCKSBELL", text_color=c_txt, text_size=size.small, bgcolor=color.new(c_gold, 80))
        table.cell(mon, 1, 0, "", bgcolor=color.new(c_gold, 80))
        table.cell(mon, 2, 0, "V2", text_color=c_dim, text_size=size.tiny, bgcolor=color.new(c_gold, 80))
        table.merge_cells(mon, 0, 0, 1, 0)

        state_txt = in_trade ? (active_dir == "Long" ? "▲ LONG OPEN" : "▼ SHORT OPEN") : waiting ? (pend_dir == "Long" ? "◷ BUY LIMIT" : "◷ SELL LIMIT") : "○ SCANNING"
        table.cell(mon, 0, 1, "STATE", text_color=c_dim, text_size=size.tiny)
        table.cell(mon, 1, 1, state_txt, text_color=c_txt, text_size=size.tiny, bgcolor = in_trade ? color.new(dcol,35) : waiting ? color.new(c_gold,45) : color.new(#5a6478,60))
        table.cell(mon, 2, 1, in_trade ? exec_eng : waiting ? pend_eng : "—", text_color=c_txt, text_size=size.tiny, bgcolor = (in_trade or waiting) ? color.new(#7b61ff, 45) : color.new(#5a6478, 65))

        table.cell(mon, 0, 2, "ENTRY", text_color=c_dim, text_size=size.tiny)
        table.cell(mon, 1, 2, in_trade ? str.tostring(entry_p, format.mintick) : waiting ? str.tostring(pend_px, format.mintick) : "—", text_color=c_txt, text_size=size.tiny)
        table.cell(mon, 2, 2, in_trade ? str.tostring(bars_held) + " bars held" : waiting ? str.tostring(pull_expiry - (bar_index - pend_bar)) + " bars to fill" : "—", text_color=c_dim, text_size=size.tiny)

        table.cell(mon, 0, 3, "STOP", text_color=c_dim, text_size=size.tiny)
        table.cell(mon, 1, 3, in_trade ? str.tostring(sl_p, format.mintick) : "—", text_color=c_txt, text_size=size.tiny, bgcolor=color.new(c_dn, 82))
        table.cell(mon, 2, 3, in_trade ? "risk " + str.tostring(risk_d, "#.##") : "—", text_color=c_dim, text_size=size.tiny)

        ladder = (tp1_hit?"①":"◌") + " " + (tp2_hit?"②":"◌") + (n_tgt >= 3 ? " " + (tp3_hit?"③":"◌") : "") + (n_tgt >= 4 ? " " + (tp4_hit?"④":"◌") : "")
        hits   = (tp1_hit?1:0) + (tp2_hit?1:0) + (n_tgt >= 3 and tp3_hit ?1:0) + (n_tgt >= 4 and tp4_hit ?1:0)
        table.cell(mon, 0, 4, "TARGETS", text_color=c_dim, text_size=size.tiny)
        ladder_flat = "◌ ◌" + (n_tgt >= 3 ? " ◌" : "") + (n_tgt >= 4 ? " ◌" : "")
        table.cell(mon, 1, 4, in_trade ? ladder : ladder_flat, text_color=c_txt, text_size=size.tiny)
        table.cell(mon, 2, 4, in_trade ? str.tostring(hits) + " of " + str.tostring(n_tgt) + " reached" : "—", text_color=c_txt, text_size=size.tiny, bgcolor = hits > 0 ? color.new(c_up, 55) : color.new(#5a6478, 70))

        nxt     = not in_trade ? na : not tp1_hit ? tp1_p : (not tp2_hit or n_tgt == 2) ? tp2_p : (not tp3_hit or n_tgt == 3) ? tp3_p : tp4_p
        nxt_lbl = not in_trade ? "—"  : not tp1_hit ? "TP1" : (not tp2_hit or n_tgt == 2) ? "TP2" : (not tp3_hit or n_tgt == 3) ? "TP3" : "TP4"
        table.cell(mon, 0, 5, "NEXT", text_color=c_dim, text_size=size.tiny)
        table.cell(mon, 1, 5, in_trade ? str.tostring(nxt, format.mintick) : "—", text_color=c_gold, text_size=size.tiny)
        table.cell(mon, 2, 5, in_trade ? nxt_lbl + " · " + str.tostring(math.abs(close - nxt), "#.##") + " away" : "—", text_color=c_dim, text_size=size.tiny)

        live_r = not in_trade or na(risk_d) or risk_d <= 0 ? 0.0 : active_dir == "Long" ? (close - entry_p)/risk_d : (entry_p - close)/risk_d
        fill_n = math.max(0, math.min(6, math.round(live_r*1.5)))
        bar_tx = str.repeat("█", int(fill_n)) + str.repeat("░", 6 - int(fill_n))
        table.cell(mon, 0, 6, "OPEN P/L", text_color=c_dim, text_size=size.tiny)
        table.cell(mon, 1, 6, in_trade ? str.tostring(live_r, "0.00") + "R" : "—", text_color = live_r >= 0 ? c_up : c_dn, text_size=size.tiny)
        table.cell(mon, 2, 6, in_trade ? bar_tx : "—", text_color = live_r >= 0 ? c_up : c_dn, text_size=size.tiny)

        table.cell(mon, 0, 7, "PEAK", text_color=c_dim, text_size=size.tiny)
        table.cell(mon, 1, 7, in_trade ? str.tostring(best_r, "0.00") + "R" : "—", text_color=c_txt, text_size=size.tiny)
        table.cell(mon, 2, 7, "ATR " + str.tostring(atr, "#.##"), text_color=c_dim, text_size=size.tiny)

        table.cell(mon, 0, 8, "LAST", text_color=c_dim, text_size=size.tiny)
        table.cell(mon, 1, 8, n_total > 0 ? str.tostring(last_r, "0.00") + "R" : "—", text_color = last_r >= 0 ? c_up : c_dn, text_size=size.tiny)
        table.cell(mon, 2, 8, n_total > 0 ? (last_res == "FLIP" ? "closed on opposite signal" : last_res == "STOP" ? "stopped out" : "target " + last_res) : "—", text_color=c_dim, text_size=size.tiny)
