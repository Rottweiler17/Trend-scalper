//+------------------------------------------------------------------+
//|                                              Bucksbell_V2_EA.mq5 |
//|                                  Copyright 2026, © Bucksbell V2  |
//|                                      https://www.bucksbell.com   |
//+------------------------------------------------------------------+
#property copyright   "© Bucksbell V2"
#property link        "https://www.bucksbell.com"
#property version     "2.00"
#property description "Bucksbell V2 — Native MetaTrader 5 Expert Advisor"
#property description "Automated Trend, Pullback & Squeeze Strategy with Limit Execution"

#include <Trade\Trade.mqh>
#include <Trade\SymbolInfo.mqh>
#include <Trade\PositionInfo.mqh>
#include <Trade\OrderInfo.mqh>

// ── Enums ──────────────────────────────────────────────────────────
enum ENUM_PRESET
{
   PRESET_AUTO   = 0, // Auto (match timeframe)
   PRESET_SWING  = 1, // 1H — swing
   PRESET_SCALP  = 2, // 5M — scalp
   PRESET_CUSTOM = 3  // Custom
};

enum ENUM_ENTRY_MODE
{
   ENTRY_PULLBACK_LIMIT = 0, // Pullback limit
   ENTRY_MARKET_CLOSE   = 1  // Market (close)
};

enum ENUM_SL_MODE
{
   SL_MODE_PRICE_DIST = 0, // Fixed Price Distance ($ for Gold)
   SL_MODE_ATR        = 1  // Dynamic ATR Distance (ATR * Multiplier)
};

enum ENUM_TAKE_PROFIT
{
   TP_1 = 1, // TP1 (1.0x ATR)
   TP_2 = 2, // TP2 (2.0x ATR)
   TP_3 = 3, // TP3 (3.0x ATR)
   TP_4 = 4  // TP4 (4.0x ATR)
};

enum ENUM_TP_MODE
{
   TP_MODE_RATIO = 0, // Risk-to-Reward Ratio (e.g. 1:2)
   TP_MODE_ATR   = 1  // ATR Target (TP1..TP4)
};

enum ENUM_LOT_MODE
{
   LOT_RISK_CASH = 0, // Fixed Cash Risk ($ Amount, e.g. $20)
   LOT_RISK_PERC = 1, // Risk % of Equity
   LOT_FIXED     = 2  // Fixed Lot Size
};

// ── Input Parameters ──────────────────────────────────────────────
input group "=== ① Preset ==="
input ENUM_PRESET        InpPreset         = PRESET_AUTO;          // Trading preset

input group "=== ② Engine ==="
input int                InpEmaStart       = 20;                   // Ribbon start length
input int                InpEmaStep        = 4;                    // Ribbon step
input int                InpAtrLen         = 14;                   // ATR length
input int                InpMacdFast       = 12;                   // MACD fast
input int                InpMacdSlow       = 26;                   // MACD slow
input int                InpMacdSig        = 9;                    // MACD signal
input int                InpStochLen       = 14;                   // Stoch RSI length
input int                InpStochK         = 3;                    // Stoch %K
input int                InpBbLen          = 20;                   // Bollinger length
input double             InpBbMult         = 2.0;                  // Bollinger deviation

input group "=== ③ Setups ==="
input bool               InpEnA            = true;                 // A · TREND — ribbon reclaim
input bool               InpEnB            = true;                 // B · PULLBACK — dip in trend
input bool               InpEnC            = true;                 // C · SQUEEZE — band break

