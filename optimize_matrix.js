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

const bbBasis = calculateSMA(closes, 20);
const bbUpper = new Array(N).fill(0);
const bbLower = new Array(N).fill(0);
for (let i = 19; i < N; i++) {
    let sumSq = 0;
    for (let j = 0; j < 20; j++) sumSq += Math.pow(closes[i - j] - bbBasis[i], 2);
    const stdev = Math.sqrt(sumSq / 20);
    bbUpper[i] = bbBasis[i] + 2.0 * stdev;
    bbLower[i] = bbBasis[i] - 2.0 * stdev;
}

const ema200 = calculateEMA(closes, 200);

// --- Advanced Multi-Scenario Optimizer ---
function runTest(cfg) {
    const {
        name,
        setups = "AB", // "A", "B", "AB", "ABC"
        sl_atr = 1.5,   // Stop loss multiplier (1.0, 1.2, 1.5, 2.0)
        tp_atr = 3.0,   // Take profit multiplier (1.5, 2.0, 2.5, 3.0, 4.0)
        be_at_r = 1.0,  // Move BE when +N.R profit reached (0 = disabled, 0.7, 1.0, 1.5)
        be_offset_r = 0.05, // Small buffer above entry
        session_window = "London_NY", // "24H", "No_Asian" (08:00-22:00), "London_NY" (07:00-17:00), "NY_Only" (12:00-20:00)
        macro_trend = false, // Must align with 200 EMA
        entry_mode = "limit", // "limit" (0.4 / 0.7) or "market"
        pull_depth = 0.4
    } = cfg;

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
                const profitR = (curH - tr.entry) / tr.risk;
                if (be_at_r > 0 && !tr.beActive && profitR >= be_at_r) {
                    tr.beActive = true;
                    tr.sl = tr.entry + tr.risk * be_offset_r;
                }

                if (curL <= tr.sl) {
                    const exitPx = Math.min(tr.sl, curO);
                    const r = (exitPx - tr.entry) / tr.risk;
                    closedTrades.push({ dir: "Long", pnl_r: r, why: tr.beActive ? "BE" : "STOP", bars: i - tr.bar });
                    activeTrades.splice(t, 1);
                } else if (curH >= tr.tp) {
                    const exitPx = Math.max(tr.tp, curO);
                    const r = (exitPx - tr.entry) / tr.risk;
                    closedTrades.push({ dir: "Long", pnl_r: r, why: "TP", bars: i - tr.bar });
                    activeTrades.splice(t, 1);
                }
            } else { // SHORT
                const profitR = (tr.entry - curL) / tr.risk;
                if (be_at_r > 0 && !tr.beActive && profitR >= be_at_r) {
                    tr.beActive = true;
                    tr.sl = tr.entry - tr.risk * be_offset_r;
                }

                if (curH >= tr.sl) {
                    const exitPx = Math.max(tr.sl, curO);
                    const r = (tr.entry - exitPx) / tr.risk;
                    closedTrades.push({ dir: "Short", pnl_r: r, why: tr.beActive ? "BE" : "STOP", bars: i - tr.bar });
                    activeTrades.splice(t, 1);
                } else if (curL <= tr.tp) {
                    const exitPx = Math.min(tr.tp, curO);
                    const r = (tr.entry - exitPx) / tr.risk;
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
                    beActive: false,
                    bar: i
                });
                pendingLimit = null;
            } else if (i - pendingLimit.bar >= 6) {
                pendingLimit = null;
            }
        }

        // 3. Signal Generation
        const e1 = emas[0][i - 1], e2 = emas[1][i - 1], e3 = emas[2][i - 1], e5 = emas[4][i - 1], e10 = emas[9][i - 1];
        const ribbon_bull = e1 > e2 && e2 > e3 && e3 > emas[3][i - 1] && emas[3][i - 1] > e5 && e5 > e10;
        const ribbon_bear = e1 < e2 && e2 < e3 && e3 < emas[3][i - 1] && emas[3][i - 1] < e5 && e5 < e10;

        const hist_now = macdHist[i - 1];
        const hist_prev = macdHist[i - 2];
        const macd_bull = hist_now > 0 && hist_now >= hist_prev;
        const macd_bear = hist_now < 0 && hist_now <= hist_prev;

        const prev_c = closes[i - 2], prev_e1 = emas[0][i - 2];
        const ribbon_cross_up = (prev_c <= prev_e1 && c > e1) || (emas[0][i - 2] <= emas[1][i - 2] && e1 > e2);
        const ribbon_cross_dn = (prev_c >= prev_e1 && c < e1) || (emas[0][i - 2] >= emas[1][i - 2] && e1 < e2);

        const setupA_buy = setups.includes("A") && ribbon_bull && macd_bull && ribbon_cross_up;
        const setupA_sell = setups.includes("A") && ribbon_bear && macd_bear && ribbon_cross_dn;

        const stoch_cross_up = stochK[i - 1] > stochK[i - 2] && stochK[i - 2] < 35;
        const stoch_cross_dn = stochK[i - 1] < stochK[i - 2] && stochK[i - 2] > 65;
        const setupB_buy = setups.includes("B") && ribbon_bull && lows[i - 1] <= e5 && c > e3 && stoch_cross_up;
        const setupB_sell = setups.includes("B") && ribbon_bear && highs[i - 1] >= e5 && c < e3 && stoch_cross_dn;

        const bb_break_bull = highs[i - 1] > bbUpper[i - 1] && c > bbUpper[i - 1];
        const bb_break_bear = lows[i - 1] < bbLower[i - 1] && c < bbLower[i - 1];
        const setupC_buy = setups.includes("C") && bb_break_bull && c > e1 && macd_bull;
        const setupC_sell = setups.includes("C") && bb_break_bear && c < e1 && macd_bear;

        let raw_buy = setupA_buy || setupB_buy || setupC_buy;
        let raw_sell = setupA_sell || setupB_sell || setupC_sell;

        // Ribbon Spread Filter
        const spread = Math.abs(e1 - e10) / curAtr;
        if (spread < 0.55) { raw_buy = false; raw_sell = false; }

        // Macro Trend Filter
        if (macro_trend) {
            if (c < ema200[i - 1]) raw_buy = false;
            if (c > ema200[i - 1]) raw_sell = false;
        }

        // Session Filter
        const date = new Date(bar.time);
        const hUTC = date.getUTCHours();
        if (session_window === "No_Asian") {
            if (hUTC >= 22 || hUTC < 8) { raw_buy = false; raw_sell = false; }
        } else if (session_window === "London_NY") {
            // High volume peak: 07:00 to 17:00 UTC (12:30 to 22:30 IST)
            if (hUTC < 7 || hUTC >= 17) { raw_buy = false; raw_sell = false; }
        } else if (session_window === "NY_Only") {
            // New York session peak: 12:00 to 20:00 UTC
            if (hUTC < 12 || hUTC >= 20) { raw_buy = false; raw_sell = false; }
        }

        // Lockout
        const longActive = activeTrades.some(t => t.dir === 1) || (pendingLimit && pendingLimit.dir === 1);
        const shortActive = activeTrades.some(t => t.dir === -1) || (pendingLimit && pendingLimit.dir === -1);

        if (longActive) raw_sell = false;
        if (shortActive) raw_buy = false;

        const totalWorking = activeTrades.length + (pendingLimit ? 1 : 0);
        const canEnterBuy = raw_buy && !shortActive && (totalWorking < 1);
        const canEnterSell = raw_sell && !longActive && (totalWorking < 1);

        if (canEnterBuy) {
            if (entry_mode === "market") {
                const slDist = curAtr * sl_atr;
                const tpDist = curAtr * tp_atr;
                activeTrades.push({
                    dir: 1, entry: curO, sl: curO - slDist, tp: curO + tpDist, risk: slDist, beActive: false, bar: i
                });
            } else {
                pendingLimit = { dir: 1, px: c - pull_depth * curAtr, atr: curAtr, bar: i };
            }
        } else if (canEnterSell) {
            if (entry_mode === "market") {
                const slDist = curAtr * sl_atr;
                const tpDist = curAtr * tp_atr;
                activeTrades.push({
                    dir: -1, entry: curO, sl: curO + slDist, tp: curO - tpDist, risk: slDist, beActive: false, bar: i
                });
            } else {
                pendingLimit = { dir: -1, px: c + pull_depth * curAtr, atr: curAtr, bar: i };
            }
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

// Test Matrix:
const testConfigs = [
    // 1. Test Different Risk:Reward Ratios
    { name: "SL 1.5x / TP 3.0x (1:2 R:R) | BE @ 1.0R | No Asian", sl_atr: 1.5, tp_atr: 3.0, be_at_r: 1.0, session_window: "No_Asian" },
    { name: "SL 1.2x / TP 2.4x (1:2 R:R) | BE @ 1.0R | No Asian", sl_atr: 1.2, tp_atr: 2.4, be_at_r: 1.0, session_window: "No_Asian" },
    { name: "SL 1.0x / TP 2.0x (1:2 R:R) | BE @ 1.0R | No Asian", sl_atr: 1.0, tp_atr: 2.0, be_at_r: 1.0, session_window: "No_Asian" },
    { name: "SL 1.5x / TP 2.25x (1:1.5 R:R) | BE @ 1.0R | No Asian", sl_atr: 1.5, tp_atr: 2.25, be_at_r: 1.0, session_window: "No_Asian" },
    { name: "SL 1.2x / TP 1.8x (1:1.5 R:R) | BE @ 0.8R | No Asian", sl_atr: 1.2, tp_atr: 1.8, be_at_r: 0.8, session_window: "No_Asian" },

    // 2. Test High-Volume Sessions (London + NY overlap 07:00-17:00 UTC)
    { name: "London+NY Peak (07-17 UTC) | SL 1.2x / TP 2.4x | BE @ 1.0R", sl_atr: 1.2, tp_atr: 2.4, be_at_r: 1.0, session_window: "London_NY" },
    { name: "London+NY Peak (07-17 UTC) | SL 1.5x / TP 3.0x | BE @ 1.2R", sl_atr: 1.5, tp_atr: 3.0, be_at_r: 1.2, session_window: "London_NY" },
    { name: "London+NY Peak (07-17 UTC) | SL 1.2x / TP 2.4x | No BE", sl_atr: 1.2, tp_atr: 2.4, be_at_r: 0, session_window: "London_NY" },
    { name: "London+NY Peak (07-17 UTC) | SL 1.5x / TP 3.0x | No BE", sl_atr: 1.5, tp_atr: 3.0, be_at_r: 0, session_window: "London_NY" },

    // 3. Test Macro Trend 200 EMA Confluence
    { name: "London+NY + 200 EMA Filter | SL 1.2x / TP 2.4x | BE @ 1.0R", sl_atr: 1.2, tp_atr: 2.4, be_at_r: 1.0, session_window: "London_NY", macro_trend: true },
    { name: "London+NY + 200 EMA Filter | SL 1.5x / TP 3.0x | BE @ 1.2R", sl_atr: 1.5, tp_atr: 3.0, be_at_r: 1.2, session_window: "London_NY", macro_trend: true },
    { name: "London+NY + 200 EMA Filter | SL 1.2x / TP 2.4x | No BE", sl_atr: 1.2, tp_atr: 2.4, be_at_r: 0, session_window: "London_NY", macro_trend: true },
    { name: "London+NY + 200 EMA Filter | SL 1.5x / TP 3.0x | No BE", sl_atr: 1.5, tp_atr: 3.0, be_at_r: 0, session_window: "London_NY", macro_trend: true },

    // 4. Test Setup A alone vs Setup B alone
    { name: "Setup A Only (Trend Reclaim) | London+NY | SL 1.5x / TP 3.0x", setups: "A", sl_atr: 1.5, tp_atr: 3.0, be_at_r: 0, session_window: "London_NY" },
    { name: "Setup B Only (Pullback Dip) | London+NY | SL 1.5x / TP 3.0x", setups: "B", sl_atr: 1.5, tp_atr: 3.0, be_at_r: 0, session_window: "London_NY" },
    { name: "Setup B Only (Pullback Dip) | London+NY | SL 1.2x / TP 2.4x", setups: "B", sl_atr: 1.2, tp_atr: 2.4, be_at_r: 0, session_window: "London_NY" },

    // 5. Test Market Order vs Limit Order
    { name: "Market Entry | London+NY + 200 EMA | SL 1.2x / TP 2.4x | No BE", sl_atr: 1.2, tp_atr: 2.4, be_at_r: 0, session_window: "London_NY", macro_trend: true, entry_mode: "market" },
    { name: "Fast Pullback Limit (0.3x ATR) | London+NY + 200 EMA | SL 1.2x / TP 2.4x", sl_atr: 1.2, tp_atr: 2.4, be_at_r: 0, session_window: "London_NY", macro_trend: true, pull_depth: 0.3 }
];

const results = testConfigs.map(runTest);
console.log("\n==========================================================================================================");
console.log("                  ADVANCED OPTIMIZATION MATRIX: GOLD (XAUUSD M5) - 60 DAYS");
console.log("==========================================================================================================");
console.table(results);
