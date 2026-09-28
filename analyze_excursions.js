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

// Track MFE & MAE across next 30 bars for every single signal
const excursions = [];

for (let i = 100; i < N - 35; i++) {
    const c = closes[i - 1];
    const curAtr = atr14[i - 1];
    const e1 = emas[0][i - 1], e2 = emas[1][i - 1], e3 = emas[2][i - 1], e5 = emas[4][i - 1], e10 = emas[9][i - 1];
    const ribbon_bull = e1 > e2 && e2 > e3 && e3 > emas[3][i - 1] && emas[3][i - 1] > e5 && e5 > e10;
    const ribbon_bear = e1 < e2 && e2 < e3 && e3 < emas[3][i - 1] && emas[3][i - 1] < e5 && e5 < e10;

    const hist_now = macdHist[i - 1];
    const hist_prev = macdHist[i - 2];
    const macd_bull = hist_now > 0 && hist_now >= hist_prev;
    const macd_bear = hist_now < 0 && hist_now <= hist_prev;

    // Pullback Setup B
    const stoch_cross_up = stochK[i - 1] > stochK[i - 2] && stochK[i - 2] < 35;
    const stoch_cross_dn = stochK[i - 1] < stochK[i - 2] && stochK[i - 2] > 65;
    const setupB_buy = ribbon_bull && lows[i - 1] <= e5 && c > e3 && stoch_cross_up;
    const setupB_sell = ribbon_bear && highs[i - 1] >= e5 && c < e3 && stoch_cross_dn;

    // Trend Reclaim (close crosses e1 or e2)
    const prev_c = closes[i - 2];
    const setupA_buy = ribbon_bull && macd_bull && prev_c <= e1 && c > e1;
    const setupA_sell = ribbon_bear && macd_bear && prev_c >= e1 && c < e1;

    let dir = 0;
    if (setupB_buy || setupA_buy) dir = 1;
    if (setupB_sell || setupA_sell) dir = -1;

    if (dir === 0) continue;

    // Check ribbon spread
    const spread = Math.abs(e1 - e10) / curAtr;
    if (spread < 0.55) continue;

    // Filter Asian session
    const date = new Date(bars[i].time);
    const hUTC = date.getUTCHours();
    if (hUTC >= 22 || hUTC < 8) continue;

    const entry = closes[i - 1]; // Entry at close of signal bar
    let maxFav = 0; // Max profit in ATR
    let maxAdv = 0; // Max adverse move in ATR

    for (let f = 0; f < 30; f++) {
        const nextBar = bars[i + f];
        if (dir === 1) {
            const fav = (nextBar.high - entry) / curAtr;
            const adv = (entry - nextBar.low) / curAtr;
            if (fav > maxFav) maxFav = fav;
            if (adv > maxAdv) maxAdv = adv;
        } else {
            const fav = (entry - nextBar.low) / curAtr;
            const adv = (nextBar.high - entry) / curAtr;
            if (fav > maxFav) maxFav = fav;
            if (adv > maxAdv) maxAdv = adv;
        }
    }

    excursions.push({
        time: bars[i].time,
        dir: dir === 1 ? "BUY" : "SELL",
        maxFavATR: maxFav,
        maxAdvATR: maxAdv
    });
}

console.log(`Analyzed ${excursions.length} signals on London/NY Gold M5.`);

const mfeRanges = {
    ">= 0.5 ATR": excursions.filter(e => e.maxFavATR >= 0.5).length,
    ">= 1.0 ATR": excursions.filter(e => e.maxFavATR >= 1.0).length,
    ">= 1.5 ATR": excursions.filter(e => e.maxFavATR >= 1.5).length,
    ">= 2.0 ATR": excursions.filter(e => e.maxFavATR >= 2.0).length,
    ">= 3.0 ATR": excursions.filter(e => e.maxFavATR >= 3.0).length,
    ">= 4.0 ATR": excursions.filter(e => e.maxFavATR >= 4.0).length
};

const maeRanges = {
    "<= 0.5 ATR Drawdown": excursions.filter(e => e.maxAdvATR <= 0.5).length,
    "<= 1.0 ATR Drawdown": excursions.filter(e => e.maxAdvATR <= 1.0).length,
    "<= 1.5 ATR Drawdown": excursions.filter(e => e.maxAdvATR <= 1.5).length,
    "<= 2.0 ATR Drawdown": excursions.filter(e => e.maxAdvATR <= 2.0).length,
    "> 2.0 ATR Drawdown": excursions.filter(e => e.maxAdvATR > 2.0).length
};

console.log("\n--- MAXIMUM FAVORABLE EXCURSION (How far do trades actually run in profit?) ---");
console.table(Object.entries(mfeRanges).map(([target, count]) => ({
    Target: target,
    Count: count,
    Probability: ((count / excursions.length) * 100).toFixed(1) + "%"
})));

console.log("\n--- MAXIMUM ADVERSE EXCURSION (How much drawdown occurs?) ---");
console.table(Object.entries(maeRanges).map(([range, count]) => ({
    Drawdown: range,
    Count: count,
    Percent: ((count / excursions.length) * 100).toFixed(1) + "%"
})));
