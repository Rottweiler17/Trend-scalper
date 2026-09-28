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

// Test on M15 bars
function runTimeframeTest(tfBars, tfName) {
    const numBars = tfBars.length;
    const cList = tfBars.map(b => b.close);
    const hList = tfBars.map(b => b.high);
    const lList = tfBars.map(b => b.low);
    const oList = tfBars.map(b => b.open);

    const tr = new Array(numBars).fill(0);
    for (let i = 1; i < numBars; i++) {
        const hl = hList[i] - lList[i];
        const hc = Math.abs(hList[i] - cList[i - 1]);
        const lc = Math.abs(lList[i] - cList[i - 1]);
        tr[i] = Math.max(hl, hc, lc);
    }
    const atr = calculateRMA(tr, 14);

    const emas = [];
    for (let step = 0; step < 10; step++) {
        emas.push(calculateEMA(cList, 20 + 4 * step));
    }

    const ema12 = calculateEMA(cList, 12);
    const ema26 = calculateEMA(cList, 26);
    const macdLine = new Array(numBars).fill(0);
    for (let i = 0; i < numBars; i++) macdLine[i] = ema12[i] - ema26[i];
    const macdSig = calculateEMA(macdLine, 9);
    const macdHist = new Array(numBars).fill(0);
    for (let i = 0; i < numBars; i++) macdHist[i] = macdLine[i] - macdSig[i];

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

    // Simulate different R:R and setups on this timeframe
    const configs = [
        { name: `${tfName} | Setup B | SL 1.5x / TP 3.0x (1:2 R:R) | London+NY`, sl_atr: 1.5, tp_atr: 3.0, be_r: 1.2 },
        { name: `${tfName} | Setup B | SL 1.5x / TP 2.5x (1:1.7 R:R) | London+NY`, sl_atr: 1.5, tp_atr: 2.5, be_r: 1.0 },
        { name: `${tfName} | Setup B | SL 2.0x / TP 3.0x (1:1.5 R:R) | London+NY`, sl_atr: 2.0, tp_atr: 3.0, be_r: 1.0 },
        { name: `${tfName} | Setup A+B | SL 1.5x / TP 3.0x | London+NY`, sl_atr: 1.5, tp_atr: 3.0, be_r: 1.2, use_A: true },
        { name: `${tfName} | Setup B | Partial TP1 (50% @ 1.0R, Runner 3.0R)`, sl_atr: 1.5, tp_atr: 3.0, partial: true }
    ];

    const results = [];

    for (const cfg of configs) {
        let active = null;
        let pending = null;
        let closedTrades = [];

        for (let i = 100; i < numBars; i++) {
            const curH = hList[i], curL = lList[i], curO = oList[i];
            const c = cList[i - 1];
            const curAtr = atr[i - 1];

            if (active) {
                if (active.dir === 1) {
                    const profitR = (curH - active.entry) / active.risk;
                    if (cfg.partial && !active.halfClosed && profitR >= 1.0) {
                        active.halfClosed = true;
                        active.sl = active.entry + 0.1 * curAtr;
                        closedTrades.push({ dir: "Long", pnl_r: 0.5, why: "TP1_BANK" });
                    } else if (cfg.be_r > 0 && !active.beActive && profitR >= cfg.be_r) {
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
                    if (cfg.partial && !active.halfClosed && profitR >= 1.0) {
                        active.halfClosed = true;
                        active.sl = active.entry - 0.1 * curAtr;
                        closedTrades.push({ dir: "Short", pnl_r: 0.5, why: "TP1_BANK" });
                    } else if (cfg.be_r > 0 && !active.beActive && profitR >= cfg.be_r) {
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
                    active = { dir: 1, entry: pending.px, sl: pending.px - curAtr * cfg.sl_atr, tp: pending.px + curAtr * cfg.tp_atr, risk: curAtr * cfg.sl_atr, beActive: false, halfClosed: false };
                    pending = null;
                } else if (pending.dir === -1 && curH >= pending.px) {
                    active = { dir: -1, entry: pending.px, sl: pending.px + curAtr * cfg.sl_atr, tp: pending.px - curAtr * cfg.tp_atr, risk: curAtr * cfg.sl_atr, beActive: false, halfClosed: false };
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
                const setupB_buy = ribbon_bull && lList[i - 1] <= e5 && c > e3 && stoch_cross_up;
                const setupB_sell = ribbon_bear && hList[i - 1] >= e5 && c < e3 && stoch_cross_dn;

                let raw_buy = setupB_buy;
                let raw_sell = setupB_sell;

                if (cfg.use_A) {
                    const prev_c = cList[i - 2];
                    const setupA_buy = ribbon_bull && macdHist[i - 1] > 0 && prev_c <= e1 && c > e1;
                    const setupA_sell = ribbon_bear && macdHist[i - 1] < 0 && prev_c >= e1 && c < e1;
                    raw_buy = raw_buy || setupA_buy;
                    raw_sell = raw_sell || setupA_sell;
                }

                const spread = Math.abs(e1 - e10) / curAtr;
                const date = new Date(tfBars[i].time);
                const hUTC = date.getUTCHours();
                const sessionOk = (hUTC >= 7 && hUTC < 19);

                if (sessionOk && spread >= 0.55) {
                    if (raw_buy) pending = { dir: 1, px: c - 0.4 * curAtr, bar: i };
                    else if (raw_sell) pending = { dir: -1, px: c + 0.4 * curAtr, bar: i };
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

        results.push({
            name: cfg.name,
            trades: totalTrades,
            wins: wins.length,
            losses: losses.length,
            winRate: winRate.toFixed(1) + "%",
            totalR: (totalR >= 0 ? "+" : "") + totalR.toFixed(2) + "R",
            profitFactor: profitFactor.toFixed(2)
        });
    }

    return results;
}

const m15Results = runTimeframeTest(m15_bars, "M15");
console.log("\n==========================================================================================================");
console.log("                           M15 TIMEFRAME RESULTS ON GOLD (60 DAYS)");
console.log("==========================================================================================================");
console.table(m15Results);