input group "=== ④ Risk & Money Management ==="
input ENUM_LOT_MODE      InpLotMode        = LOT_RISK_CASH;        // Position Sizing Mode
input double             InpRiskCash       = 20.0;                 // Fixed Cash Risk in $ (e.g. $20)
input double             InpRiskPercent    = 1.0;                  // Risk % of Equity (if Risk % Mode)
input double             InpFixedLot       = 0.10;                 // Fixed Lot Size (if Fixed Lot Mode)
input ENUM_SL_MODE       InpSlMode         = SL_MODE_PRICE_DIST;   // Stop Loss Mode (Price Distance vs ATR)
input double             InpSlPriceDist    = 10.0;                 // Fixed SL Distance in Price ($ for Gold, e.g. 10.0)
input double             InpAtrMult        = 2.0;                  // ATR Stop Multiplier (used if SL Mode = ATR)
input double             InpCustomPull     = 0.7;                  // Custom entry depth (× ATR)
input int                InpPullExpiry     = 6;                    // Cancel unfilled entry after N bars
input ENUM_ENTRY_MODE    InpEntryMode      = ENTRY_PULLBACK_LIMIT; // Entry style
input ENUM_TP_MODE       InpTpMode         = TP_MODE_RATIO;        // Take Profit Mode (Ratio vs ATR)
input double             InpRewardRatio    = 2.0;                  // Risk:Reward Ratio (e.g. 2.0 = 1:2 R:R)
input ENUM_TAKE_PROFIT   InpTarget         = TP_2;                 // ATR Target (used if TP Mode = ATR)
input bool               InpCloseFlip      = true;                 // Close when opposite signal appears

input group "=== ⑤ Advanced Filters ==="
input bool               InpUseVol         = false;                // ATR above its 50-bar average
input bool               InpUseAdx         = false;                // ADX above threshold
input double             InpAdxMin         = 18.0;                 // ADX threshold
input bool               InpUseStreng      = false;                // Ribbon fanned out
input double             InpStrengMin      = 0.5;                  // Minimum |fast-slow| / ATR
input bool               InpUseConfirm     = false;                // Require confirmation candle
input int                InpCoolBars       = 0;                    // Cooldown bars after signal

input group "=== ⑥ Choppy & Range Market Protection ==="
input int                InpMaxSameDirTrades = 1;                 // Max Same-Direction Trades (1 or 2)
input bool               InpBlockOpposite    = true;              // Lockout Opposite Trades (No Flip / Let Trade Hit TP/SL)

input group "=== ⑦ EA System Settings ==="
input ulong              InpMagicNumber    = 1284902;              // EA Magic Number
input ulong              InpSlippagePoints = 10;                   // Max Slippage in Points
input bool               InpShowDashboard  = true;                 // Show On-Chart HUD Dashboard

// ── Global Objects & Handles ──────────────────────────────────────
CTrade         m_trade;
CSymbolInfo    m_symbol;
CPositionInfo  m_position;
COrderInfo     m_order;

int            h_ema[10];
int            h_macd;
int            h_atr;
int            h_bb;
int            h_rsi;
int            h_adx;

datetime       m_lastBarTime    = 0;
int            m_lastTradeBar   = -9999;
ulong          m_pendingTicket  = 0;
datetime       m_pendingBarTime = 0;
string         m_pendingSetup   = "";

//+------------------------------------------------------------------+
//| Expert initialization function                                   |
//+------------------------------------------------------------------+
int OnInit()
{
   if(!m_symbol.Name(_Symbol))
   {
      Print("Error initializing symbol ", _Symbol);
      return INIT_FAILED;
   }
   m_symbol.Refresh();

   m_trade.SetExpertMagicNumber(InpMagicNumber);
   m_trade.SetDeviationInPoints(InpSlippagePoints);
   m_trade.SetTypeFillingBySymbol(_Symbol);

   // 1. Initialize 10 EMA Ribbon Handles
   for(int i = 0; i < 10; i++)
   {
      int period = InpEmaStart + i * InpEmaStep;
      h_ema[i] = iMA(_Symbol, _Period, period, 0, MODE_EMA, PRICE_CLOSE);
      if(h_ema[i] == INVALID_HANDLE)
      {
         Print("Failed to create EMA handle period: ", period);
         return INIT_FAILED;
      }
   }

   // 2. Technical Indicator Handles
   h_macd = iMACD(_Symbol, _Period, InpMacdFast, InpMacdSlow, InpMacdSig, PRICE_CLOSE);
   h_atr  = iATR(_Symbol, _Period, InpAtrLen);
   h_bb   = iBands(_Symbol, _Period, InpBbLen, 0, InpBbMult, PRICE_CLOSE);
   h_rsi  = iRSI(_Symbol, _Period, InpStochLen, PRICE_CLOSE);
   h_adx  = iADX(_Symbol, _Period, 14);

   if(h_macd == INVALID_HANDLE || h_atr == INVALID_HANDLE ||
      h_bb == INVALID_HANDLE   || h_rsi == INVALID_HANDLE || h_adx == INVALID_HANDLE)
   {
      Print("Failed to create technical indicator handles");
      return INIT_FAILED;
   }

   Print("Bucksbell V2 EA initialized successfully on ", _Symbol, " ", EnumToString(_Period));
   return INIT_SUCCEEDED;
}

