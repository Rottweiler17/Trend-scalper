const fs = require('fs');

const rawData = fs.readFileSync('gold_m5_data.json', 'utf8');
const bars = JSON.parse(rawData);

function calculateEMA(values, period) {
    const ema = new Array(values.length).fill(NaN);
    const k = 2 / (period + 1);
    let sum = 0;
    for (let i = 0; i < period; i++) sum += values[i];
    ema[period - 1] = sum / period;
    for (let i = period; i < values.length; i++) {
        ema[i] = values[i] * k + ema[i - 1] * (1 - k);
    }
    return ema;
}

function calculateSMA(values, period) {
    const sma = new Array(values.length).fill(NaN);
    let sum = 0;
    for (let i = 0; i < values.length; i++) {
        sum += values[i];
        if (i >= period) sum -= values[i - period];
        if (i >= period - 1) sma[i] = sum / period;
    }
    return sma;
}

function calculateRMA(values, period) {
    const rma = new Array(values.length).fill(NaN);
    const alpha = 1 / period;
    let sum = 0;
    for (let i = 0; i < period; i++) sum += values[i];
    rma[period - 1] = sum / period;
    for (let i = period; i < values.length; i++) {
        rma[i] = alpha * values[i] + (1 - alpha) * rma[i - 1];
    }
    return rma;
}

const closes = bars.map(b => b.close);
const highs = bars.map(b => b.high);
const lows = bars.map(b => b.low);
const opens = bars.map(b => b.open);
const N = bars.length;

const tr = new Array(N).fill(0);
for (let i = 1; i < N; i++) {
    const hl = highs[i] - lows[i];
    const hc = Math.abs(highs[i] - closes[i - 1]);
    const lc = Math.abs(lows[i] - closes[i - 1]);
    tr[i] = Math.max(hl, hc, lc);
}
const atr14 = calculateRMA(tr, 14);

const emas = [];
for (let step = 0; step < 10; step++) {
    emas.push(calculateEMA(closes, 20 + 4 * step));
}

const ema12 = calculateEMA(closes, 12);
const ema26 = calculateEMA(closes, 26);
const macdLine = new Array(N).fill(0);
for (let i = 0; i < N; i++) macdLine[i] = ema12[i] - ema26[i];
const macdSig = calculateEMA(macdLine, 9);
const macdHist = new Array(N).fill(0);
for (let i = 0; i < N; i++) macdHist[i] = macdLine[i] - macdSig[i];

const upMoves = new Array(N).fill(0);
const dnMoves = new Array(N).fill(0);
for (let i = 1; i < N; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) upMoves[i] = diff;
    else dnMoves[i] = -diff;
}
const avgUp = calculateRMA(upMoves, 14);
const avgDn = calculateRMA(dnMoves, 14);
const rsi = new Array(N).fill(50);
for (let i = 14; i < N; i++) {
    const rs = avgDn[i] === 0 ? 100 : avgUp[i] / avgDn[i];
    rsi[i] = 100 - (100 / (1 + rs));
}

const stochK = new Array(N).fill(50);
const stochRaw = new Array(N).fill(50);
for (let i = 28; i < N; i++) {
    let minRsi = 100, maxRsi = 0;
    for (let j = 0; j < 14; j++) {
        const val = rsi[i - j];
        if (val < minRsi) minRsi = val;
        if (val > maxRsi) maxRsi = val;
    }
    stochRaw[i] = maxRsi === minRsi ? 50 : ((rsi[i] - minRsi) / (maxRsi - minRsi)) * 100;
}
const stochKCalc = calculateSMA(stochRaw, 3);
for (let i = 0; i < N; i++) stochK[i] = isNaN(stochKCalc[i]) ? 50 : stochKCalc[i];

// 50 EMA & 200 EMA
const ema50 = calculateEMA(closes, 50);
const ema200 = calculateEMA(closes, 200);

