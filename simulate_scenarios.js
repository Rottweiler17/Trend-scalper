const fs = require('fs');

// Load Gold M5 data
const rawData = fs.readFileSync('gold_m5_data.json', 'utf8');
const bars = JSON.parse(rawData);
console.log(`Loaded ${bars.length} M5 bars for Gold backtesting.`);

// --- Technical Indicator Calculations ---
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

// True Range & ATR(14)
const tr = new Array(N).fill(0);
for (let i = 1; i < N; i++) {
    const hl = highs[i] - lows[i];
    const hc = Math.abs(highs[i] - closes[i - 1]);
    const lc = Math.abs(lows[i] - closes[i - 1]);
    tr[i] = Math.max(hl, hc, lc);
}
const atr14 = calculateRMA(tr, 14);
const atrSma50 = calculateSMA(atr14, 50);

// 10 EMA Ribbon
const ema_start = 20, ema_step = 4;
const emas = [];
for (let step = 0; step < 10; step++) {
    emas.push(calculateEMA(closes, ema_start + ema_step * step));
}

// MACD (12, 26, 9)
const ema12 = calculateEMA(closes, 12);
const ema26 = calculateEMA(closes, 26);
const macdLine = new Array(N).fill(0);
for (let i = 0; i < N; i++) macdLine[i] = ema12[i] - ema26[i];
const macdSig = calculateEMA(macdLine, 9);
const macdHist = new Array(N).fill(0);
for (let i = 0; i < N; i++) macdHist[i] = macdLine[i] - macdSig[i];

// RSI(14) & Stoch RSI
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

// Bollinger Bands (20, 2.0)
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

// 200 EMA (Macro Trend Baseline)
const ema200 = calculateEMA(closes, 200);

console.log("Technical indicators calculated successfully. Starting Scenario Engine...");

