const fs = require('fs');

async function downloadGoldData() {
    console.log("Fetching 60 days of 5-minute Gold (GC=F) data from Yahoo Finance...");
    const url = 'https://query1.finance.yahoo.com/v8/finance/chart/GC=F?interval=5m&range=60d';
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
    if (!res.ok) throw new Error(`HTTP error! status: ${res.status}`);
    const data = await res.json();
    const result = data.chart.result[0];
    const timestamps = result.timestamp;
    const quotes = result.indicators.quote[0];

    const bars = [];
    for (let i = 0; i < timestamps.length; i++) {
        if (
            quotes.open[i] !== null &&
            quotes.high[i] !== null &&
            quotes.low[i] !== null &&
            quotes.close[i] !== null
        ) {
            bars.push({
                time: timestamps[i] * 1000,
                open: quotes.open[i],
                high: quotes.high[i],
                low: quotes.low[i],
                close: quotes.close[i],
                volume: quotes.volume ? quotes.volume[i] : 0
            });
        }
    }

    console.log(`Successfully parsed ${bars.length} clean M5 bars.`);
    fs.writeFileSync('gold_m5_data.json', JSON.stringify(bars));
    console.log('Saved to gold_m5_data.json');
}

downloadGoldData().catch(console.error);
