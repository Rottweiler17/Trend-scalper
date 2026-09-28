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
close_flip = input.bool(false, "Close when an opposite signal appears", group=grp_risk,
     tooltip="When off (recommended), trades will never flip on opposite noise and will strictly run until hitting Stop Loss or Target.")
max_same_dir_trades = input.int(1, "Max Same-Direction Trades", minval=1, maxval=2, group=grp_risk,
     tooltip="1 or 2 entries maximum. If 1: when a trade is running, do not take any new entries until it hits TP or SL. If 2: allows at most 2 active entries in the same trend direction before requiring a TP/SL hit.")
block_opposite      = input.bool(true, "Strict Trend Lockout (No Opposite Trades)", group=grp_risk,
     tooltip="On by default to stop whipsaws in choppy markets. While a trade is running (or limit pending), completely blocks all opposite counter-trend signals. Trades will never flip or exit early; they must reach TP or SL.")
use_be              = input.bool(true, "Enable Break-Even Protection", group=grp_risk,
     tooltip="Move stop loss to entry price once the trade moves into profit, eliminating downside risk.")
be_trigger          = input.string("After TP1 Hit", "Break-Even Trigger", options=["After TP1 Hit", "After +1.0R Reached", "After TP2 Hit"], group=grp_risk,
     tooltip="Condition to trigger moving Stop Loss to Break-Even.")
be_offset           = input.float(0.0, "Break-Even Lock Offset ($ / points)", step=0.1, minval=0.0, group=grp_risk,
     tooltip="Extra distance past entry to lock in when moving to Break-Even (e.g. 0.20 to cover spread/commissions).")
sl_style            = input.string("ATR Multiple", "Stop loss style", options=["ATR Multiple", "Swing Structure (Low/High)"], group=grp_risk,
     tooltip="ATR Multiple calculates SL as N x ATR. Swing Structure anchors SL behind the recent swing low/high structure with a small buffer, providing natural breathing room.")
swing_bars          = input.int(5, "Swing Lookback Bars", minval=2, maxval=20, group=grp_risk,
     tooltip="Bars to search for the swing low/high when using Swing Structure SL.")
tp_style            = input.string("Risk:Reward Ratio", "Target style", options=["Risk:Reward Ratio", "ATR Multiple (TP2/3/4)"], group=grp_risk,
     tooltip="Risk:Reward Ratio targets a multiple of the actual Stop Loss distance (e.g. 1:1.5 or 1:2.0). ATR Multiple targets fixed ATR multiples.")
tp_ratio            = input.float(2.0, "Target Risk:Reward Ratio", step=0.1, minval=0.5, group=grp_risk,
     tooltip="Used when Target style is Risk:Reward Ratio. 2.0 means 1:2 R:R.")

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
use_mtf_trend = input.bool(true, "M15 Ribbon Trend Alignment", group=grp_filt,
     tooltip="Only take signals aligned with higher timeframe (15-min) ribbon direction to avoid counter-trend fakeouts.")

// ── Session & Time filter ──────────────────────────────────────────────────
grp_time   = "⑥ Session & Time filter"
use_session_filter = input.bool(true, "Filter Asian Session Chop", group=grp_time,
     tooltip="Filter new entries based on time of day to avoid low-liquidity ranges like the Asian session.")
session_mode       = input.string("Block Asian Session", "Filter Mode", options=["Block Asian Session", "Trade Only Active Window"], group=grp_time,
     tooltip="Block Asian Session: blocks signals during Asian session hours.\nTrade Only Active Window: strictly allows signals only during the specified active hours (e.g. London & NY).")
asian_session      = input.session("2200-0800", "Asian Session Hours", group=grp_time,
     tooltip="Time range for Asian session. Default 22:00-08:00 UTC (03:30-13:30 IST / 18:00-04:00 EDT).")
active_session     = input.session("0700-2000", "Active Trading Window", group=grp_time,
     tooltip="Active trading window (e.g. London + New York). Default 07:00-20:00 UTC (12:30-01:30 IST).")
session_tz         = input.string("UTC", "Filter Timezone", options=["UTC", "Asia/Kolkata", "America/New_York", "Europe/London", "Exchange"], group=grp_time)
color_session_bg   = input.bool(true, "Shade Asian Session on Chart", group=grp_time,
     tooltip="Shades the background during the Asian session so you can easily spot dead-zones.")

// ── Chart markers ───────────────────────────────────────────────────────────
grp_mark    = "⑦ Chart markers"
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
grp_panel = "⑧ Panels"
show_ctx  = input.bool(true, "Multi-timeframe bias panel", group=grp_panel)
show_mon  = input.bool(true, "Trade monitor panel",        group=grp_panel)
ctx_pos   = input.string("Top Right", "Bias panel position", options=["Top Right","Top Left","Middle Right"], group=grp_panel)
mon_pos   = input.string("Bottom Right", "Monitor position", options=["Bottom Right","Bottom Left","Middle Left"], group=grp_panel)

// ── Theme ───────────────────────────────────────────────────────────────────
grp_theme = "⑨ Theme"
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

// Session & Time Filter condition
in_asian   = not na(time(timeframe.period, asian_session, session_tz))
in_active  = not na(time(timeframe.period, active_session, session_tz))