// --- Simulation Function ---
function runSimulation(config) {
    const {
        name,
        en_A = true,
        en_B = true,
        en_C = true,
        block_opposite = true,
        max_same_dir_trades = 1,
        use_be = true,
        be_trigger = "TP1", // "TP1", "TP2", "R1"
        be_offset = 0.20,   // $0.20 buffer
        use_session_filter = true, // Block Asian 22:00-08:00 UTC
        use_ribbon_filter = true,  // Ribbon spread >= 0.55
        use_macro_filter = false,  // With 200 EMA trend filter
        use_partial_tp = false,    // Close 50% at TP1, runner to TP4
        use_trailing_stop = false, // Trail SL along ribbon E5
        pull_depth = 0.7,
        entry_mode = "limit" // "limit" or "market"
    } = config;

    let activeTrades = []; // { dir: 1|-1, entry: float, sl: float, tp1: float, tp2: float, tp4: float, risk: float, beActive: false, bar: int, halfClosed: false }
    let pendingLimit = null; // { dir: 1|-1, px: float, atr: float, bar: int }

    let closedTrades = [];
    let cooldownUntil = 0;

    for (let i = 100; i < N; i++) {
        const bar = bars[i];
        const prevBar = bars[i - 1];
        const c = closes[i - 1]; // using closed bar [i-1] for signals
        const o = opens[i - 1];
        const h = highs[i - 1];
        const l = lows[i - 1];
        const curH = highs[i];
        const curL = lows[i];
        const curO = opens[i];
        const curC = closes[i];
        const curAtr = atr14[i - 1];

        // 1. Manage Active Trades (Exits & Stops)
        for (let t = activeTrades.length - 1; t >= 0; t--) {
            const tr = activeTrades[t];

            if (tr.dir === 1) { // LONG
                // Check TP hits
                if (curH >= tr.tp1) {
                    if (use_be && !tr.beActive && (be_trigger === "TP1" || be_trigger === "R1")) {
                        tr.beActive = true;
                        tr.sl = tr.entry + be_offset;
                    }
                    if (use_partial_tp && !tr.halfClosed) {
                        tr.halfClosed = true;
                        // Bank 0.5R profit on half position
                        closedTrades.push({
                            dir: "Long",
                            entry: tr.entry,
                            exit: tr.tp1,
                            pnl_r: (tr.tp1 - tr.entry) / tr.risk * 0.5,
                            why: "TP1_HALF",
                            bars: i - tr.bar
                        });
                    }
                }
                if (curH >= tr.tp2) {
                    if (use_be && !tr.beActive && be_trigger === "TP2") {
                        tr.beActive = true;
                        tr.sl = tr.entry + be_offset;
                    }
                }
                // Optional Ribbon Trailing Stop
                if (use_trailing_stop && tr.beActive) {
                    const e5 = emas[4][i];
                    if (e5 > tr.sl && e5 < curL) tr.sl = e5;
                }

                // Stop Hit or TP4 Hit
                if (curL <= tr.sl) {
                    const exitPx = Math.min(tr.sl, curO);
                    const weight = tr.halfClosed ? 0.5 : 1.0;
                    const r = ((exitPx - tr.entry) / tr.risk) * weight;
                    closedTrades.push({
                        dir: "Long",
                        entry: tr.entry,
                        exit: exitPx,
                        pnl_r: r,
                        why: tr.beActive ? "BE" : "STOP",
                        bars: i - tr.bar
                    });
                    activeTrades.splice(t, 1);
                } else if (curH >= tr.tp4) {
                    const exitPx = Math.max(tr.tp4, curO);
                    const weight = tr.halfClosed ? 0.5 : 1.0;
                    const r = ((exitPx - tr.entry) / tr.risk) * weight;
                    closedTrades.push({
                        dir: "Long",
                        entry: tr.entry,
                        exit: exitPx,
                        pnl_r: r,
                        why: "TP4",
                        bars: i - tr.bar
                    });
                    activeTrades.splice(t, 1);
                }
            } else { // SHORT
                if (curL <= tr.tp1) {
                    if (use_be && !tr.beActive && (be_trigger === "TP1" || be_trigger === "R1")) {
                        tr.beActive = true;
                        tr.sl = tr.entry - be_offset;
                    }
                    if (use_partial_tp && !tr.halfClosed) {
                        tr.halfClosed = true;
                        closedTrades.push({
                            dir: "Short",
                            entry: tr.entry,
                            exit: tr.tp1,
                            pnl_r: (tr.entry - tr.tp1) / tr.risk * 0.5,
                            why: "TP1_HALF",
                            bars: i - tr.bar
                        });
                    }
                }
                if (curL <= tr.tp2) {
                    if (use_be && !tr.beActive && be_trigger === "TP2") {
                        tr.beActive = true;
                        tr.sl = tr.entry - be_offset;
                    }
                }
                if (use_trailing_stop && tr.beActive) {
                    const e5 = emas[4][i];
                    if (e5 < tr.sl && e5 > curH) tr.sl = e5;
                }

                if (curH >= tr.sl) {
                    const exitPx = Math.max(tr.sl, curO);
                    const weight = tr.halfClosed ? 0.5 : 1.0;
                    const r = ((tr.entry - exitPx) / tr.risk) * weight;
                    closedTrades.push({
                        dir: "Short",
                        entry: tr.entry,
                        exit: exitPx,
                        pnl_r: r,
                        why: tr.beActive ? "BE" : "STOP",
                        bars: i - tr.bar
                    });
                    activeTrades.splice(t, 1);
                } else if (curL <= tr.tp4) {
                    const exitPx = Math.min(tr.tp4, curO);
                    const weight = tr.halfClosed ? 0.5 : 1.0;
                    const r = ((tr.entry - exitPx) / tr.risk) * weight;
                    closedTrades.push({
                        dir: "Short",
                        entry: tr.entry,
                        exit: exitPx,
                        pnl_r: r,
                        why: "TP4",
                        bars: i - tr.bar
                    });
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
                const slDist = pendingLimit.atr * 2.0;
                activeTrades.push({
                    dir: pendingLimit.dir,
                    entry: pendingLimit.px,
                    sl: pendingLimit.dir === 1 ? pendingLimit.px - slDist : pendingLimit.px + slDist,
                    tp1: pendingLimit.dir === 1 ? pendingLimit.px + pendingLimit.atr : pendingLimit.px - pendingLimit.atr,
                    tp2: pendingLimit.dir === 1 ? pendingLimit.px + pendingLimit.atr * 2 : pendingLimit.px - pendingLimit.atr * 2,
                    tp4: pendingLimit.dir === 1 ? pendingLimit.px + pendingLimit.atr * 4 : pendingLimit.px - pendingLimit.atr * 4,
                    risk: slDist,
                    beActive: false,
                    bar: i,
                    halfClosed: false
                });
                pendingLimit = null;
            } else if (i - pendingLimit.bar >= 6) {
                pendingLimit = null; // Expired after 6 bars
            }
        }

        // 3. Signal Generation on closed bar [i-1]
        const e1 = emas[0][i - 1], e2 = emas[1][i - 1], e3 = emas[2][i - 1], e5 = emas[4][i - 1], e10 = emas[9][i - 1];
        const ribbon_bull = e1 > e2 && e2 > e3 && e3 > emas[3][i - 1] && emas[3][i - 1] > e5 && e5 > e10;
        const ribbon_bear = e1 < e2 && e2 < e3 && e3 < emas[3][i - 1] && emas[3][i - 1] < e5 && e5 < e10;

        const hist_now = macdHist[i - 1];
        const hist_prev = macdHist[i - 2];
        const macd_bull = hist_now > 0 && hist_now >= hist_prev;
        const macd_bear = hist_now < 0 && hist_now <= hist_prev;

        // Setup A: Ribbon Reclaim
        const prev_c = closes[i - 2], prev_e1 = emas[0][i - 2];
        const ribbon_cross_up = (prev_c <= prev_e1 && c > e1) || (emas[0][i - 2] <= emas[1][i - 2] && e1 > e2);
        const ribbon_cross_dn = (prev_c >= prev_e1 && c < e1) || (emas[0][i - 2] >= emas[1][i - 2] && e1 < e2);
        const setupA_buy = en_A && ribbon_bull && macd_bull && ribbon_cross_up;
        const setupA_sell = en_A && ribbon_bear && macd_bear && ribbon_cross_dn;

        // Setup B: Pullback
        const stoch_cross_up = stochK[i - 1] > stochK[i - 2] && stochK[i - 2] < 35;
        const stoch_cross_dn = stochK[i - 1] < stochK[i - 2] && stochK[i - 2] > 65;
        const setupB_buy = en_B && ribbon_bull && l <= e5 && c > e3 && stoch_cross_up;
        const setupB_sell = en_B && ribbon_bear && h >= e5 && c < e3 && stoch_cross_dn;

        // Setup C: Squeeze / BB breakout
        const bb_break_bull = h > bbUpper[i - 1] && c > bbUpper[i - 1];
        const bb_break_bear = l < bbLower[i - 1] && c < bbLower[i - 1];
        const setupC_buy = en_C && bb_break_bull && c > e1 && macd_bull;
        const setupC_sell = en_C && bb_break_bear && c < e1 && macd_bear;

        let raw_buy = setupA_buy || setupB_buy || setupC_buy;
        let raw_sell = setupA_sell || setupB_sell || setupC_sell;

        // Ribbon Spread Filter
        if (use_ribbon_filter) {
            const spread = Math.abs(e1 - e10) / curAtr;
            if (spread < 0.55) { raw_buy = false; raw_sell = false; }
        }

        // Macro Trend Filter (200 EMA)
        if (use_macro_filter) {
            const m200 = ema200[i - 1];
            if (c < m200) raw_buy = false;
            if (c > m200) raw_sell = false;
        }

        // Asian Session Filter (22:00 to 08:00 UTC)
        if (use_session_filter) {
            const date = new Date(bar.time);
            const hourUTC = date.getUTCHours();
            if (hourUTC >= 22 || hourUTC < 8) {
                raw_buy = false;
                raw_sell = false;
            }
        }

        // Lockout & Position Count Rules
        const longActive = activeTrades.some(t => t.dir === 1) || (pendingLimit && pendingLimit.dir === 1);
        const shortActive = activeTrades.some(t => t.dir === -1) || (pendingLimit && pendingLimit.dir === -1);

        if (block_opposite) {
            if (longActive) raw_sell = false;
            if (shortActive) raw_buy = false;
        }

        const totalWorking = activeTrades.length + (pendingLimit ? 1 : 0);
        const canEnterBuy = raw_buy && !shortActive && (totalWorking < max_same_dir_trades);
        const canEnterSell = raw_sell && !longActive && (totalWorking < max_same_dir_trades);

        if (canEnterBuy) {
            if (entry_mode === "market") {
                const slDist = curAtr * 2.0;
                activeTrades.push({
                    dir: 1,
                    entry: curO,
                    sl: curO - slDist,
                    tp1: curO + curAtr,
                    tp2: curO + curAtr * 2,
                    tp4: curO + curAtr * 4,
                    risk: slDist,
                    beActive: false,
                    bar: i,
                    halfClosed: false
                });
            } else {
                pendingLimit = { dir: 1, px: c - pull_depth * curAtr, atr: curAtr, bar: i };
            }
        } else if (canEnterSell) {
            if (entry_mode === "market") {
                const slDist = curAtr * 2.0;
                activeTrades.push({
                    dir: -1,
                    entry: curO,
                    sl: curO + slDist,
                    tp1: curO - curAtr,
                    tp2: curO - curAtr * 2,
                    tp4: curO - curAtr * 4,
                    risk: slDist,
                    beActive: false,
                    bar: i,
                    halfClosed: false
                });
            } else {
                pendingLimit = { dir: -1, px: c + pull_depth * curAtr, atr: curAtr, bar: i };
            }
        }
    }

    // --- Performance Metrics ---
    const totalTrades = closedTrades.length;
    const wins = closedTrades.filter(t => t.pnl_r > 0.05);
    const losses = closedTrades.filter(t => t.pnl_r < -0.05);
    const beTrades = closedTrades.filter(t => Math.abs(t.pnl_r) <= 0.05);

    const winRate = totalTrades > 0 ? (wins.length / totalTrades) * 100 : 0;
    const totalR = closedTrades.reduce((acc, t) => acc + t.pnl_r, 0);

    const grossProfitR = wins.reduce((acc, t) => acc + t.pnl_r, 0);
    const grossLossR = Math.abs(losses.reduce((acc, t) => acc + t.pnl_r, 0));
    const profitFactor = grossLossR > 0 ? grossProfitR / grossLossR : (grossProfitR > 0 ? 99.9 : 0);

    // Max Drawdown calculation in R
    let peakR = 0, currentCumR = 0, maxDDR = 0;
    for (const t of closedTrades) {
        currentCumR += t.pnl_r;
        if (currentCumR > peakR) peakR = currentCumR;
        const dd = peakR - currentCumR;
        if (dd > maxDDR) maxDDR = dd;
    }

    return {
        name,
        totalTrades,
        wins: wins.length,
        losses: losses.length,
        beTrades: beTrades.length,
        winRate: winRate.toFixed(1) + "%",
        totalR: totalR.toFixed(2) + "R",
        profitFactor: profitFactor.toFixed(2),
        maxDDR: maxDDR.toFixed(2) + "R",
        avgR: totalTrades > 0 ? (totalR / totalTrades).toFixed(2) + "R" : "0.00R"
    };
}

// --- Execute Matrix of Scenarios ---
const scenarios = [
    {
        name: "1. Baseline Bucksbell (All Setups, No Lockout, No BE, 24H)",
        en_A: true, en_B: true, en_C: true,
        block_opposite: false, max_same_dir_trades: 2,
        use_be: false, use_session_filter: false, use_ribbon_filter: false
    },
    {
        name: "2. Anti-Chop Baseline (No Setup C, Lockout ON, Max 1 Trade)",
        en_A: true, en_B: true, en_C: false,
        block_opposite: true, max_same_dir_trades: 1,
        use_be: false, use_session_filter: false, use_ribbon_filter: true
    },
    {
        name: "3. Anti-Chop + Asian Session Filter (Block 22:00-08:00 UTC)",
        en_A: true, en_B: true, en_C: false,
        block_opposite: true, max_same_dir_trades: 1,
        use_be: false, use_session_filter: true, use_ribbon_filter: true
    },
    {
        name: "4. Anti-Chop + Asian Filter + Break-Even @ TP1 (+1x ATR)",
        en_A: true, en_B: true, en_C: false,
        block_opposite: true, max_same_dir_trades: 1,
        use_be: true, be_trigger: "TP1", use_session_filter: true, use_ribbon_filter: true
    },
    {
        name: "5. Anti-Chop + Asian Filter + Break-Even @ TP2 (+1.0R / 2x ATR)",
        en_A: true, en_B: true, en_C: false,
        block_opposite: true, max_same_dir_trades: 1,
        use_be: true, be_trigger: "TP2", use_session_filter: true, use_ribbon_filter: true
    },
    {
        name: "6. Anti-Chop + Asian Filter + BE @ TP1 + H1/200 EMA Macro Trend Confluence",
        en_A: true, en_B: true, en_C: false,
        block_opposite: true, max_same_dir_trades: 1,
        use_be: true, be_trigger: "TP1", use_session_filter: true, use_ribbon_filter: true,
        use_macro_filter: true
    },
    {
        name: "7. Partial Profit Taking (50% Close @ TP1, BE Move, Runner to TP4)",
        en_A: true, en_B: true, en_C: false,
        block_opposite: true, max_same_dir_trades: 1,
        use_be: true, be_trigger: "TP1", use_session_filter: true, use_ribbon_filter: true,
        use_partial_tp: true
    },
    {
        name: "8. Partial Profit Taking + 200 EMA Macro Trend Filter",
        en_A: true, en_B: true, en_C: false,
        block_opposite: true, max_same_dir_trades: 1,
        use_be: true, be_trigger: "TP1", use_session_filter: true, use_ribbon_filter: true,
        use_macro_filter: true, use_partial_tp: true
    },
    {
        name: "9. Fast Scalp Entry (Market on Close instead of Pullback Limit)",
        en_A: true, en_B: true, en_C: false,
        block_opposite: true, max_same_dir_trades: 1,
        use_be: true, be_trigger: "TP1", use_session_filter: true, use_ribbon_filter: true,
        entry_mode: "market"
    },
    {
        name: "10. Trailing Stop along EMA Ribbon 5 after TP1 Hit",
        en_A: true, en_B: true, en_C: false,
        block_opposite: true, max_same_dir_trades: 1,
        use_be: true, be_trigger: "TP1", use_session_filter: true, use_ribbon_filter: true,
        use_trailing_stop: true
    }
];

const results = scenarios.map(runSimulation);
console.log("\n==========================================================================================================");
console.log("                        QUANTITATIVE BACKTEST RESULTS: GOLD (XAUUSD M5) - 60 DAYS");
console.log("==========================================================================================================");
console.table(results);

fs.writeFileSync('backtest_results.json', JSON.stringify(results, null, 2));
console.log("Saved detailed scenario results to backtest_results.json");
