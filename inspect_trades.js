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

// Inspect Setup B Pullback trades
const trades = [];
let pending = null;
let active = null;

for (let i = 100; i < N; i++) {
    const curH = highs[i], curL = lows[i], curO = opens[i], curC = closes[i];
    const c = closes[i - 1];
    const curAtr = atr14[i - 1];

    if (active) {
        if (active.dir === 1) {
            if (curL <= active.sl) {
                trades.push({ ...active, exit: Math.min(active.sl, curO), result: "LOSS", pnl_r: (Math.min(active.sl, curO) - active.entry) / active.risk, exitBar: i });
                active = null;
            } else if (curH >= active.tp) {
                trades.push({ ...active, exit: Math.max(active.tp, curO), result: "WIN", pnl_r: (Math.max(active.tp, curO) - active.entry) / active.risk, exitBar: i });
                active = null;
            }
        } else {
            if (curH >= active.sl) {
                trades.push({ ...active, exit: Math.max(active.sl, curO), result: "LOSS", pnl_r: (active.entry - Math.max(active.sl, curO)) / active.risk, exitBar: i });
                active = null;
            } else if (curL <= active.tp) {
                trades.push({ ...active, exit: Math.min(active.tp, curO), result: "WIN", pnl_r: (active.entry - Math.min(active.tp, curO)) / active.risk, exitBar: i });
                active = null;
            }
        }
    }

    if (pending && !active) {
        if (pending.dir === 1 && curL <= pending.px) {
            active = { ...pending, entry: pending.px, sl: pending.px - pending.atr * 1.5, tp: pending.px + pending.atr * 2.5, risk: pending.atr * 1.5, entryBar: i };
            pending = null;
        } else if (pending.dir === -1 && curH >= pending.px) {
            active = { ...pending, entry: pending.px, sl: pending.px + pending.atr * 1.5, tp: pending.px - pending.atr * 2.5, risk: pending.atr * 1.5, entryBar: i };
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
        const setupB_buy = ribbon_bull && lows[i - 1] <= e5 && c > e3 && stoch_cross_up;
        const setupB_sell = ribbon_bear && highs[i - 1] >= e5 && c < e3 && stoch_cross_dn;

        const spread = Math.abs(e1 - e10) / curAtr;
        const date = new Date(bars[i].time);
        const hUTC = date.getUTCHours();
        const sessionOk = (hUTC >= 7 && hUTC < 19); // London & NY

        if (sessionOk && spread >= 0.55) {
            if (setupB_buy) {
                pending = { dir: 1, px: c - 0.4 * curAtr, atr: curAtr, bar: i, time: date.toISOString(), spread, stoch: stochK[i - 1] };
            } else if (setupB_sell) {
                pending = { dir: -1, px: c + 0.4 * curAtr, atr: curAtr, bar: i, time: date.toISOString(), spread, stoch: stochK[i - 1] };
            }
        }
    }
}

console.log(`Simulated ${trades.length} trades.`);
const wins = trades.filter(t => t.result === "WIN");
const losses = trades.filter(t => t.result === "LOSS");

console.log(`\nWins: ${wins.length}, Losses: ${losses.length}`);
console.log("\nSAMPLE 5 WINNING TRADES:");
console.table(wins.slice(0, 5).map(t => ({
    time: t.time,
    dir: t.dir === 1 ? "BUY" : "SELL",
    entry: t.entry.toFixed(2),
    sl: t.sl.toFixed(2),
    tp: t.tp.toFixed(2),
    atr: t.atr.toFixed(2),
    spread: t.spread.toFixed(2),
    heldBars: t.exitBar - t.entryBar
})));

console.log("\nSAMPLE 5 LOSING TRADES:");
console.table(losses.slice(0, 5).map(t => ({
    time: t.time,
    dir: t.dir === 1 ? "BUY" : "SELL",
    entry: t.entry.toFixed(2),
    sl: t.sl.toFixed(2),
    tp: t.tp.toFixed(2),
    atr: t.atr.toFixed(2),
    spread: t.spread.toFixed(2),
    heldBars: t.exitBar - t.entryBar
})));
