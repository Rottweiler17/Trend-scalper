const fs = require('fs');

const rawData = fs.readFileSync('gold_m5_data.json', 'utf8');
const bars = JSON.parse(rawData);
const N = bars.length;

function calculateEMA(values, period) {
    const ema = new Array(values.length).fill(NaN);
    const k = 2 / (period + 1);
    let sum = 0, count = 0;
    for (let i = 0; i < values.length; i++) {
        if (!isNaN(values[i])) {
            sum += values[i];
            count++;
            if (count === period) { ema[i] = sum / period; break; }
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

// Build M15 dataset
const m15_bars = [];
let curM15 = null;
for (let i = 0; i < N; i++) {
    const t = bars[i].time;
    const m = new Date(t).getUTCMinutes();
    if (m % 15 === 0 || !curM15) {
        if (curM15) m15_bars.push(curM15);
        curM15 = { open: bars[i].open, high: bars[i].high, low: bars[i].low, close: bars[i].close, time: t };
    } else {
        curM15.high = Math.max(curM15.high, bars[i].high);
        curM15.low = Math.min(curM15.low, bars[i].low);
        curM15.close = bars[i].close;
    }
}
if (curM15) m15_bars.push(curM15);

function testM15Advanced(cfg) {
    const {
        name,
        require_confirm = true, // Require candle closing in trend direction
        use_adx = true,         // ADX > 20
        adx_min = 20,
        sl_type = "atr",        // "atr" or "swing"
        sl_atr = 1.5,
        rr_ratio = 2.0,         // Risk:Reward ratio
        be_r = 1.0,
        partial_tp = true,      // 50% at 1.0R
        session = "London_NY"   // 07:00-19:00 UTC
    } = cfg;

    const numBars = m15_bars.length;
    const cList = m15_bars.map(b => b.close);
    const hList = m15_bars.map(b => b.high);
    const lList = m15_bars.map(b => b.low);
    const oList = m15_bars.map(b => b.open);

    const tr = new Array(numBars).fill(0);
    for (let i = 1; i < numBars; i++) {
        tr[i] = Math.max(hList[i] - lList[i], Math.abs(hList[i] - cList[i - 1]), Math.abs(lList[i] - cList[i - 1]));
    }
    const atr = calculateRMA(tr, 14);

    // ADX calculation
    const upMove = new Array(numBars).fill(0);
    const dnMove = new Array(numBars).fill(0);
    for (let i = 1; i < numBars; i++) {
        const u = hList[i] - hList[i - 1];
        const d = lList[i - 1] - lList[i];
        if (u > d && u > 0) upMove[i] = u;
        if (d > u && d > 0) dnMove[i] = d;
    }
    const plusDM = calculateRMA(upMove, 14);
    const minusDM = calculateRMA(dnMove, 14);
    const dx = new Array(numBars).fill(0);
    for (let i = 14; i < numBars; i++) {
        const pDI = (plusDM[i] / atr[i]) * 100;
        const mDI = (minusDM[i] / atr[i]) * 100;
        const sum = pDI + mDI;
        dx[i] = sum === 0 ? 0 : (Math.abs(pDI - mDI) / sum) * 100;
    }
    const adx = calculateRMA(dx, 14);

    const emas = [];
    for (let step = 0; step < 10; step++) {
        emas.push(calculateEMA(cList, 20 + 4 * step));
    }

    const upMoves = new Array(numBars).fill(0);
    const dnMoves = new Array(numBars).fill(0);
    for (let i = 1; i < numBars; i++) {
        const diff = cList[i] - cList[i - 1];
        if (diff > 0) upMoves[i] = diff;
        else dnMoves[i] = -diff;
    }
    const avgUp = calculateRMA(upMoves, 14);
    const avgDn = calculateRMA(dnMoves, 14);
    const rsi = new Array(numBars).fill(50);
    for (let i = 14; i < numBars; i++) {
        const rs = avgDn[i] === 0 ? 100 : avgUp[i] / avgDn[i];
        rsi[i] = 100 - (100 / (1 + rs));
    }
    const stochK = new Array(numBars).fill(50);
    const stochRaw = new Array(numBars).fill(50);
    for (let i = 28; i < numBars; i++) {
        let minRsi = 100, maxRsi = 0;
        for (let j = 0; j < 14; j++) {
            const val = rsi[i - j];
            if (val < minRsi) minRsi = val;
            if (val > maxRsi) maxRsi = val;
        }
        stochRaw[i] = maxRsi === minRsi ? 50 : ((rsi[i] - minRsi) / (maxRsi - minRsi)) * 100;
    }
    const stochKCalc = calculateSMA(stochRaw, 3);
    for (let i = 0; i < numBars; i++) stochK[i] = isNaN(stochKCalc[i]) ? 50 : stochKCalc[i];

    let active = null;
    let pending = null;
    let closedTrades = [];

    for (let i = 50; i < numBars; i++) {
        const curH = hList[i], curL = lList[i], curO = oList[i];
        const c = cList[i - 1];
        const curAtr = atr[i - 1];

        if (active) {
            if (active.dir === 1) {
                const profitR = (curH - active.entry) / active.risk;
                if (partial_tp && !active.halfClosed && profitR >= 1.0) {
                    active.halfClosed = true;
                    active.sl = active.entry + 0.1 * curAtr;
                    closedTrades.push({ dir: "Long", pnl_r: 0.5, why: "TP1_BANK" });
                } else if (be_r > 0 && !active.beActive && profitR >= be_r) {
                    active.beActive = true;
                    active.sl = active.entry + 0.1 * curAtr;
                }

                if (curL <= active.sl) {
                    const exitPx = Math.min(active.sl, curO);
                    const weight = active.halfClosed ? 0.5 : 1.0;
                    closedTrades.push({ dir: "Long", pnl_r: ((exitPx - active.entry) / active.risk) * weight, why: "STOP" });
                    active = null;
                } else if (curH >= active.tp) {
                    const exitPx = Math.max(active.tp, curO);
                    const weight = active.halfClosed ? 0.5 : 1.0;
                    closedTrades.push({ dir: "Long", pnl_r: ((exitPx - active.entry) / active.risk) * weight, why: "TP" });
                    active = null;
                }
            } else {
                const profitR = (active.entry - curL) / active.risk;
                if (partial_tp && !active.halfClosed && profitR >= 1.0) {
                    active.halfClosed = true;
                    active.sl = active.entry - 0.1 * curAtr;
                    closedTrades.push({ dir: "Short", pnl_r: 0.5, why: "TP1_BANK" });
                } else if (be_r > 0 && !active.beActive && profitR >= be_r) {
                    active.beActive = true;
                    active.sl = active.entry - 0.1 * curAtr;
                }

                if (curH >= active.sl) {
                    const exitPx = Math.max(active.sl, curO);
                    const weight = active.halfClosed ? 0.5 : 1.0;
                    closedTrades.push({ dir: "Short", pnl_r: ((active.entry - exitPx) / active.risk) * weight, why: "STOP" });
                    active = null;
                } else if (curL <= active.tp) {
                    const exitPx = Math.min(active.tp, curO);
                    const weight = active.halfClosed ? 0.5 : 1.0;
                    closedTrades.push({ dir: "Short", pnl_r: ((active.entry - exitPx) / active.risk) * weight, why: "TP" });
                    active = null;
                }
            }
        }

        if (pending && !active) {
            if (pending.dir === 1 && curL <= pending.px) {
                let slDist = pending.atr * sl_atr;
                if (sl_type === "swing") {
                    let lowest3 = Math.min(lList[i - 1], lList[i - 2], lList[i - 3]);
                    slDist = Math.max(curAtr * 0.8, pending.px - lowest3 + curAtr * 0.2);
                }
                const tpDist = slDist * rr_ratio;
                active = { dir: 1, entry: pending.px, sl: pending.px - slDist, tp: pending.px + tpDist, risk: slDist, beActive: false, halfClosed: false };
                pending = null;
            } else if (pending.dir === -1 && curH >= pending.px) {
                let slDist = pending.atr * sl_atr;
                if (sl_type === "swing") {
                    let highest3 = Math.max(hList[i - 1], hList[i - 2], hList[i - 3]);
                    slDist = Math.max(curAtr * 0.8, highest3 - pending.px + curAtr * 0.2);
                }
                const tpDist = slDist * rr_ratio;
                active = { dir: -1, entry: pending.px, sl: pending.px + slDist, tp: pending.px - tpDist, risk: slDist, beActive: false, halfClosed: false };
                pending = null;
            } else if (i - pending.bar >= 6) {
                pending = null;
            }
        }

        if (!active && !pending) {
            const e1 = emas[0][i - 1], e2 = emas[1][i - 1], e3 = emas[2][i - 1], e5 = emas[4][i - 1], e10 = emas[9][i - 1];
            const ribbon_bull = e1 > e2 && e2 > e3 && e3 > emas[3][i - 1] && emas[3][i - 1] > e5 && e5 > e10;
            const ribbon_bear = e1 < e2 && e2 < e3 && e3 < emas[3][i - 1] && emas[3][i - 1] < e5 && e5 < e10;

            const stoch_cross_up = stochK[i - 1] > stochK[i - 2] && stochK[i - 2] < 35;
            const stoch_cross_dn = stochK[i - 1] < stochK[i - 2] && stochK[i - 2] > 65;
            let setupB_buy = ribbon_bull && lList[i - 1] <= e5 && c > e3 && stoch_cross_up;
            let setupB_sell = ribbon_bear && hList[i - 1] >= e5 && c < e3 && stoch_cross_dn;

            // Confirmation candle check (close > open for buy, close < open for sell)
            if (require_confirm) {
                if (cList[i - 1] <= oList[i - 1]) setupB_buy = false;
                if (cList[i - 1] >= oList[i - 1]) setupB_sell = false;
            }

            // ADX Filter
            if (use_adx && adx[i - 1] < adx_min) {
                setupB_buy = false;
                setupB_sell = false;
            }

            const spread = Math.abs(e1 - e10) / curAtr;
            const date = new Date(m15_bars[i].time);
            const hUTC = date.getUTCHours();
            const sessionOk = (hUTC >= 7 && hUTC < 19);

            if (sessionOk && spread >= 0.55) {
                if (setupB_buy) pending = { dir: 1, px: c - 0.4 * curAtr, atr: curAtr, bar: i };
                else if (setupB_sell) pending = { dir: -1, px: c + 0.4 * curAtr, atr: curAtr, bar: i };
            }
        }
    }

    const totalTrades = closedTrades.length;
    const wins = closedTrades.filter(t => t.pnl_r > 0.05);
    const losses = closedTrades.filter(t => t.pnl_r < -0.05);
    const winRate = totalTrades > 0 ? (wins.length / totalTrades) * 100 : 0;
    const totalR = closedTrades.reduce((acc, t) => acc + t.pnl_r, 0);
    const grossProfitR = wins.reduce((acc, t) => acc + t.pnl_r, 0);
    const grossLossR = Math.abs(losses.reduce((acc, t) => acc + t.pnl_r, 0));
    const profitFactor = grossLossR > 0 ? grossProfitR / grossLossR : 0;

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
        winRate: winRate.toFixed(1) + "%",
        totalR: (totalR >= 0 ? "+" : "") + totalR.toFixed(2) + "R",
        profitFactor: profitFactor.toFixed(2),
        maxDD: maxDDR.toFixed(2) + "R"
    };
}

const advancedTests = [
    { name: "M15 | Baseline Pullback | SL 1.5x / TP 3.0x (1:2 R:R)", require_confirm: false, use_adx: false, partial_tp: false },
    { name: "M15 | Candle Confirmation ON | SL 1.5x / TP 3.0x", require_confirm: true, use_adx: false, partial_tp: false },
    { name: "M15 | Candle Confirm + ADX > 20 | SL 1.5x / TP 3.0x", require_confirm: true, use_adx: true, adx_min: 20, partial_tp: false },
    { name: "M15 | Candle Confirm + ADX > 20 | 1:1.5 R:R", require_confirm: true, use_adx: true, adx_min: 20, rr_ratio: 1.5, partial_tp: false },
    { name: "M15 | Swing Low/High SL + 1:2 R:R + Confirm", require_confirm: true, use_adx: false, sl_type: "swing", rr_ratio: 2.0, partial_tp: false },
    { name: "M15 | Swing Low/High SL + 1:1.5 R:R + Confirm", require_confirm: true, use_adx: false, sl_type: "swing", rr_ratio: 1.5, partial_tp: false },
    { name: "M15 | Swing SL + Partial TP1 (50% @ 1.0R) + Runner to 2.0R", require_confirm: true, use_adx: false, sl_type: "swing", rr_ratio: 2.0, partial_tp: true },
    { name: "M15 | Swing SL + ADX > 20 + Partial TP1 (50% @ 1.0R)", require_confirm: true, use_adx: true, adx_min: 20, sl_type: "swing", rr_ratio: 2.0, partial_tp: true }
];

const advResults = advancedTests.map(testM15Advanced);
console.log("\n==========================================================================================================");
console.log("             M15 ADVANCED OPTIMIZATION: CANDLE CONFIRMATION & SWING STRUCTURE");
console.log("==========================================================================================================");
console.table(advResults);