function simulateStrategy(options) {
    const {
        name,
        target_mode, // "fixed_tp1", "fixed_tp2", "partial_tp1_runner", "partial_tp2_runner", "trail_ribbon"
        sl_mode,     // "swing_low", "fixed_atr_1.5", "fixed_atr_2.0"
        sl_atr = 2.0,
        tp1_atr = 1.0,
        tp2_atr = 2.0,
        tp_runner_atr = 3.5,
        session = "London_NY", // 07:00-17:00 UTC
        trend_filter = "none",  // "none", "ema50", "ema200", "ribbon_slope"
        pull_depth = 0.4
    } = options;

    let activeTrades = [];
    let pendingLimit = null;
    let closedTrades = [];

    for (let i = 100; i < N; i++) {
        const bar = bars[i];
        const c = closes[i - 1];
        const curH = highs[i];
        const curL = lows[i];
        const curO = opens[i];
        const curAtr = atr14[i - 1];

        // 1. Manage Active Trades
        for (let t = activeTrades.length - 1; t >= 0; t--) {
            const tr = activeTrades[t];

            if (tr.dir === 1) { // LONG
                // Check Partial TP1
                if (target_mode.startsWith("partial_tp1") && !tr.halfClosed && curH >= tr.tp1) {
                    tr.halfClosed = true;
                    tr.sl = tr.entry + 0.1 * tr.atr; // Move to BE + buffer
                    const profitR = ((tr.tp1 - tr.entry) / tr.risk) * 0.5;
                    closedTrades.push({ dir: "Long", pnl_r: profitR, why: "TP1_BANK", bars: i - tr.bar });
                }
                // Check Partial TP2
                if (target_mode.startsWith("partial_tp2") && !tr.halfClosed && curH >= tr.tp2) {
                    tr.halfClosed = true;
                    tr.sl = tr.entry + 0.1 * tr.atr; // Move to BE + buffer
                    const profitR = ((tr.tp2 - tr.entry) / tr.risk) * 0.5;
                    closedTrades.push({ dir: "Long", pnl_r: profitR, why: "TP2_BANK", bars: i - tr.bar });
                }

                // Check Ribbon Trailing Stop
                if (target_mode === "trail_ribbon") {
                    if (curH >= tr.tp1) {
                        const e5 = emas[4][i];
                        if (e5 > tr.sl && e5 < curL) tr.sl = e5;
                    }
                }

                // Check Stop Loss
                if (curL <= tr.sl) {
                    const exitPx = Math.min(tr.sl, curO);
                    const weight = tr.halfClosed ? 0.5 : 1.0;
                    const r = ((exitPx - tr.entry) / tr.risk) * weight;
                    closedTrades.push({ dir: "Long", pnl_r: r, why: tr.halfClosed ? "BE_RUNNER" : "STOP", bars: i - tr.bar });
                    activeTrades.splice(t, 1);
                }
                // Check Final TP
                else if (curH >= tr.tp_final) {
                    const exitPx = Math.max(tr.tp_final, curO);
                    const weight = tr.halfClosed ? 0.5 : 1.0;
                    const r = ((exitPx - tr.entry) / tr.risk) * weight;
                    closedTrades.push({ dir: "Long", pnl_r: r, why: "TP_FINAL", bars: i - tr.bar });
                    activeTrades.splice(t, 1);
                }
            } else { // SHORT
                // Check Partial TP1
                if (target_mode.startsWith("partial_tp1") && !tr.halfClosed && curL <= tr.tp1) {
                    tr.halfClosed = true;
                    tr.sl = tr.entry - 0.1 * tr.atr;
                    const profitR = ((tr.entry - tr.tp1) / tr.risk) * 0.5;
                    closedTrades.push({ dir: "Short", pnl_r: profitR, why: "TP1_BANK", bars: i - tr.bar });
                }
                // Check Partial TP2
                if (target_mode.startsWith("partial_tp2") && !tr.halfClosed && curL <= tr.tp2) {
                    tr.halfClosed = true;
                    tr.sl = tr.entry - 0.1 * tr.atr;
                    const profitR = ((tr.entry - tr.tp2) / tr.risk) * 0.5;
                    closedTrades.push({ dir: "Short", pnl_r: profitR, why: "TP2_BANK", bars: i - tr.bar });
                }

                // Check Ribbon Trailing Stop
                if (target_mode === "trail_ribbon") {
                    if (curL <= tr.tp1) {
                        const e5 = emas[4][i];
                        if (e5 < tr.sl && e5 > curH) tr.sl = e5;
                    }
                }

                // Check Stop Loss
                if (curH >= tr.sl) {
                    const exitPx = Math.max(tr.sl, curO);
                    const weight = tr.halfClosed ? 0.5 : 1.0;
                    const r = ((tr.entry - exitPx) / tr.risk) * weight;
                    closedTrades.push({ dir: "Short", pnl_r: r, why: tr.halfClosed ? "BE_RUNNER" : "STOP", bars: i - tr.bar });
                    activeTrades.splice(t, 1);
                }
                // Check Final TP
                else if (curL <= tr.tp_final) {
                    const exitPx = Math.min(tr.tp_final, curO);
                    const weight = tr.halfClosed ? 0.5 : 1.0;
                    const r = ((tr.entry - exitPx) / tr.risk) * weight;
                    closedTrades.push({ dir: "Short", pnl_r: r, why: "TP_FINAL", bars: i - tr.bar });
                    activeTrades.splice(t, 1);
                }
            }
        }

        // 2. Manage Pending Limit Order
        if (pendingLimit) {
            let fill = false;
            if (pendingLimit.dir === 1 && curL <= pendingLimit.px) fill = true;
            if (pendingLimit.dir === -1 && curH >= pendingLimit.px) fill = true;

            if (fill) {
                const slDist = pendingLimit.atr * sl_atr;
                let finalTp = 0;
                if (target_mode === "fixed_tp1") finalTp = pendingLimit.atr * tp1_atr;
                else if (target_mode === "fixed_tp2") finalTp = pendingLimit.atr * tp2_atr;
                else finalTp = pendingLimit.atr * tp_runner_atr;

                activeTrades.push({
                    dir: pendingLimit.dir,
                    entry: pendingLimit.px,
                    sl: pendingLimit.dir === 1 ? pendingLimit.px - slDist : pendingLimit.px + slDist,
                    tp1: pendingLimit.dir === 1 ? pendingLimit.px + pendingLimit.atr * tp1_atr : pendingLimit.px - pendingLimit.atr * tp1_atr,
                    tp2: pendingLimit.dir === 1 ? pendingLimit.px + pendingLimit.atr * tp2_atr : pendingLimit.px - pendingLimit.atr * tp2_atr,
                    tp_final: pendingLimit.dir === 1 ? pendingLimit.px + finalTp : pendingLimit.px - finalTp,
                    risk: slDist,
                    atr: pendingLimit.atr,
                    halfClosed: false,
                    bar: i
                });
                pendingLimit = null;
            } else if (i - pendingLimit.bar >= 6) {
                pendingLimit = null;
            }
        }

        // 3. Signals
        const e1 = emas[0][i - 1], e2 = emas[1][i - 1], e3 = emas[2][i - 1], e5 = emas[4][i - 1], e10 = emas[9][i - 1];
        const ribbon_bull = e1 > e2 && e2 > e3 && e3 > emas[3][i - 1] && emas[3][i - 1] > e5 && e5 > e10;
        const ribbon_bear = e1 < e2 && e2 < e3 && e3 < emas[3][i - 1] && emas[3][i - 1] < e5 && e5 < e10;

        const hist_now = macdHist[i - 1];
        const hist_prev = macdHist[i - 2];
        const macd_bull = hist_now > 0 && hist_now >= hist_prev;
        const macd_bear = hist_now < 0 && hist_now <= hist_prev;

        const stoch_cross_up = stochK[i - 1] > stochK[i - 2] && stochK[i - 2] < 35;
        const stoch_cross_dn = stochK[i - 1] < stochK[i - 2] && stochK[i - 2] > 65;
        const setupB_buy = ribbon_bull && lows[i - 1] <= e5 && c > e3 && stoch_cross_up;
        const setupB_sell = ribbon_bear && highs[i - 1] >= e5 && c < e3 && stoch_cross_dn;

        let raw_buy = setupB_buy;
        let raw_sell = setupB_sell;

        // Ribbon Spread Filter
        const spread = Math.abs(e1 - e10) / curAtr;
        if (spread < 0.55) { raw_buy = false; raw_sell = false; }

        // Trend Filter
        if (trend_filter === "ema50") {
            if (c < ema50[i - 1]) raw_buy = false;
            if (c > ema50[i - 1]) raw_sell = false;
        } else if (trend_filter === "ema200") {
            if (c < ema200[i - 1]) raw_buy = false;
            if (c > ema200[i - 1]) raw_sell = false;
        }

        // Session
        const date = new Date(bar.time);
        const hUTC = date.getUTCHours();
        if (session === "London_NY") {
            if (hUTC < 7 || hUTC >= 17) { raw_buy = false; raw_sell = false; }
        } else if (session === "NY_Peak") {
            if (hUTC < 12 || hUTC >= 19) { raw_buy = false; raw_sell = false; }
        }

        // Lockout
        const longActive = activeTrades.some(t => t.dir === 1) || (pendingLimit && pendingLimit.dir === 1);
        const shortActive = activeTrades.some(t => t.dir === -1) || (pendingLimit && pendingLimit.dir === -1);
        if (longActive) raw_sell = false;
        if (shortActive) raw_buy = false;

        const totalWorking = activeTrades.length + (pendingLimit ? 1 : 0);
        if (raw_buy && !shortActive && totalWorking < 1) {
            pendingLimit = { dir: 1, px: c - pull_depth * curAtr, atr: curAtr, bar: i };
        } else if (raw_sell && !longActive && totalWorking < 1) {
            pendingLimit = { dir: -1, px: c + pull_depth * curAtr, atr: curAtr, bar: i };
        }
    }

    const totalTrades = closedTrades.length;
    const wins = closedTrades.filter(t => t.pnl_r > 0.05);
    const losses = closedTrades.filter(t => t.pnl_r < -0.05);
    const beTrades = closedTrades.filter(t => Math.abs(t.pnl_r) <= 0.05);

    const winRate = totalTrades > 0 ? (wins.length / totalTrades) * 100 : 0;
    const totalR = closedTrades.reduce((acc, t) => acc + t.pnl_r, 0);

    const grossProfitR = wins.reduce((acc, t) => acc + t.pnl_r, 0);
    const grossLossR = Math.abs(losses.reduce((acc, t) => acc + t.pnl_r, 0));
    const profitFactor = grossLossR > 0 ? grossProfitR / grossLossR : (grossProfitR > 0 ? 99.9 : 0);

    let peakR = 0, currentCumR = 0, maxDDR = 0;
    for (const t of closedTrades) {
        currentCumR += t.pnl_r;
        if (currentCumR > peakR) peakR = currentCumR;
        const dd = peakR - currentCumR;
        if (dd > maxDDR) maxDDR = dd;
    }

    return {
        name,
        trades: totalTrades,
        wins: wins.length,
        losses: losses.length,
        be: beTrades.length,
        winRate: winRate.toFixed(1) + "%",
        totalR: (totalR >= 0 ? "+" : "") + totalR.toFixed(2) + "R",
        profitFactor: profitFactor.toFixed(2),
        maxDD: maxDDR.toFixed(2) + "R"
    };
}