//+------------------------------------------------------------------+
//| Expert deinitialization function                                 |
//+------------------------------------------------------------------+
void OnDeinit(const int reason)
{
   // Release all indicator handles
   for(int i = 0; i < 10; i++)
   {
      if(h_ema[i] != INVALID_HANDLE) IndicatorRelease(h_ema[i]);
   }
   if(h_macd != INVALID_HANDLE) IndicatorRelease(h_macd);
   if(h_atr  != INVALID_HANDLE) IndicatorRelease(h_atr);
   if(h_bb   != INVALID_HANDLE) IndicatorRelease(h_bb);
   if(h_rsi  != INVALID_HANDLE) IndicatorRelease(h_rsi);
   if(h_adx  != INVALID_HANDLE) IndicatorRelease(h_adx);

   Comment("");
}

//+------------------------------------------------------------------+
//| Check for New Bar                                                |
//+------------------------------------------------------------------+
bool IsNewBar()
{
   datetime currentBarTime = iTime(_Symbol, _Period, 0);
   if(currentBarTime != m_lastBarTime)
   {
      m_lastBarTime = currentBarTime;
      return true;
   }
   return false;
}

//+------------------------------------------------------------------+
//| Calculate Position Volume                                        |
//+------------------------------------------------------------------+
double CalculateLotSize(double slPoints)
{
   if(InpLotMode == LOT_FIXED)
      return InpFixedLot;

   double riskMoney = 0.0;
   if(InpLotMode == LOT_RISK_CASH)
   {
      riskMoney = InpRiskCash;
   }
   else if(InpLotMode == LOT_RISK_PERC)
   {
      double equity = AccountInfoDouble(ACCOUNT_EQUITY);
      riskMoney = equity * (InpRiskPercent / 100.0);
   }

   double tickSize     = SymbolInfoDouble(_Symbol, SYMBOL_TRADE_TICK_SIZE);
   double tickValue    = SymbolInfoDouble(_Symbol, SYMBOL_TRADE_TICK_VALUE);
   double point        = SymbolInfoDouble(_Symbol, SYMBOL_POINT);

   if(tickSize <= 0 || tickValue <= 0 || point <= 0 || slPoints <= 0)
      return InpFixedLot;

   double pointsValue  = (tickValue / tickSize) * point;
   double riskPerLot   = slPoints * pointsValue;

   if(riskPerLot <= 0) return InpFixedLot;

   double calculatedLot = riskMoney / riskPerLot;

   double minLot  = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MIN);
   double maxLot  = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MAX);
   double lotStep = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_STEP);

   calculatedLot = MathFloor(calculatedLot / lotStep) * lotStep;
   calculatedLot = MathMax(minLot, MathMin(maxLot, calculatedLot));

   return calculatedLot;
}

