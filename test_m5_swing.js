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

const closes = bars.map(b => b.close);
const highs = bars.map(b => b.high);
const lows = bars.map(b => b.low);
const opens = bars.map(b => b.open);

const tr = new Array(N).fill(0);
for (let i = 1; i < N; i++) {
    tr[i] = Math.max(highs[i] - lows[i], Math.abs(highs[i] - closes[i - 1]), Math.abs(lows[i] - closes[i - 1]));
}
const atr14 = calculateRMA(tr, 14);

const emas = [];
for (let step = 0; step < 10; step++) {
    emas.push(calculateEMA(closes, 20 + 4 * step));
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

function testM5SwingStructure(cfg) {
    const {
        name,
        sl_lookback = 5,
        rr_ratio = 2.0,
        partial_tp = true,
        be_r = 1.0,
        use_confirm = true,
        session = "London_NY",
        min_sl_atr = 1.0,
        max_sl_atr = 2.5
    } = cfg;

    let active = null;
    let pending = null;
    let closedTrades = [];

    for (let i = 50; i < N; i++) {
        const curH = highs[i], curL = lows[i], curO = opens[i];
        const c = closes[i - 1];
        const curAtr = atr14[i - 1];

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
                let lowestN = Infinity;
                for (let k = 1; k <= sl_lookback; k++) lowestN = Math.min(lowestN, lows[i - k]);
                let slDist = Math.max(curAtr * min_sl_atr, Math.min(curAtr * max_sl_atr, pending.px - lowestN + curAtr * 0.2));
                const tpDist = slDist * rr_ratio;
                active = { dir: 1, entry: pending.px, sl: pending.px - slDist, tp: pending.px + tpDist, risk: slDist, beActive: false, halfClosed: false };
                pending = null;
            } else if (pending.dir === -1 && curH >= pending.px) {
                let highestN = -Infinity;
                for (let k = 1; k <= sl_lookback; k++) highestN = Math.max(highestN, highs[i - k]);
                let slDist = Math.max(curAtr * min_sl_atr, Math.min(curAtr * max_sl_atr, highestN - pending.px + curAtr * 0.2));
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
            let setupB_buy = ribbon_bull && lows[i - 1] <= e5 && c > e3 && stoch_cross_up;
            let setupB_sell = ribbon_bear && highs[i - 1] >= e5 && c < e3 && stoch_cross_dn;

            if (use_confirm) {
                if (closes[i - 1] <= opens[i - 1]) setupB_buy = false;
                if (closes[i - 1] >= opens[i - 1]) setupB_sell = false;
            }

            const spread = Math.abs(e1 - e10) / curAtr;
            const date = new Date(bars[i].time);
            const hUTC = date.getUTCHours();
            const sessionOk = (session === "London_NY") ? (hUTC >= 7 && hUTC < 19) : (hUTC >= 12 && hUTC < 19);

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

const m5Configs = [
    { name: "M5 | Swing SL (5 bars) | 1:2 R:R | London+NY | No Partial", sl_lookback: 5, rr_ratio: 2.0, partial_tp: false },
    { name: "M5 | Swing SL (5 bars) | 1:1.5 R:R | London+NY | No Partial", sl_lookback: 5, rr_ratio: 1.5, partial_tp: false },
    { name: "M5 | Swing SL (5 bars) | 1:2 R:R | Partial TP1 (50% @ 1.0R)", sl_lookback: 5, rr_ratio: 2.0, partial_tp: true },
    { name: "M5 | Swing SL (5 bars) | 1:2.5 R:R | Partial TP1 (50% @ 1.0R)", sl_lookback: 5, rr_ratio: 2.5, partial_tp: true },
    { name: "M5 | Swing SL (7 bars) | 1:2 R:R | NY Peak (12-19 UTC) | Partial TP1", sl_lookback: 7, rr_ratio: 2.0, partial_tp: true, session: "NY_Peak" },
    { name: "M5 | Swing SL (7 bars) | 1:2.5 R:R | NY Peak (12-19 UTC) | Partial TP1", sl_lookback: 7, rr_ratio: 2.5, partial_tp: true, session: "NY_Peak" }
];

const m5Results = m5Configs.map(testM5SwingStructure);
console.log("\n==========================================================================================================");
console.log("             M5 SWING STRUCTURE & HIGH-WIN-RATE SCENARIOS (GOLD 60 DAYS)");
console.log("==========================================================================================================");
console.table(m5Results);