const variations = [
    // 1. Partial TP variations (Bank half profit, let runner fly)
    {
        name: "Partial TP1 (50% @ 1.0x ATR, BE Move, Runner to 3.0x ATR)",
        target_mode: "partial_tp1_runner", sl_atr: 1.5, tp1_atr: 1.0, tp_runner_atr: 3.0, session: "London_NY"
    },
    {
        name: "Partial TP1 (50% @ 1.0x ATR, BE Move, Runner to 3.5x ATR) + 200 EMA",
        target_mode: "partial_tp1_runner", sl_atr: 1.5, tp1_atr: 1.0, tp_runner_atr: 3.5, session: "London_NY", trend_filter: "ema200"
    },
    {
        name: "Partial TP2 (50% @ 1.5x ATR, BE Move, Runner to 3.5x ATR)",
        target_mode: "partial_tp2_runner", sl_atr: 1.5, tp2_atr: 1.5, tp_runner_atr: 3.5, session: "London_NY"
    },
    {
        name: "Partial TP2 (50% @ 1.5x ATR, BE Move, Runner to 3.5x ATR) + 200 EMA",
        target_mode: "partial_tp2_runner", sl_atr: 1.5, tp2_atr: 1.5, tp_runner_atr: 3.5, session: "London_NY", trend_filter: "ema200"
    },
    {
        name: "Fixed Scalp TP1 (100% Target @ 1.2x ATR | Tight SL 1.0x ATR)",
        target_mode: "fixed_tp1", sl_atr: 1.0, tp1_atr: 1.2, session: "London_NY"
    },
    {
        name: "Fixed Scalp TP2 (100% Target @ 1.5x ATR | SL 1.2x ATR)",
        target_mode: "fixed_tp2", sl_atr: 1.2, tp2_atr: 1.5, session: "London_NY"
    },
    {
        name: "NY Session Peak (12:00-19:00 UTC) | Partial TP1 (50% @ 1.0x ATR)",
        target_mode: "partial_tp1_runner", sl_atr: 1.5, tp1_atr: 1.0, tp_runner_atr: 3.0, session: "NY_Peak"
    },
    {
        name: "NY Session Peak (12:00-19:00 UTC) | Partial TP2 (50% @ 1.5x ATR) + 50 EMA",
        target_mode: "partial_tp2_runner", sl_atr: 1.5, tp2_atr: 1.5, tp_runner_atr: 3.5, session: "NY_Peak", trend_filter: "ema50"
    }
];

const results = variations.map(simulateStrategy);
console.log("\n==========================================================================================================");
console.log("                  SCALED PARTIAL PROFIT & HIGH-WIN-RATE VARIATIONS");
console.log("==========================================================================================================");
console.table(results);