//+------------------------------------------------------------------+
//| Check Pending Order Expiration                                   |
//+------------------------------------------------------------------+
void ManagePendingOrders()
{
   for(int i = OrdersTotal() - 1; i >= 0; i--)
   {
      if(m_order.SelectByIndex(i))
      {
         if(m_order.Symbol() == _Symbol && m_order.Magic() == InpMagicNumber)
         {
            ENUM_ORDER_TYPE type = m_order.OrderType();
            if(type == ORDER_TYPE_BUY_LIMIT || type == ORDER_TYPE_SELL_LIMIT)
            {
               int barsPassed = iBarShift(_Symbol, _Period, m_order.TimeSetup());
               if(barsPassed >= InpPullExpiry)
               {
                  Print("Cancelling Bucksbell V2 pending order #", m_order.Ticket(), " — expired after ", barsPassed, " bars.");
                  m_trade.OrderDelete(m_order.Ticket());
               }
            }
         }
      }
   }
}

//+------------------------------------------------------------------+
//| Close Position on Signal Flip                                    |
//+------------------------------------------------------------------+
void CloseOnFlip(ENUM_POSITION_TYPE currentType)
{
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      if(m_position.SelectByIndex(i))
      {
         if(m_position.Symbol() == _Symbol && m_position.Magic() == InpMagicNumber)
         {
            if(m_position.PositionType() == currentType)
            {
               Print("Closing position #", m_position.Ticket(), " on signal flip.");
               m_trade.PositionClose(m_position.Ticket());
            }
         }
      }
   }
}

//+------------------------------------------------------------------+
//| Calculate Multi-Timeframe Ribbon Alignment                       |
//+------------------------------------------------------------------+
int GetRibbonState(ENUM_TIMEFRAMES tf)
{
   double e1[], e2[], e3[], e4[], e5[], e10[];
   ArraySetAsSeries(e1, true);  ArraySetAsSeries(e2, true);
   ArraySetAsSeries(e3, true);  ArraySetAsSeries(e4, true);
   ArraySetAsSeries(e5, true);  ArraySetAsSeries(e10, true);

   int h1  = iMA(_Symbol, tf, InpEmaStart, 0, MODE_EMA, PRICE_CLOSE);
   int h2  = iMA(_Symbol, tf, InpEmaStart + InpEmaStep, 0, MODE_EMA, PRICE_CLOSE);
   int h3  = iMA(_Symbol, tf, InpEmaStart + InpEmaStep * 2, 0, MODE_EMA, PRICE_CLOSE);
   int h4  = iMA(_Symbol, tf, InpEmaStart + InpEmaStep * 3, 0, MODE_EMA, PRICE_CLOSE);
   int h5  = iMA(_Symbol, tf, InpEmaStart + InpEmaStep * 4, 0, MODE_EMA, PRICE_CLOSE);
   int h10 = iMA(_Symbol, tf, InpEmaStart + InpEmaStep * 9, 0, MODE_EMA, PRICE_CLOSE);

   CopyBuffer(h1, 0, 1, 1, e1);   CopyBuffer(h2, 0, 1, 1, e2);
   CopyBuffer(h3, 0, 1, 1, e3);   CopyBuffer(h4, 0, 1, 1, e4);
   CopyBuffer(h5, 0, 1, 1, e5);   CopyBuffer(h10, 0, 1, 1, e10);

   IndicatorRelease(h1);  IndicatorRelease(h2);  IndicatorRelease(h3);
   IndicatorRelease(h4);  IndicatorRelease(h5);  IndicatorRelease(h10);

   bool bull = (e1[0] > e2[0] && e2[0] > e3[0] && e3[0] > e4[0] && e4[0] > e5[0] && e5[0] > e10[0]);
   bool bear = (e1[0] < e2[0] && e2[0] < e3[0] && e3[0] < e4[0] && e4[0] < e5[0] && e5[0] < e10[0]);

   return bull ? 1 : bear ? -1 : 0;
}

