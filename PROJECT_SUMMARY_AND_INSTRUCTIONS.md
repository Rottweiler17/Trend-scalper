# Bucksbell V2 — Project Summary & State Backup
**Last Saved:** September 24, 2026  
**Workspace:** `d:\Trading\Trend Scalper\`

---

## 1. Project Overview & Deliverables
This project transforms the **Bucksbell V2 / Trend Scalper** strategy into a fully automated MetaTrader 5 Expert Advisor (`Bucksbell_V2_EA`) alongside an updated TradingView Pine Script v6 version, specifically engineered for Gold (XAUUSD) with anti-chop protection and dynamic risk sizing.

### All Project Files in this Directory:
| File | Type | Purpose |
| :--- | :--- | :--- |
| [`Bucksbell_V2_EA.mq5`](file:///d:/Trading/Trend%20Scalper/Bucksbell_V2_EA.mq5) | MQL5 Source Code | Full Expert Advisor for MT5 with HUD dashboard, limit/market orders, cash risk sizing, and anti-chop filters. |
| [`Bucksbell_V2_EA.ex5`](file:///d:/Trading/Trend%20Scalper/Bucksbell_V2_EA.ex5) | MT5 Compiled Binary | Ready-to-trade executable (Compiled with 0 errors, 0 warnings). Also synced to MT5 Terminal `MQL5\Experts`. |
| [`compile.bat`](file:///d:/Trading/Trend%20Scalper/compile.bat) | Batch Script | **1-Click compiler**: Double-click this file anytime to recompile `Bucksbell_V2_EA.mq5` into `.ex5` directly in this folder. |
| [`XAUUSD_M5_AntiChop_Recommended.set`](file:///d:/Trading/Trend%20Scalper/XAUUSD_M5_AntiChop_Recommended.set) | MT5 Preset (`.set`) | 1-click settings file for MT5. Configured for $20 cash risk, $10 SL, 1:2 R:R, and sideways protection. Also copied to MT5 `MQL5\Presets`. |
| [`Trend scalper.txt.md`](file:///d:/Trading/Trend%20Scalper/Trend%20scalper.txt.md) | TradingView Pine Script (v6) | Raw script text ready to copy & paste directly into TradingView Pine Editor. |
| [`Trend scalper.md`](file:///d:/Trading/Trend%20Scalper/Trend%20scalper.md) | TradingView Pine Script | Master markdown copy of the Pine Script strategy. |

---

## 2. Core Features Built & Implemented

### A. Position Sizing by Exact Dollar Risk (`InpLotMode = LOT_RISK_CASH`)
- You can specify an exact cash loss limit (e.g., **$20.00**).
- The EA queries real-time broker parameters (`SYMBOL_TRADE_TICK_SIZE`, `SYMBOL_TRADE_TICK_VALUE`, `SYMBOL_VOLUME_STEP`, `SYMBOL_VOLUME_MIN/MAX`).
- **Formula:**
  $$\text{Points Value} = \frac{\text{Tick Value}}{\text{Tick Size}} \times \text{Point}$$
  $$\text{Lots} = \frac{\text{Cash Risk}}{\text{SL Points} \times \text{Points Value}}$$
- *Example on XAUUSD:* $10 SL distance on Gold with $20 risk $\rightarrow$ calculates exact **0.02 lots**. If SL is hit, loss is exactly **$20.00**.

### B. Fixed Price Distance Stop Loss (`InpSlMode = SL_MODE_PRICE_DIST`)
- Allows defining SL in raw dollars/points (e.g., `10.0` for a $10 move on Gold) instead of relying solely on ATR.
- Can be toggled back to Dynamic ATR Stop (`InpSlMode = SL_MODE_ATR`) anytime.

### C. Take Profit as Risk-to-Reward Ratio (`InpTpMode = TP_MODE_RATIO`)
- Automatically sets the TP price as a multiple of your SL distance:
  $$\text{TP Distance} = \text{SL Distance} \times \text{Reward Ratio}$$
- With a $10 SL and a `2.0` ratio (1:2 R:R), TP distance is **$20.00** (+$40.00 profit).

### D. Anti-Chop & Sideways Market Filters (Preventing False Breakouts)
From our chart diagnosis on XAUUSD 5M:
1. **Disable Setup C (`InpEnC = false`):** 4 of the 6 losses were `SQ` (Squeeze / Bollinger Band break) trades occurring during low-volatility compression. Turning off `InpEnC` stops false breakout signals.
2. **Ribbon Spread Filter (`InpUseStreng = true`, threshold `0.55`):** Blocks all trades when the 10 EMA ribbon is compressed flat. Only allows trades when the ribbon is actively fanned out.
3. **ADX Filter (`InpUseAdx = true`, threshold `20.0`):** Blocks trading during dead hours / flat consolidation.
4. **Candle Confirmation (`InpUseConfirm = true`):** Requires a candle closing in the direction of the trade to avoid wick traps.
5. **Cooldown (`InpCoolBars = 2`):** Prevents instant re-entry whipsaw after an exit.

### E. Strict Trend Lockout & Max Same-Direction Trades (`InpMaxSameDirTrades` & `InpBlockOpposite`)
Engineered directly from chart whipsaw diagnostics (Screenshot 1 vs Screenshot 2):
1. **Strict Trend Lockout (`InpBlockOpposite = true` / `block_opposite = true`):**
   - While ANY Long trade is open or pending: **All Sell signals are completely blocked/ignored**.
   - While ANY Short trade is open or pending: **All Buy signals are completely blocked/ignored**.
   - Eliminates choppy flip-flop whipsaws where a trade gets closed prematurely by counter-trend noise; every trade must reach its TP or SL!
2. **Max Same-Direction Trades (`InpMaxSameDirTrades = 1` / `max_same_dir_trades = 1`):**
   - Configurable: Set to `1` (strict single trade until TP/SL hit) or `2` (allows max 2 concurrent same-trend entries before locking).
   - If 1 entry is taken and running, new signals in the same direction are strictly ignored until that entry hits its TP or SL.

---

## 3. How to Use on MetaTrader 5
1. Open MT5 on **XAUUSD** (M5 or M15 timeframe).
2. Attach **`Bucksbell_V2_EA`** from the Navigator panel.
3. Click the **Inputs** tab $\rightarrow$ click **Load** at the bottom right.
4. Select **`XAUUSD_M5_AntiChop_Recommended.set`** and click **OK**.
5. Enable **Algo Trading** button in MT5 toolbar.
6. The on-chart HUD dashboard will display real-time status:
   - State (Scanning / Active)
   - Risk: `$20.00 Fixed Cash`
   - SL Dist: `$10.00 Price Dist`
   - Target: `1:2.0 R:R ($20.00)`
   - Lots: `0.02`
   - MTF Ribbon Alignment (M15, H1, H4, D1)

---

## 4. How to Use on TradingView
1. Open TradingView $\rightarrow$ open **Pine Editor** at the bottom.
2. Open [`Trend scalper.txt.md`](file:///d:/Trading/Trend%20Scalper/Trend%20scalper.txt.md), copy all code (`Ctrl + A`, `Ctrl + C`).
3. Paste into Pine Editor and click **Save** $\rightarrow$ **Add to chart**.
4. Click the **⚙️ Settings** icon on the indicator:
   - Under `③ Setups`: Uncheck **`C · SQUEEZE — band break`**.
   - Under `④ Risk & targets`: Set `Stop Loss Mode` to **`Fixed Price Distance ($)`**, `Fixed SL Distance` to **`10.0`**, `Take Profit Style` to **`Risk:Reward Ratio`**, and `Ratio` to **`2.0`**.
   - Under `⑤ Advanced filters`: Check **`Ribbon fanned out`** (`0.55`), check **`ADX above threshold`** (`20`), and check **`Require a confirmation candle`**.
   - Click **Defaults $\rightarrow$ Save as default**.

---

## 5. How to Recompile Anytime (Even After Reboot)
In `d:\Trading\Trend Scalper\`:
- Simply double-click **`compile.bat`**.
- It uses MetaEditor to compile `Bucksbell_V2_EA.mq5` into `Bucksbell_V2_EA.ex5` and outputs the result in `build.log` with zero errors.
