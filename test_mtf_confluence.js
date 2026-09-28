const fs = require('fs');

const rawData = fs.readFileSync('gold_m5_data.json', 'utf8');
const bars = JSON.parse(rawData);
const N = bars.length;

function calculateEMA(values, period) {
    const ema = new Array(values.length).fill(NaN);
    const k = 2 / (period + 1);
    let sum = 0;
    let count = 0;
    for (let i = 0; i < values.length; i++) {
        if (!isNaN(values[i])) {
            sum += values[i];
            count++;
            if (count === period) {
                ema[i] = sum / period;
                break;
            }
        }
    }
    const startIdx = values.findIndex((v, idx) => !isNaN(ema[idx]));
    for (let i = startIdx + 1; i < values.length; i++) {
        ema[i] = values[i] * k + ema[i - 1] * (1 - k);
    }
    return ema;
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

// 1. Calculate M5 indicators
const closes = bars.map(b => b.close);
const highs = bars.map(b => b.high);
const lows = bars.map(b => b.low);
const opens = bars.map(b => b.open);

const tr = new Array(N).fill(0);
for (let i = 1; i < N; i++) {
    const hl = highs[i] - lows[i];
    const hc = Math.abs(highs[i] - closes[i - 1]);
    const lc = Math.abs(lows[i] - closes[i - 1]);
    tr[i] = Math.max(hl, hc, lc);
}
const atr14 = calculateRMA(tr, 14);

const m5_emas = [];
for (let step = 0; step < 10; step++) {
    m5_emas.push(calculateEMA(closes, 20 + 4 * step));
}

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

// 2. Build 15m and 1h bars
const m15_bars = [];
const h1_bars = [];

let curM15 = null;
let curH1 = null;

const barToM15Idx = new Array(N).fill(-1);
const barToH1Idx = new Array(N).fill(-1);

for (let i = 0; i < N; i++) {
    const t = bars[i].time;
    const date = new Date(t);
    const m = date.getUTCMinutes();
    const isNewM15 = (m % 15 === 0);
    const isNewH1 = (m === 0);

    // M15 aggregation
    if (isNewM15 || !curM15) {
        if (curM15) m15_bars.push(curM15);
        curM15 = { open: bars[i].open, high: bars[i].high, low: bars[i].low, close: bars[i].close, time: t };
    } else {
        curM15.high = Math.max(curM15.high, bars[i].high);
        curM15.low = Math.min(curM15.low, bars[i].low);
        curM15.close = bars[i].close;
    }
    barToM15Idx[i] = m15_bars.length;

    // H1 aggregation
    if (isNewH1 || !curH1) {
        if (curH1) h1_bars.push(curH1);
        curH1 = { open: bars[i].open, high: bars[i].high, low: bars[i].low, close: bars[i].close, time: t };
    } else {
        curH1.high = Math.max(curH1.high, bars[i].high);
        curH1.low = Math.min(curH1.low, bars[i].low);
        curH1.close = bars[i].close;
    }
    barToH1Idx[i] = h1_bars.length;
}
if (curM15) m15_bars.push(curM15);
if (curH1) h1_bars.push(curH1);

// Calculate M15 and H1 EMA Ribbons
const m15_closes = m15_bars.map(b => b.close);
const m15_e1 = calculateEMA(m15_closes, 20);
const m15_e5 = calculateEMA(m15_closes, 36);
const m15_e10 = calculateEMA(m15_closes, 56);

const h1_closes = h1_bars.map(b => b.close);
const h1_e1 = calculateEMA(h1_closes, 20);
const h1_e5 = calculateEMA(h1_closes, 36);
const h1_e10 = calculateEMA(h1_closes, 56);

function getM15Bias(barIdx) {
    const idx = barToM15Idx[barIdx] - 1; // Last completed M15 bar
    if (idx < 20 || idx >= m15_e10.length) return 0;
    if (m15_e1[idx] > m15_e5[idx] && m15_e5[idx] > m15_e10[idx]) return 1;
    if (m15_e1[idx] < m15_e5[idx] && m15_e5[idx] < m15_e10[idx]) return -1;
    return 0;
}

function getH1Bias(barIdx) {
    const idx = barToH1Idx[barIdx] - 1; // Last completed H1 bar
    if (idx < 20 || idx >= h1_e10.length) return 0;
    if (h1_e1[idx] > h1_e5[idx] && h1_e5[idx] > h1_e10[idx]) return 1;
    if (h1_e1[idx] < h1_e5[idx] && h1_e5[idx] < h1_e10[idx]) return -1;
    return 0;
}

console.log(`Aggregated ${m15_bars.length} M15 bars and ${h1_bars.length} H1 bars for MTF confluence testing.`);

// --- Backtest Runner with MTF Filters ---
function testMTFStrategy(cfg) {
    const {
        name,
        mtf_mode = "none", // "none", "m15_only", "h1_only", "both_m15_h1"
        sl_atr = 1.5,
        tp_atr = 2.5,
        be_at_r = 1.0,
        use_partial_tp = true
    } = cfg;

    let activeTrades = [];
    let pendingLimit = null;
    let closedTrades = [];

    for (let i = 200; i < N; i++) {
        const bar = bars[i];
        const c = closes[i - 1];
        const curH = highs[i], curL = lows[i], curO = opens[i];
        const curAtr = atr14[i - 1];

        // 1. Manage Active Trades
        for (let t = activeTrades.length - 1; t >= 0; t--) {
            const tr = activeTrades[t];

            if (tr.dir === 1) { // LONG
                const profitR = (curH - tr.entry) / tr.risk;
                if (use_partial_tp && !tr.halfClosed && profitR >= 1.0) {
                    tr.halfClosed = true;
                    tr.sl = tr.entry + 0.1 * tr.atr; // BE
                    closedTrades.push({ dir: "Long", pnl_r: 0.5, why: "TP1_BANK", bars: i - tr.bar });
                } else if (be_at_r > 0 && !tr.beActive && profitR >= be_at_r) {
                    tr.beActive = true;
                    tr.sl = tr.entry + 0.1 * tr.atr;
                }

                if (curL <= tr.sl) {
                    const exitPx = Math.min(tr.sl, curO);
                    const weight = tr.halfClosed ? 0.5 : 1.0;
                    const r = ((exitPx - tr.entry) / tr.risk) * weight;
                    closedTrades.push({ dir: "Long", pnl_r: r, why: tr.halfClosed ? "BE_RUNNER" : "STOP", bars: i - tr.bar });
                    activeTrades.splice(t, 1);
                } else if (curH >= tr.tp) {
                    const exitPx = Math.max(tr.tp, curO);
                    const weight = tr.halfClosed ? 0.5 : 1.0;
                    const r = ((exitPx - tr.entry) / tr.risk) * weight;
                    closedTrades.push({ dir: "Long", pnl_r: r, why: "TP", bars: i - tr.bar });
                    activeTrades.splice(t, 1);
                }
            } else { // SHORT
                const profitR = (tr.entry - curL) / tr.risk;
                if (use_partial_tp && !tr.halfClosed && profitR >= 1.0) {
                    tr.halfClosed = true;
                    tr.sl = tr.entry - 0.1 * tr.atr; // BE
                    closedTrades.push({ dir: "Short", pnl_r: 0.5, why: "TP1_BANK", bars: i - tr.bar });
                } else if (be_at_r > 0 && !tr.beActive && profitR >= be_at_r) {
                    tr.beActive = true;
                    tr.sl = tr.entry - 0.1 * tr.atr;
                }

                if (curH >= tr.sl) {
                    const exitPx = Math.max(tr.sl, curO);
                    const weight = tr.halfClosed ? 0.5 : 1.0;
                    const r = ((tr.entry - exitPx) / tr.risk) * weight;
                    closedTrades.push({ dir: "Short", pnl_r: r, why: tr.halfClosed ? "BE_RUNNER" : "STOP", bars: i - tr.bar });
                    activeTrades.splice(t, 1);
                } else if (curL <= tr.tp) {
                    const exitPx = Math.min(tr.tp, curO);
                    const weight = tr.halfClosed ? 0.5 : 1.0;
                    const r = ((tr.entry - exitPx) / tr.risk) * weight;
                    closedTrades.push({ dir: "Short", pnl_r: r, why: "TP", bars: i - tr.bar });
                    activeTrades.splice(t, 1);
                }
            }
        }

        // 2. Manage Pending Limit
        if (pendingLimit) {
            let fill = false;
            if (pendingLimit.dir === 1 && curL <= pendingLimit.px) fill = true;
            if (pendingLimit.dir === -1 && curH >= pendingLimit.px) fill = true;

            if (fill) {
                const slDist = pendingLimit.atr * sl_atr;
                const tpDist = pendingLimit.atr * tp_atr;
                activeTrades.push({
                    dir: pendingLimit.dir,
                    entry: pendingLimit.px,
                    sl: pendingLimit.dir === 1 ? pendingLimit.px - slDist : pendingLimit.px + slDist,
                    tp: pendingLimit.dir === 1 ? pendingLimit.px + tpDist : pendingLimit.px - tpDist,
                    risk: slDist,
                    atr: pendingLimit.atr,
                    beActive: false,
                    halfClosed: false,
                    bar: i
                });
                pendingLimit = null;
            } else if (i - pendingLimit.bar >= 6) {
                pendingLimit = null;
            }
        }

        // 3. Signals
        const e1 = m5_emas[0][i - 1], e2 = m5_emas[1][i - 1], e3 = m5_emas[2][i - 1], e5 = m5_emas[4][i - 1], e10 = m5_emas[9][i - 1];
        const ribbon_bull = e1 > e2 && e2 > e3 && e3 > m5_emas[3][i - 1] && m5_emas[3][i - 1] > e5 && e5 > e10;
        const ribbon_bear = e1 < e2 && e2 < e3 && e3 < m5_emas[3][i - 1] && m5_emas[3][i - 1] < e5 && e5 < e10;

        const stoch_cross_up = stochK[i - 1] > stochK[i - 2] && stochK[i - 2] < 35;
        const stoch_cross_dn = stochK[i - 1] < stochK[i - 2] && stochK[i - 2] > 65;
        const setupB_buy = ribbon_bull && lows[i - 1] <= e5 && c > e3 && stoch_cross_up;
        const setupB_sell = ribbon_bear && highs[i - 1] >= e5 && c < e3 && stoch_cross_dn;

        let raw_buy = setupB_buy;
        let raw_sell = setupB_sell;

        // Ribbon Spread
        const spread = Math.abs(e1 - e10) / curAtr;
        if (spread < 0.55) { raw_buy = false; raw_sell = false; }

        // Session (London + NY: 07:00 to 19:00 UTC)
        const date = new Date(bar.time);
        const hUTC = date.getUTCHours();
        if (hUTC < 7 || hUTC >= 19) { raw_buy = false; raw_sell = false; }

        // MTF Confluence Check
        if (mtf_mode === "m15_only") {
            const m15Bias = getM15Bias(i);
            if (raw_buy && m15Bias !== 1) raw_buy = false;
            if (raw_sell && m15Bias !== -1) raw_sell = false;
        } else if (mtf_mode === "h1_only") {
            const h1Bias = getH1Bias(i);
            if (raw_buy && h1Bias !== 1) raw_buy = false;
            if (raw_sell && h1Bias !== -1) raw_sell = false;
        } else if (mtf_mode === "both_m15_h1") {
            const m15Bias = getM15Bias(i);
            const h1Bias = getH1Bias(i);
            if (raw_buy && (m15Bias !== 1 || h1Bias !== 1)) raw_buy = false;
            if (raw_sell && (m15Bias !== -1 || h1Bias !== -1)) raw_sell = false;
        }

        // Lockout
        const longActive = activeTrades.some(t => t.dir === 1) || (pendingLimit && pendingLimit.dir === 1);
        const shortActive = activeTrades.some(t => t.dir === -1) || (pendingLimit && pendingLimit.dir === -1);
        if (longActive) raw_sell = false;
        if (shortActive) raw_buy = false;

        const totalWorking = activeTrades.length + (pendingLimit ? 1 : 0);
        if (raw_buy && !shortActive && totalWorking < 1) {
            pendingLimit = { dir: 1, px: c - 0.4 * curAtr, atr: curAtr, bar: i };
        } else if (raw_sell && !longActive && totalWorking < 1) {
            pendingLimit = { dir: -1, px: c + 0.4 * curAtr, atr: curAtr, bar: i };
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

const mtfScenarios = [
    { name: "1. No MTF Filter (M5 Only) | Partial TP1 (50% @ 1.0R)", mtf_mode: "none", sl_atr: 1.5, tp_atr: 2.5, use_partial_tp: true },
    { name: "2. M15 Trend Confluence | Partial TP1 (50% @ 1.0R)", mtf_mode: "m15_only", sl_atr: 1.5, tp_atr: 2.5, use_partial_tp: true },
    { name: "3. H1 Trend Confluence | Partial TP1 (50% @ 1.0R)", mtf_mode: "h1_only", sl_atr: 1.5, tp_atr: 2.5, use_partial_tp: true },
    { name: "4. Dual Stacked (M15 + H1 Alignment) | Partial TP1 (50% @ 1.0R)", mtf_mode: "both_m15_h1", sl_atr: 1.5, tp_atr: 2.5, use_partial_tp: true },

    { name: "5. Dual Stacked (M15 + H1 Alignment) | SL 1.5x / TP 3.0x (1:2 R:R) No BE", mtf_mode: "both_m15_h1", sl_atr: 1.5, tp_atr: 3.0, use_partial_tp: false, be_at_r: 0 },
    { name: "6. Dual Stacked (M15 + H1 Alignment) | SL 1.2x / TP 2.4x (1:2 R:R) No BE", mtf_mode: "both_m15_h1", sl_atr: 1.2, tp_atr: 2.4, use_partial_tp: false, be_at_r: 0 },
    { name: "7. Dual Stacked (M15 + H1 Alignment) | SL 1.5x / TP 2.5x | BE @ 1.2R", mtf_mode: "both_m15_h1", sl_atr: 1.5, tp_atr: 2.5, use_partial_tp: false, be_at_r: 1.2 },
    { name: "8. Dual Stacked (M15 + H1 Alignment) | SL 1.2x / TP 2.0x | BE @ 1.0R", mtf_mode: "both_m15_h1", sl_atr: 1.2, tp_atr: 2.0, use_partial_tp: false, be_at_r: 1.0 }
];

const results = mtfScenarios.map(testMTFStrategy);
console.log("\n==========================================================================================================");
console.log("             MULTI-TIMEFRAME (M15 / H1) CONFLUENCE & DUAL-STACKED SCENARIOS");
console.log("==========================================================================================================");
console.table(results);