session_ok = true
if use_session_filter
    if session_mode == "Block Asian Session"
        session_ok := not in_asian
    else if session_mode == "Trade Only Active Window"
        session_ok := in_active

bgcolor(color_session_bg and in_asian ? color.new(#3b82f6, 94) : na, title="Asian Session Background")

// Higher timeframe bias evaluation for MTF trend confluence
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

mtf_buy_ok  = not use_mtf_trend or s15 == 1
mtf_sell_ok = not use_mtf_trend or s15 == -1

buy_signal  = raw_buy  and trend_ok and vol_ok and adx_ok and confirm_bull and cooldown_ok and session_ok and mtf_buy_ok
sell_signal = raw_sell and trend_ok and vol_ok and adx_ok and confirm_bear and cooldown_ok and session_ok and mtf_sell_ok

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
var bool   t1_active   = false
var string t1_dir      = "None"
var float  t1_entry_p  = na
var float  t1_sl_p     = na
var float  t1_tp1_p    = na
var float  t1_tp2_p    = na
var float  t1_tp3_p    = na
var float  t1_tp4_p    = na
var float  t1_risk_d   = na
var int    t1_entry_idx= na
var string t1_eng      = "None"
var bool   t1_tp1_hit  = false
var bool   t1_tp2_hit  = false
var bool   t1_tp3_hit  = false
var bool   t1_tp4_hit  = false
var float  t1_best_r   = 0.0
var bool   t1_be_active= false
var line   t1_l_entry  = na
var line   t1_l_sl     = na
var line   t1_l_tp1    = na
var line   t1_l_tp2    = na
var line   t1_l_tp3    = na
var line   t1_l_tp4    = na
var box    t1_z_win    = na
var box    t1_z_loss   = na

var bool   t2_active   = false
var string t2_dir      = "None"
var float  t2_entry_p  = na
var float  t2_sl_p     = na
var float  t2_tp1_p    = na
var float  t2_tp2_p    = na
var float  t2_tp3_p    = na
var float  t2_tp4_p    = na
var float  t2_risk_d   = na
var int    t2_entry_idx= na
var string t2_eng      = "None"
var bool   t2_tp1_hit  = false
var bool   t2_tp2_hit  = false
var bool   t2_tp3_hit  = false
var bool   t2_tp4_hit  = false
var float  t2_best_r   = 0.0
var bool   t2_be_active= false
var line   t2_l_entry  = na
var line   t2_l_sl     = na
var line   t2_l_tp1    = na
var line   t2_l_tp2    = na
var line   t2_l_tp3    = na
var line   t2_l_tp4    = na
var box    t2_z_win    = na
var box    t2_z_loss   = na

var string pend_dir = "None"
var float  pend_px  = na
var float  pend_atr = na
var int    pend_bar = na
var string pend_eng = "None"
var line   pend_line = na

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

// ── Exit Engine for Trade Slot 1 ─────────────────────────────────────────────
if t1_active
    t1_run_p = runner_tgt == "TP2" ? t1_tp2_p : runner_tgt == "TP3" ? t1_tp3_p : t1_tp4_p
    string t1_exit_why = ""
    float  t1_exit_px  = na

    if t1_dir == "Long"
        if high >= t1_tp1_p
            t1_tp1_hit := true
        if high >= t1_tp2_p
            t1_tp2_hit := true
        if high >= t1_tp3_p
            t1_tp3_hit := true
        if high >= t1_tp4_p
            t1_tp4_hit := true
        r_live1 = t1_risk_d > 0 ? (high - t1_entry_p) / t1_risk_d : 0.0
        t1_best_r := math.max(t1_best_r, r_live1)

        // Break-Even Protection: move stop loss to entry + offset
        if use_be and not t1_be_active
            bool be_trig1 = false
            if be_trigger == "After TP1 Hit" and t1_tp1_hit
                be_trig1 := true
            else if be_trigger == "After +1.0R Reached" and t1_best_r >= 1.0
                be_trig1 := true
            else if be_trigger == "After TP2 Hit" and t1_tp2_hit
                be_trig1 := true
            if be_trig1
                t1_be_active := true
                t1_sl_p := t1_entry_p + be_offset
                if show_levels and not na(t1_l_sl)
                    line.set_y1(t1_l_sl, t1_sl_p)
                    line.set_y2(t1_l_sl, t1_sl_p)
                if show_zones and not na(t1_z_loss)
                    box.set_bottom(t1_z_loss, t1_sl_p)

        if low <= t1_sl_p
            t1_exit_why := t1_be_active ? "BREAK-EVEN" : "STOP"
            t1_exit_px  := math.min(t1_sl_p, open)
        else if high >= t1_run_p
            t1_exit_why := runner_tgt
            t1_exit_px  := math.max(t1_run_p, open)
        else if sell_signal and close_flip and not block_opposite
            t1_exit_why := "FLIP"
            t1_exit_px  := close
    else if t1_dir == "Short"
        if low <= t1_tp1_p
            t1_tp1_hit := true
        if low <= t1_tp2_p
            t1_tp2_hit := true
        if low <= t1_tp3_p
            t1_tp3_hit := true
        if low <= t1_tp4_p
            t1_tp4_hit := true
        r_live1 = t1_risk_d > 0 ? (t1_entry_p - low) / t1_risk_d : 0.0
        t1_best_r := math.max(t1_best_r, r_live1)

        // Break-Even Protection: move stop loss to entry - offset
        if use_be and not t1_be_active
            bool be_trig1 = false
            if be_trigger == "After TP1 Hit" and t1_tp1_hit
                be_trig1 := true
            else if be_trigger == "After +1.0R Reached" and t1_best_r >= 1.0
                be_trig1 := true
            else if be_trigger == "After TP2 Hit" and t1_tp2_hit
                be_trig1 := true
            if be_trig1
                t1_be_active := true
                t1_sl_p := t1_entry_p - be_offset
                if show_levels and not na(t1_l_sl)
                    line.set_y1(t1_l_sl, t1_sl_p)
                    line.set_y2(t1_l_sl, t1_sl_p)
                if show_zones and not na(t1_z_loss)
                    box.set_top(t1_z_loss, t1_sl_p)

        if high >= t1_sl_p
            t1_exit_why := t1_be_active ? "BREAK-EVEN" : "STOP"
            t1_exit_px  := math.max(t1_sl_p, open)
        else if low <= t1_run_p
            t1_exit_why := runner_tgt
            t1_exit_px  := math.min(t1_run_p, open)
        else if buy_signal and close_flip and not block_opposite
            t1_exit_why := "FLIP"
            t1_exit_px  := close

    if t1_exit_why != ""
        was_long = t1_dir == "Long"
        r_done   = t1_risk_d > 0 ? (was_long ? (t1_exit_px - t1_entry_p) : (t1_entry_p - t1_exit_px)) / t1_risk_d : 0.0
        n_total  := n_total + 1
        last_r   := r_done
        last_res := t1_exit_why

        alert("⏹ CLOSED " + syminfo.ticker + " (" + timeframe.period + ")" +
             "\nTrade #1: " + (t1_exit_why == "FLIP" ? "opposite signal" : t1_exit_why == "STOP" ? "stop loss" : t1_exit_why == "BREAK-EVEN" ? "break-even protection" : "target " + t1_exit_why) +
             "\nResult: " + str.tostring(r_done, "0.00") + "R at " + str.tostring(t1_exit_px, format.mintick) +
             "\nBest reached: " + str.tostring(t1_best_r, "0.00") + "R",
             alert.freq_once_per_bar_close)

        if show_levels and not na(t1_l_entry)
            line.set_x2(t1_l_entry, bar_index)
            line.set_x2(t1_l_sl,    bar_index)
            line.set_x2(t1_l_tp1,   bar_index)
            line.set_x2(t1_l_tp2,   bar_index)
            if not na(t1_l_tp3)
                line.set_x2(t1_l_tp3, bar_index)
            if not na(t1_l_tp4)
                line.set_x2(t1_l_tp4, bar_index)
        if show_zones and not na(t1_z_win)
            box.set_right(t1_z_win,  bar_index)
            box.set_right(t1_z_loss, bar_index)
        t1_l_entry := na
        t1_l_sl    := na
        t1_l_tp1   := na
        t1_l_tp2   := na
        t1_l_tp3   := na
        t1_l_tp4   := na
        t1_z_win   := na
        t1_z_loss  := na
        t1_active  := false
        t1_be_active := false
        t1_dir     := "None"

// ── Exit Engine for Trade Slot 2 ─────────────────────────────────────────────
if t2_active
    t2_run_p = runner_tgt == "TP2" ? t2_tp2_p : runner_tgt == "TP3" ? t2_tp3_p : t2_tp4_p
    string t2_exit_why = ""
    float  t2_exit_px  = na

    if t2_dir == "Long"
        if high >= t2_tp1_p
            t2_tp1_hit := true
        if high >= t2_tp2_p
            t2_tp2_hit := true
        if high >= t2_tp3_p
            t2_tp3_hit := true
        if high >= t2_tp4_p
            t2_tp4_hit := true
        r_live2 = t2_risk_d > 0 ? (high - t2_entry_p) / t2_risk_d : 0.0
        t2_best_r := math.max(t2_best_r, r_live2)

        // Break-Even Protection: move stop loss to entry + offset
        if use_be and not t2_be_active
            bool be_trig2 = false
            if be_trigger == "After TP1 Hit" and t2_tp1_hit
                be_trig2 := true
            else if be_trigger == "After +1.0R Reached" and t2_best_r >= 1.0
                be_trig2 := true
            else if be_trigger == "After TP2 Hit" and t2_tp2_hit
                be_trig2 := true
            if be_trig2
                t2_be_active := true
                t2_sl_p := t2_entry_p + be_offset
                if show_levels and not na(t2_l_sl)
                    line.set_y1(t2_l_sl, t2_sl_p)
                    line.set_y2(t2_l_sl, t2_sl_p)
                if show_zones and not na(t2_z_loss)
                    box.set_bottom(t2_z_loss, t2_sl_p)

        if low <= t2_sl_p
            t2_exit_why := t2_be_active ? "BREAK-EVEN" : "STOP"
            t2_exit_px  := math.min(t2_sl_p, open)
        else if high >= t2_run_p
            t2_exit_why := runner_tgt
            t2_exit_px  := math.max(t2_run_p, open)
        else if sell_signal and close_flip and not block_opposite
            t2_exit_why := "FLIP"
            t2_exit_px  := close
    else if t2_dir == "Short"
        if low <= t2_tp1_p
            t2_tp1_hit := true
        if low <= t2_tp2_p
            t2_tp2_hit := true
        if low <= t2_tp3_p
            t2_tp3_hit := true
        if low <= t2_tp4_p
            t2_tp4_hit := true
        r_live2 = t2_risk_d > 0 ? (t2_entry_p - low) / t2_risk_d : 0.0
        t2_best_r := math.max(t2_best_r, r_live2)

        // Break-Even Protection: move stop loss to entry - offset
        if use_be and not t2_be_active
            bool be_trig2 = false
            if be_trigger == "After TP1 Hit" and t2_tp1_hit
                be_trig2 := true
            else if be_trigger == "After +1.0R Reached" and t2_best_r >= 1.0
                be_trig2 := true
            else if be_trigger == "After TP2 Hit" and t2_tp2_hit
                be_trig2 := true
            if be_trig2
                t2_be_active := true
                t2_sl_p := t2_entry_p - be_offset
                if show_levels and not na(t2_l_sl)
                    line.set_y1(t2_l_sl, t2_sl_p)
                    line.set_y2(t2_l_sl, t2_sl_p)
                if show_zones and not na(t2_z_loss)
                    box.set_top(t2_z_loss, t2_sl_p)

        if high >= t2_sl_p
            t2_exit_why := t2_be_active ? "BREAK-EVEN" : "STOP"
            t2_exit_px  := math.max(t2_sl_p, open)
        else if low <= t2_run_p
            t2_exit_why := runner_tgt
            t2_exit_px  := math.min(t2_run_p, open)
        else if buy_signal and close_flip and not block_opposite
            t2_exit_why := "FLIP"
            t2_exit_px  := close

    if t2_exit_why != ""
        was_long = t2_dir == "Long"
        r_done   = t2_risk_d > 0 ? (was_long ? (t2_exit_px - t2_entry_p) : (t2_entry_p - t2_exit_px)) / t2_risk_d : 0.0
        n_total  := n_total + 1
        last_r   := r_done
        last_res := t2_exit_why

        alert("⏹ CLOSED " + syminfo.ticker + " (" + timeframe.period + ")" +
             "\nTrade #2: " + (t2_exit_why == "FLIP" ? "opposite signal" : t2_exit_why == "STOP" ? "stop loss" : t2_exit_why == "BREAK-EVEN" ? "break-even protection" : "target " + t2_exit_why) +
             "\nResult: " + str.tostring(r_done, "0.00") + "R at " + str.tostring(t2_exit_px, format.mintick) +
             "\nBest reached: " + str.tostring(t2_best_r, "0.00") + "R",
             alert.freq_once_per_bar_close)

        if show_levels and not na(t2_l_entry)
            line.set_x2(t2_l_entry, bar_index)
            line.set_x2(t2_l_sl,    bar_index)
            line.set_x2(t2_l_tp1,   bar_index)
            line.set_x2(t2_l_tp2,   bar_index)
            if not na(t2_l_tp3)
                line.set_x2(t2_l_tp3, bar_index)
            if not na(t2_l_tp4)
                line.set_x2(t2_l_tp4, bar_index)
        if show_zones and not na(t2_z_win)
            box.set_right(t2_z_win,  bar_index)
            box.set_right(t2_z_loss, bar_index)
        t2_l_entry := na
        t2_l_sl    := na
        t2_l_tp1   := na
        t2_l_tp2   := na
        t2_l_tp3   := na
        t2_l_tp4   := na
        t2_z_win   := na
        t2_z_loss  := na
        t2_active  := false
        t2_be_active := false
        t2_dir     := "None"

// ── Entry ───────────────────────────────────────────────────────────────────
eng_buy  = setupB_buy  ? "PULLBACK" : setupC_buy  ? "SQUEEZE" : "TREND"
eng_sell = setupB_sell ? "PULLBACK" : setupC_sell ? "SQUEEZE" : "TREND"

int    open_dir = 0
float  open_px  = na
float  open_atr = na
string open_eng = "None"

if pend_dir != "None"
    kill = not block_opposite and ((pend_dir == "Long" and sell_signal) or (pend_dir == "Short" and buy_signal))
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

// ── Active Direction, Lockout & Entry Limits ─────────────────────────────────
active_trades = (t1_active ? 1 : 0) + (t2_active ? 1 : 0)
active_dir    = t1_active ? t1_dir : (t2_active ? t2_dir : "None")
in_long       = (active_dir == "Long")  or (pend_dir == "Long")
in_short      = (active_dir == "Short") or (pend_dir == "Short")
total_working = active_trades + (pend_dir != "None" ? 1 : 0)

// Anti-Chop Protection: Lockout opposite counter-trend signals while in a trade
if block_opposite
    if in_long
        sell_signal := false
    if in_short
        buy_signal  := false

can_enter_buy  = buy_signal  and not in_short and (total_working < max_same_dir_trades) and open_dir == 0
can_enter_sell = sell_signal and not in_long  and (total_working < max_same_dir_trades) and open_dir == 0

if can_enter_buy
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

if can_enter_sell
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
    slot1_free  = not t1_active
    new_entry_p = open_px
    float new_risk_d = open_atr * atr_mult
    if sl_style == "Swing Structure (Low/High)"
        if open_dir > 0
            sw_low = ta.lowest(low, swing_bars)
            calc_d = math.max(open_px - sw_low + (open_atr * 0.20), open_atr * 0.8)
            new_risk_d := math.min(calc_d, open_atr * 3.0)
        else
            sw_high = ta.highest(high, swing_bars)
            calc_d = math.max(sw_high - open_px + (open_atr * 0.20), open_atr * 0.8)
            new_risk_d := math.min(calc_d, open_atr * 3.0)

    new_sl_p    = open_dir > 0 ? open_px - new_risk_d : open_px + new_risk_d
    new_tp1_p   = open_dir > 0 ? (tp_style == "Risk:Reward Ratio" ? open_px + new_risk_d * 1.0 : open_px + open_atr)   : (tp_style == "Risk:Reward Ratio" ? open_px - new_risk_d * 1.0 : open_px - open_atr)
    new_tp2_p   = open_dir > 0 ? (tp_style == "Risk:Reward Ratio" ? open_px + new_risk_d * tp_ratio : open_px + open_atr*2) : (tp_style == "Risk:Reward Ratio" ? open_px - new_risk_d * tp_ratio : open_px - open_atr*2)
    new_tp3_p   = open_dir > 0 ? open_px + open_atr*3 : open_px - open_atr*3
    new_tp4_p   = open_dir > 0 ? open_px + open_atr*4 : open_px - open_atr*4
    new_run_p   = tp_style == "Risk:Reward Ratio" ? new_tp2_p : (n_tgt == 2 ? new_tp2_p : n_tgt == 3 ? new_tp3_p : new_tp4_p)
    new_dir     = open_dir > 0 ? "Long" : "Short"

    if slot1_free
        t1_active   := true
        t1_dir      := new_dir
        t1_entry_p  := new_entry_p
        t1_sl_p     := new_sl_p
        t1_tp1_p    := new_tp1_p
        t1_tp2_p    := new_tp2_p
        t1_tp3_p    := new_tp3_p
        t1_tp4_p    := new_tp4_p
        t1_risk_d   := new_risk_d
        t1_entry_idx:= bar_index
        t1_eng      := open_eng
        t1_tp1_hit  := false
        t1_tp2_hit  := false
        t1_tp3_hit  := false
        t1_tp4_hit  := false
        t1_best_r   := 0.0
        t1_be_active:= false
        if show_levels
            t1_l_entry := line.new(bar_index, new_entry_p, bar_index, new_entry_p, color=color.new(c_gold, 0), width=2)
            t1_l_sl    := line.new(bar_index, new_sl_p,    bar_index, new_sl_p,    color=color.new(c_dn, 20), width=1, style=line.style_dashed)
            t1_l_tp1   := line.new(bar_index, new_tp1_p,   bar_index, new_tp1_p,   color=color.new(c_up, 45), width=1)
            t1_l_tp2   := line.new(bar_index, new_tp2_p,   bar_index, new_tp2_p,   color=color.new(c_up, 55), width=1)
            if n_tgt >= 3
                t1_l_tp3 := line.new(bar_index, new_tp3_p, bar_index, new_tp3_p,   color=color.new(c_up, 65), width=1)
            if n_tgt >= 4
                t1_l_tp4 := line.new(bar_index, new_tp4_p, bar_index, new_tp4_p,   color=color.new(c_up, 75), width=1)
        if show_zones
            t1_z_win  := box.new(left=bar_index, top = open_dir > 0 ? new_run_p : new_entry_p, right=bar_index, bottom = open_dir > 0 ? new_entry_p : new_run_p, bgcolor=color.new(c_up, block_fill), border_color=color.new(c_up, block_edge), border_width=1)
            t1_z_loss := box.new(left=bar_index, top = open_dir > 0 ? new_entry_p : new_sl_p,  right=bar_index, bottom = open_dir > 0 ? new_sl_p : new_entry_p,  bgcolor=color.new(c_dn, block_fill), border_color=color.new(c_dn, block_edge), border_width=1)
    else
        t2_active   := true
        t2_dir      := new_dir
        t2_entry_p  := new_entry_p
        t2_sl_p     := new_sl_p
        t2_tp1_p    := new_tp1_p
        t2_tp2_p    := new_tp2_p
        t2_tp3_p    := new_tp3_p
        t2_tp4_p    := new_tp4_p
        t2_risk_d   := new_risk_d
        t2_entry_idx:= bar_index
        t2_eng      := open_eng
        t2_tp1_hit  := false
        t2_tp2_hit  := false
        t2_tp3_hit  := false
        t2_tp4_hit  := false
        t2_best_r   := 0.0
        t2_be_active:= false
        if show_levels
            t2_l_entry := line.new(bar_index, new_entry_p, bar_index, new_entry_p, color=color.new(c_gold, 0), width=2)
            t2_l_sl    := line.new(bar_index, new_sl_p,    bar_index, new_sl_p,    color=color.new(c_dn, 20), width=1, style=line.style_dashed)
            t2_l_tp1   := line.new(bar_index, new_tp1_p,   bar_index, new_tp1_p,   color=color.new(c_up, 45), width=1)
            t2_l_tp2   := line.new(bar_index, new_tp2_p,   bar_index, new_tp2_p,   color=color.new(c_up, 55), width=1)
            if n_tgt >= 3
                t2_l_tp3 := line.new(bar_index, new_tp3_p, bar_index, new_tp3_p,   color=color.new(c_up, 65), width=1)
            if n_tgt >= 4
                t2_l_tp4 := line.new(bar_index, new_tp4_p, bar_index, new_tp4_p,   color=color.new(c_up, 75), width=1)
        if show_zones
            t2_z_win  := box.new(left=bar_index, top = open_dir > 0 ? new_run_p : new_entry_p, right=bar_index, bottom = open_dir > 0 ? new_entry_p : new_run_p, bgcolor=color.new(c_up, block_fill), border_color=color.new(c_up, block_edge), border_width=1)
            t2_z_loss := box.new(left=bar_index, top = open_dir > 0 ? new_entry_p : new_sl_p,  right=bar_index, bottom = open_dir > 0 ? new_sl_p : new_entry_p,  bgcolor=color.new(c_dn, block_fill), border_color=color.new(c_dn, block_edge), border_width=1)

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

    alert((open_dir > 0 ? "▲ BUY " : "▼ SELL ") + syminfo.ticker + " (" + timeframe.period + ") · " + open_eng +
         "\nEntry " + str.tostring(new_entry_p, format.mintick) +
         "\nStop  " + str.tostring(new_sl_p, format.mintick) + "   (risk " + str.tostring(new_risk_d, "#.##") + ")" +
         "\nTP1 " + str.tostring(new_tp1_p, format.mintick) + "   TP2 " + str.tostring(new_tp2_p, format.mintick) +
         "\nTP3 " + str.tostring(new_tp3_p, format.mintick) + "   TP4 " + str.tostring(new_tp4_p, format.mintick),
         alert.freq_once_per_bar_close)

plotshape(open_dir > 0, title="Buy",  style=shape.triangleup,   location=location.belowbar, color=color.new(c_up, 0), size=size.tiny)
plotshape(open_dir < 0, title="Sell", style=shape.triangledown, location=location.abovebar, color=color.new(c_dn, 0), size=size.tiny)

alertcondition(buy_signal,  "Buy signal",  "Bucksbell V2 BUY {{ticker}} {{interval}} @ {{close}}")
alertcondition(sell_signal, "Sell signal", "Bucksbell V2 SELL {{ticker}} {{interval}} @ {{close}}")
alertcondition(buy_signal or sell_signal, "Any signal", "Bucksbell V2 signal {{ticker}} {{interval}} @ {{close}}")

// ── Live rendering ──────────────────────────────────────────────────────────
x2 = barstate.islast ? bar_index + 14 : bar_index

if t1_active
    if show_zones and not na(t1_z_win)
        box.set_right(t1_z_win,  x2)
        box.set_right(t1_z_loss, x2)
    if show_levels and not na(t1_l_entry)
        line.set_x2(t1_l_entry, x2)
        line.set_x2(t1_l_sl,    x2)
        line.set_x2(t1_l_tp1,   x2)
        line.set_x2(t1_l_tp2,   x2)
        if not na(t1_l_tp3)
            line.set_x2(t1_l_tp3, x2)
        if not na(t1_l_tp4)
            line.set_x2(t1_l_tp4, x2)

if t2_active
    if show_zones and not na(t2_z_win)
        box.set_right(t2_z_win,  x2)
        box.set_right(t2_z_loss, x2)
    if show_levels and not na(t2_l_entry)
        line.set_x2(t2_l_entry, x2)
        line.set_x2(t2_l_sl,    x2)
        line.set_x2(t2_l_tp1,   x2)
        line.set_x2(t2_l_tp2,   x2)
        if not na(t2_l_tp3)
            line.set_x2(t2_l_tp3, x2)
        if not na(t2_l_tp4)
            line.set_x2(t2_l_tp4, x2)

primary_active = t1_active or t2_active
p_dir       = t1_active ? t1_dir : t2_dir
p_entry_p   = t1_active ? t1_entry_p : t2_entry_p
p_sl_p      = t1_active ? t1_sl_p : t2_sl_p
p_tp1_p     = t1_active ? t1_tp1_p : t2_tp1_p
p_tp2_p     = t1_active ? t1_tp2_p : t2_tp2_p
p_tp3_p     = t1_active ? t1_tp3_p : t2_tp3_p
p_tp4_p     = t1_active ? t1_tp4_p : t2_tp4_p
p_tp1_hit   = t1_active ? t1_tp1_hit : t2_tp1_hit
p_tp2_hit   = t1_active ? t1_tp2_hit : t2_tp2_hit
p_tp3_hit   = t1_active ? t1_tp3_hit : t2_tp3_hit
p_tp4_hit   = t1_active ? t1_tp4_hit : t2_tp4_hit
p_risk_d    = t1_active ? t1_risk_d : t2_risk_d
p_entry_idx = t1_active ? t1_entry_idx : t2_entry_idx
p_eng       = t1_active ? t1_eng : t2_eng
p_best_r    = t1_active ? t1_best_r : t2_best_r
p_be_active = t1_active ? t1_be_active : t2_be_active

if primary_active and show_levels and barstate.islast
    label.delete(lb_entry)
    label.delete(lb_sl)
    label.delete(lb_tp1)
    label.delete(lb_tp2)
    label.delete(lb_tp3)
    label.delete(lb_tp4)
    lb_entry := label.new(x2, p_entry_p, "ENTRY  " + str.tostring(p_entry_p, format.mintick), color=color.new(c_gold, 0), textcolor=#0b0e14, style=label.style_label_left, size=size.small)
    lb_sl    := label.new(x2, p_sl_p,    (p_be_active ? "BE STOP " : "STOP   ") + str.tostring(p_sl_p, format.mintick), color=color.new(p_be_active ? color.orange : c_dn, 15), textcolor=color.white, style=label.style_label_left, size=size.small)
    lb_tp1   := label.new(x2, p_tp1_p, (p_tp1_hit ? "✓ " : "") + "TP1  " + str.tostring(p_tp1_p, format.mintick), color=color.new(c_up, p_tp1_hit ? 15 : 55), textcolor=color.white, style=label.style_label_left, size=size.small)
    lb_tp2   := label.new(x2, p_tp2_p, (p_tp2_hit ? "✓ " : "") + "TP2  " + str.tostring(p_tp2_p, format.mintick), color=color.new(c_up, p_tp2_hit ? 15 : 60), textcolor=color.white, style=label.style_label_left, size=size.small)
    if n_tgt >= 3
        lb_tp3 := label.new(x2, p_tp3_p, (p_tp3_hit ? "✓ " : "") + "TP3  " + str.tostring(p_tp3_p, format.mintick), color=color.new(c_up, p_tp3_hit ? 15 : 65), textcolor=color.white, style=label.style_label_left, size=size.small)
    if n_tgt >= 4
        lb_tp4 := label.new(x2, p_tp4_p, (p_tp4_hit ? "✓ " : "") + "TP4  " + str.tostring(p_tp4_p, format.mintick), color=color.new(c_up, p_tp4_hit ? 15 : 70), textcolor=color.white, style=label.style_label_left, size=size.small)

bars_held = primary_active ? bar_index - p_entry_idx : 0

// ── Higher timeframe bias (calculated above for MTF confluence and panel) ─────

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
        note_txt = (use_session_filter and in_asian) ? "Asian chop — filtered" : (adx_val > 18 ? "trending conditions" : "chop — size down")
        note_col = (use_session_filter and in_asian) ? color.orange : (adx_val > 18 ? c_txt : c_gold)
        table.cell(ctx, 2, 7, note_txt, text_color = note_col, text_size=size.tiny)

    if show_mon
        in_trade = t1_active or t2_active
        waiting  = pend_dir  != "None"
        dcol     = p_dir == "Long" ? c_up : p_dir == "Short" ? c_dn : #5a6478

        table.cell(mon, 0, 0, "◆ BUCKSBELL", text_color=c_txt, text_size=size.small, bgcolor=color.new(c_gold, 80))
        table.cell(mon, 1, 0, "", bgcolor=color.new(c_gold, 80))
        table.cell(mon, 2, 0, "V2", text_color=c_dim, text_size=size.tiny, bgcolor=color.new(c_gold, 80))
        table.merge_cells(mon, 0, 0, 1, 0)

        trade_count_txt = active_trades > 1 ? (" (" + str.tostring(active_trades) + " OPEN)") : ""
        state_txt = in_trade ? (p_dir == "Long" ? "▲ LONG OPEN" + trade_count_txt : "▼ SHORT OPEN" + trade_count_txt) : waiting ? (pend_dir == "Long" ? "◷ BUY LIMIT" : "◷ SELL LIMIT") : "○ SCANNING"
        table.cell(mon, 0, 1, "STATE", text_color=c_dim, text_size=size.tiny)
        table.cell(mon, 1, 1, state_txt, text_color=c_txt, text_size=size.tiny, bgcolor = in_trade ? color.new(dcol,35) : waiting ? color.new(c_gold,45) : color.new(#5a6478,60))
        table.cell(mon, 2, 1, in_trade ? p_eng : waiting ? pend_eng : "—", text_color=c_txt, text_size=size.tiny, bgcolor = (in_trade or waiting) ? color.new(#7b61ff, 45) : color.new(#5a6478, 65))

        table.cell(mon, 0, 2, "ENTRY", text_color=c_dim, text_size=size.tiny)
        table.cell(mon, 1, 2, in_trade ? str.tostring(p_entry_p, format.mintick) : waiting ? str.tostring(pend_px, format.mintick) : "—", text_color=c_txt, text_size=size.tiny)
        bars_held_cnt = in_trade ? bar_index - p_entry_idx : 0
        table.cell(mon, 2, 2, in_trade ? str.tostring(bars_held_cnt) + " bars held" : waiting ? str.tostring(pull_expiry - (bar_index - pend_bar)) + " bars to fill" : "—", text_color=c_dim, text_size=size.tiny)

        table.cell(mon, 0, 3, "STOP", text_color=c_dim, text_size=size.tiny)
        table.cell(mon, 1, 3, in_trade ? ((p_be_active ? "🛡️ " : "") + str.tostring(p_sl_p, format.mintick)) : "—", text_color=c_txt, text_size=size.tiny, bgcolor = p_be_active ? color.new(color.orange, 75) : color.new(c_dn, 82))
        table.cell(mon, 2, 3, in_trade ? (p_be_active ? "BREAK-EVEN" : ("risk " + str.tostring(p_risk_d, "#.##"))) : "—", text_color=p_be_active ? color.orange : c_dim, text_size=size.tiny)

        ladder = (p_tp1_hit?"①":"◌") + " " + (p_tp2_hit?"②":"◌") + (n_tgt >= 3 ? " " + (p_tp3_hit?"③":"◌") : "") + (n_tgt >= 4 ? " " + (p_tp4_hit?"④":"◌") : "")
        hits   = (p_tp1_hit?1:0) + (p_tp2_hit?1:0) + (n_tgt >= 3 and p_tp3_hit ?1:0) + (n_tgt >= 4 and p_tp4_hit ?1:0)
        table.cell(mon, 0, 4, "TARGETS", text_color=c_dim, text_size=size.tiny)
        ladder_flat = "◌ ◌" + (n_tgt >= 3 ? " ◌" : "") + (n_tgt >= 4 ? " ◌" : "")
        table.cell(mon, 1, 4, in_trade ? ladder : ladder_flat, text_color=c_txt, text_size=size.tiny)
        table.cell(mon, 2, 4, in_trade ? str.tostring(hits) + " of " + str.tostring(n_tgt) + " reached" : "—", text_color=c_txt, text_size=size.tiny, bgcolor = hits > 0 ? color.new(c_up, 55) : color.new(#5a6478, 70))

        nxt     = not in_trade ? na : not p_tp1_hit ? p_tp1_p : (not p_tp2_hit or n_tgt == 2) ? p_tp2_p : (not p_tp3_hit or n_tgt == 3) ? p_tp3_p : p_tp4_p
        nxt_lbl = not in_trade ? "—"  : not p_tp1_hit ? "TP1" : (not p_tp2_hit or n_tgt == 2) ? "TP2" : (not p_tp3_hit or n_tgt == 3) ? "TP3" : "TP4"
        table.cell(mon, 0, 5, "NEXT", text_color=c_dim, text_size=size.tiny)
        table.cell(mon, 1, 5, in_trade ? str.tostring(nxt, format.mintick) : "—", text_color=c_gold, text_size=size.tiny)
        table.cell(mon, 2, 5, in_trade ? nxt_lbl + " · " + str.tostring(math.abs(close - nxt), "#.##") + " away" : "—", text_color=c_dim, text_size=size.tiny)

        live_r = not in_trade or na(p_risk_d) or p_risk_d <= 0 ? 0.0 : p_dir == "Long" ? (close - p_entry_p)/p_risk_d : (p_entry_p - close)/p_risk_d
        fill_n = math.max(0, math.min(6, math.round(live_r*1.5)))
        bar_tx = str.repeat("█", int(fill_n)) + str.repeat("░", 6 - int(fill_n))
        table.cell(mon, 0, 6, "OPEN P/L", text_color=c_dim, text_size=size.tiny)
        table.cell(mon, 1, 6, in_trade ? str.tostring(live_r, "0.00") + "R" : "—", text_color = live_r >= 0 ? c_up : c_dn, text_size=size.tiny)
        table.cell(mon, 2, 6, in_trade ? bar_tx : "—", text_color = live_r >= 0 ? c_up : c_dn, text_size=size.tiny)

        table.cell(mon, 0, 7, "PEAK", text_color=c_dim, text_size=size.tiny)
        table.cell(mon, 1, 7, in_trade ? str.tostring(p_best_r, "0.00") + "R" : "—", text_color=c_txt, text_size=size.tiny)
        table.cell(mon, 2, 7, "ATR " + str.tostring(atr, "#.##"), text_color=c_dim, text_size=size.tiny)

        table.cell(mon, 0, 8, "LAST", text_color=c_dim, text_size=size.tiny)
        table.cell(mon, 1, 8, n_total > 0 ? str.tostring(last_r, "0.00") + "R" : "—", text_color = last_r >= 0 ? c_up : c_dn, text_size=size.tiny)
        table.cell(mon, 2, 8, n_total > 0 ? (last_res == "FLIP" ? "closed on opposite signal" : last_res == "STOP" ? "stopped out" : last_res == "BREAK-EVEN" ? "protected at break-even" : "target " + last_res) : "—", text_color=c_dim, text_size=size.tiny)