//+------------------------------------------------------------------+
//| Expert tick function                                             |
//+------------------------------------------------------------------+
void OnTick()
{
   // Always refresh symbol quotes
   m_symbol.RefreshRates();

   // Run trading logic only on bar close/new bar to avoid repaint
   if(!IsNewBar()) return;

   // 1. Manage existing pending orders (check expiration)
   ManagePendingOrders();

   // 2. Read Presets
   int tf_sec = PeriodSeconds(_Period);
   double tf_min = tf_sec / 60.0;
   bool is_fast = (InpPreset == PRESET_SCALP) || (InpPreset == PRESET_AUTO && tf_min < 30.0);
   bool is_cust = (InpPreset == PRESET_CUSTOM);

   double pull_atr   = is_cust ? InpCustomPull : (is_fast ? 0.4 : 0.7);
   int    runner_tgt = (int)InpTarget;

   // 3. Read Bars & Technical Buffers (indices: 1 = closed bar, 2 = previous closed bar)
   MqlRates rates[];
   ArraySetAsSeries(rates, true);
   if(CopyRates(_Symbol, _Period, 0, 4, rates) < 4) return;

   double ema[10][2];
   for(int i = 0; i < 10; i++)
   {
      double b[];
      ArraySetAsSeries(b, true);
      CopyBuffer(h_ema[i], 0, 1, 2, b);
      ema[i][0] = b[0]; // bar 1
      ema[i][1] = b[1]; // bar 2
   }

   // MACD
   double macd_main[], macd_sig[];
   ArraySetAsSeries(macd_main, true); ArraySetAsSeries(macd_sig, true);
   CopyBuffer(h_macd, 0, 1, 2, macd_main);
   CopyBuffer(h_macd, 1, 1, 2, macd_sig);
   double hist_bar1 = macd_main[0] - macd_sig[0];

   // ATR
   double atr_buf[];
   ArraySetAsSeries(atr_buf, true);
   CopyBuffer(h_atr, 0, 1, 55, atr_buf);
   double atr = atr_buf[0];

   // Bollinger Bands
   double bb_up[], bb_dn[];
   ArraySetAsSeries(bb_up, true); ArraySetAsSeries(bb_dn, true);
   CopyBuffer(h_bb, 1, 1, 2, bb_up);
   CopyBuffer(h_bb, 2, 1, 2, bb_dn);

   // ADX
   double adx_buf[];
   ArraySetAsSeries(adx_buf, true);
   CopyBuffer(h_adx, 0, 1, 1, adx_buf);
   double adx_val = adx_buf[0];

   // Stochastic RSI calculation
   double rsi_buf[];
   ArraySetAsSeries(rsi_buf, true);
   CopyBuffer(h_rsi, 0, 1, 30, rsi_buf);

   double stoch_k_val = 50.0;
   double stoch_prev_k = 50.0;
   double stoch_d_val = 50.0;
   double stoch_prev_d = 50.0;

   if(ArraySize(rsi_buf) >= 20)
   {
      double k_series[4];
      for(int shift = 0; shift < 4; shift++)
      {
         double lowest_rsi = rsi_buf[shift];
         double highest_rsi = rsi_buf[shift];
         for(int k = 0; k < InpStochLen; k++)
         {
            if(rsi_buf[shift + k] < lowest_rsi)  lowest_rsi  = rsi_buf[shift + k];
            if(rsi_buf[shift + k] > highest_rsi) highest_rsi = rsi_buf[shift + k];
         }
         double denom = MathMax(highest_rsi - lowest_rsi, 1.0);
         k_series[shift] = 100.0 * (rsi_buf[shift] - lowest_rsi) / denom;
      }
      stoch_k_val  = (k_series[0] + k_series[1] + k_series[2]) / 3.0;
      stoch_prev_k = (k_series[1] + k_series[2] + k_series[3]) / 3.0;
      stoch_d_val  = (stoch_k_val + stoch_prev_k) / 2.0;
   }

   bool stoch_bull_cross = (stoch_prev_k <= stoch_d_val && stoch_k_val > stoch_d_val);
   bool stoch_bear_cross = (stoch_prev_k >= stoch_d_val && stoch_k_val < stoch_d_val);

   // 4. Ribbon Stacking Evaluation
   bool ribbon_bull = (ema[0][0] > ema[1][0] && ema[1][0] > ema[2][0] &&
                       ema[2][0] > ema[3][0] && ema[3][0] > ema[4][0] && ema[4][0] > ema[9][0]);
   bool ribbon_bear = (ema[0][0] < ema[1][0] && ema[1][0] < ema[2][0] &&
                       ema[2][0] < ema[3][0] && ema[3][0] < ema[4][0] && ema[4][0] < ema[9][0]);

   bool macd_bull = (hist_bar1 > 0);
   bool macd_bear = (hist_bar1 < 0);

   bool ribbon_cross_up   = (rates[2].close <= ema[0][1] && rates[1].close > ema[0][0]);
   bool ribbon_cross_down = (rates[2].close >= ema[0][1] && rates[1].close < ema[0][0]);

   bool bb_break_bull = (rates[2].close <= bb_up[1] && rates[1].close > bb_up[0]);
   bool bb_break_bear = (rates[2].close >= bb_dn[1] && rates[1].close < bb_dn[0]);

   // 5. Advanced Filters
   double ema_strength = MathAbs(ema[0][0] - ema[9][0]) / MathMax(atr, _Point);
   double atr_sum = 0;
   for(int k = 0; k < 50 && k < ArraySize(atr_buf); k++) atr_sum += atr_buf[k];
   double atr_avg = atr_sum / 50.0;

   bool trend_ok     = !InpUseStreng  || (ema_strength > InpStrengMin);
   bool vol_ok       = !InpUseVol     || (atr > atr_avg);
   bool adx_ok       = !InpUseAdx     || (adx_val > InpAdxMin);
   bool confirm_bull = !InpUseConfirm || (rates[1].close > rates[1].open && rates[1].close > rates[2].close);
   bool confirm_bear = !InpUseConfirm || (rates[1].close < rates[1].open && rates[1].close < rates[2].close);

   int total_bars = iBars(_Symbol, _Period);
   bool cooldown_ok  = (InpCoolBars <= 0) || (total_bars - m_lastTradeBar > InpCoolBars);

   // 6. Setups Verification
   bool setupA_buy  = InpEnA && ribbon_bull && macd_bull && ribbon_cross_up;
   bool setupA_sell = InpEnA && ribbon_bear && macd_bear && ribbon_cross_down;

   bool setupB_buy  = InpEnB && ribbon_bull && (rates[1].low <= ema[4][0]) && (rates[1].close > ema[2][0]) && stoch_bull_cross && (stoch_k_val < 40.0);
   bool setupB_sell = InpEnB && ribbon_bear && (rates[1].high >= ema[4][0]) && (rates[1].close < ema[2][0]) && stoch_bear_cross && (stoch_k_val > 60.0);

   bool setupC_buy  = InpEnC && bb_break_bull && (rates[1].close > ema[0][0]) && macd_bull;
   bool setupC_sell = InpEnC && bb_break_bear && (rates[1].close < ema[0][0]) && macd_bear;

   bool raw_buy  = setupA_buy  || setupB_buy  || setupC_buy;
   bool raw_sell = setupA_sell || setupB_sell || setupC_sell;

   bool buy_signal  = raw_buy  && trend_ok && vol_ok && adx_ok && confirm_bull && cooldown_ok;
   bool sell_signal = raw_sell && trend_ok && vol_ok && adx_ok && confirm_bear && cooldown_ok;

   string eng_buy  = setupB_buy  ? "PULLBACK" : setupC_buy  ? "SQUEEZE" : "TREND";
   string eng_sell = setupB_sell ? "PULLBACK" : setupC_sell ? "SQUEEZE" : "TREND";

   // 7. Check Current Position & Pending Order Status
   int long_pos_count   = 0;
   int short_pos_count  = 0;
   for(int i = 0; i < PositionsTotal(); i++)
   {
      if(m_position.SelectByIndex(i))
      {
         if(m_position.Symbol() == _Symbol && m_position.Magic() == InpMagicNumber)
         {
            if(m_position.PositionType() == POSITION_TYPE_BUY)  long_pos_count++;
            if(m_position.PositionType() == POSITION_TYPE_SELL) short_pos_count++;
         }
      }
   }

   int long_pend_count  = 0;
   int short_pend_count = 0;
   for(int i = 0; i < OrdersTotal(); i++)
   {
      if(m_order.SelectByIndex(i))
      {
         if(m_order.Symbol() == _Symbol && m_order.Magic() == InpMagicNumber)
         {
            if(m_order.OrderType() == ORDER_TYPE_BUY_LIMIT)  long_pend_count++;
            if(m_order.OrderType() == ORDER_TYPE_SELL_LIMIT) short_pend_count++;
         }
      }
   }

   int total_long  = long_pos_count + long_pend_count;
   int total_short = short_pos_count + short_pend_count;
   bool has_long   = (total_long > 0);
   bool has_short  = (total_short > 0);

   // Anti-Chop / Range Protection: Strict Trend Lockout (Ignore opposite signals while in trade)
   if(InpBlockOpposite)
   {
      if(has_long)  sell_signal = false;
      if(has_short) buy_signal  = false;
   }

   // 8. Order Execution Routing
   double sl_dist = (InpSlMode == SL_MODE_PRICE_DIST) ? InpSlPriceDist : (atr * InpAtrMult);
   double tp_dist = (InpTpMode == TP_MODE_RATIO) ? (sl_dist * InpRewardRatio) : (atr * runner_tgt);
   double slPoints = sl_dist / _Point;
   double lots = CalculateLotSize(slPoints);

   if(buy_signal)
   {
      if(!InpBlockOpposite && short_pos_count > 0 && InpCloseFlip)
         CloseOnFlip(POSITION_TYPE_SELL);

      // Only enter if no opposite trades exist AND active same-direction trades < Max Limit
      if(total_short == 0 && total_long < InpMaxSameDirTrades)
      {
         if(InpEntryMode == ENTRY_MARKET_CLOSE)
         {
            double ask = m_symbol.Ask();
            double sl  = NormalizeDouble(ask - sl_dist, _Digits);
            double tp  = NormalizeDouble(ask + tp_dist, _Digits);
            m_trade.Buy(lots, _Symbol, ask, sl, tp, "Bucksbell V2 · " + eng_buy);
            m_lastTradeBar = total_bars;
         }
         else
         {
            double limitPrice = NormalizeDouble(rates[1].close - pull_atr * atr, _Digits);
            double sl         = NormalizeDouble(limitPrice - sl_dist, _Digits);
            double tp         = NormalizeDouble(limitPrice + tp_dist, _Digits);
            m_trade.BuyLimit(lots, limitPrice, _Symbol, sl, tp, ORDER_TIME_GTC, 0, "Bucksbell V2 · " + eng_buy);
            m_lastTradeBar = total_bars;
         }
      }
   }
   else if(sell_signal)
   {
      if(!InpBlockOpposite && long_pos_count > 0 && InpCloseFlip)
         CloseOnFlip(POSITION_TYPE_BUY);

      // Only enter if no opposite trades exist AND active same-direction trades < Max Limit
      if(total_long == 0 && total_short < InpMaxSameDirTrades)
      {
         if(InpEntryMode == ENTRY_MARKET_CLOSE)
         {
            double bid = m_symbol.Bid();
            double sl  = NormalizeDouble(bid + sl_dist, _Digits);
            double tp  = NormalizeDouble(bid - tp_dist, _Digits);
            m_trade.Sell(lots, _Symbol, bid, sl, tp, "Bucksbell V2 · " + eng_sell);
            m_lastTradeBar = total_bars;
         }
         else
         {
            double limitPrice = NormalizeDouble(rates[1].close + pull_atr * atr, _Digits);
            double sl         = NormalizeDouble(limitPrice + sl_dist, _Digits);
            double tp         = NormalizeDouble(limitPrice - tp_dist, _Digits);
            m_trade.SellLimit(lots, limitPrice, _Symbol, sl, tp, ORDER_TIME_GTC, 0, "Bucksbell V2 · " + eng_sell);
            m_lastTradeBar = total_bars;
         }
      }
   }

   // 9. On-Chart Dashboard HUD
   if(InpShowDashboard)
   {
      int s15 = GetRibbonState(PERIOD_M15);
      int s60 = GetRibbonState(PERIOD_H1);
      int s240= GetRibbonState(PERIOD_H4);
      int sD  = GetRibbonState(PERIOD_D1);

      string bias15 = s15 == 1 ? "▲ BULL" : s15 == -1 ? "▼ BEAR" : "─ FLAT";
      string bias60 = s60 == 1 ? "▲ BULL" : s60 == -1 ? "▼ BEAR" : "─ FLAT";
      string bias240= s240== 1 ? "▲ BULL" : s240== -1 ? "▼ BEAR" : "─ FLAT";
      string biasD  = sD  == 1 ? "▲ BULL" : sD  == -1 ? "▼ BEAR" : "─ FLAT";

      int agree = s15 + s60 + s240 + sD;
      string align_txt = agree >= 3 ? "STACKED BULL" : agree <= -3 ? "STACKED BEAR" : agree > 0 ? "LEANING UP" : agree < 0 ? "LEANING DOWN" : "MIXED";
      string status    = (total_long > 0)  ? StringFormat("▲ LONG ACTIVE (%d/%d trades)", total_long, InpMaxSameDirTrades) :
                         (total_short > 0) ? StringFormat("▼ SHORT ACTIVE (%d/%d trades)", total_short, InpMaxSameDirTrades) :
                         "○ SCANNING FOR SIGNALS";

      string risk_str = (InpLotMode == LOT_RISK_CASH) ? ("$" + DoubleToString(InpRiskCash, 2) + " Fixed Cash") : 
                        (InpLotMode == LOT_RISK_PERC) ? (DoubleToString(InpRiskPercent, 1) + "% Equity") : 
                        (DoubleToString(InpFixedLot, 2) + " Fixed Lots");
      string sl_str   = (InpSlMode == SL_MODE_PRICE_DIST) ? ("$" + DoubleToString(InpSlPriceDist, 2) + " Price Dist") : 
                        (DoubleToString(InpAtrMult, 1) + "x ATR (" + DoubleToString(atr * InpAtrMult, _Digits) + ")");
      string tp_str   = (InpTpMode == TP_MODE_RATIO) ? ("1:" + DoubleToString(InpRewardRatio, 1) + " R:R ($" + DoubleToString(tp_dist, 2) + ")") : 
                        ("TP" + IntegerToString(runner_tgt) + " (" + IntegerToString(runner_tgt) + ".0x ATR)");

      string text = "====================================\n" +
                    "   ◆ BUCKSBELL V2 EXPERT ADVISOR\n" +
                    "====================================\n" +
                    " State:   " + status + "\n" +
                    " Symbol:  " + _Symbol + " [" + EnumToString(_Period) + "]\n" +
                    " Filter:  Max " + IntegerToString(InpMaxSameDirTrades) + " Trades | Lockout: " + (InpBlockOpposite ? "LOCKED" : "OFF") + "\n" +
                    " Risk:    " + risk_str + "\n" +
                    " SL Dist: " + sl_str + "\n" +
                    " Target:  " + tp_str + "\n" +
                    " Lots:    " + DoubleToString(lots, 2) + "\n" +
                    " ATR(14): " + DoubleToString(atr, _Digits) + "\n" +
                    " ADX(14): " + DoubleToString(adx_val, 1) + " (" + (adx_val > 25 ? "TRENDING" : adx_val > 18 ? "BUILDING" : "RANGING") + ")\n" +
                    "------------------------------------\n" +
                    " MARKET BIAS DASHBOARD:\n" +
                    "  M15: " + bias15 + "\n" +
                    "  H1:  " + bias60 + "\n" +
                    "  H4:  " + bias240 + "\n" +
                    "  D1:  " + biasD + "\n" +
                    "  Alignment: " + align_txt + " (" + IntegerToString(MathAbs(agree)) + "/4)\n" +
                    "====================================";
      Comment(text);
   }
}
//+------------------------------------------------------------------+
