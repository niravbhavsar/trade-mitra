"""
TradeMitra: Daily Automated NSE Stock Scanner & Telegram Alert Dispatcher
1. Intraday Watchdog (09:30 - 15:30 IST): Monitors open holdings in Firestore and dispatches
   immediate Telegram alerts on Target Hit, Safety Stop Hit, or +1.8% Breakeven Trail.
2. Daily 3:15 PM Action Decision (Fixed 1x Daily at 15:15 IST): Scans liquid NSE stocks with live
   V4 Uptrend Dip + Relative Strength rules (ZERO hardcoded stock picks) and dispatches either
   top qualified picks or DO NOT INVEST (Cash Shield).
"""
import os
import sys
import datetime
import requests
import pandas as pd
import yfinance as yf

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from strategy_rules import calculate_technical_indicators, evaluate_multi_regime_signal
from backtest_10yr import run_10yr_backtest

FIRESTORE_BASE = "https://firestore.googleapis.com/v1/projects/trademitra-58e1d/databases/(default)/documents/marketNirav"

# Liquid NSE Watchlist Universe (Zero hardcoded prices/ratings; ZOMATO updated to ETERNAL)
NIFTY_WATCHLIST = [
    "ICICIBANK.NS", "HDFCBANK.NS", "AXISBANK.NS", "KOTAKBANK.NS", "SBIN.NS",
    "BAJFINANCE.NS", "JIOFIN.NS", "RELIANCE.NS", "TCS.NS", "INFY.NS",
    "LT.NS", "BHARTIARTL.NS", "TITAN.NS", "M&M.NS", "MARUTI.NS",
    "SUNPHARMA.NS", "CIPLA.NS", "DRREDDY.NS", "ITC.NS", "HINDUNILVR.NS",
    "NTPC.NS", "POWERGRID.NS", "COALINDIA.NS", "ONGC.NS", "TATASTEEL.NS",
    "JSWSTEEL.NS", "BEL.NS", "ETERNAL.NS", "TRENT.NS", "ADANIENT.NS",
    "HAL.NS", "DIXON.NS", "CDSL.NS", "BSE.NS", "POLYCAB.NS",
    "PERSISTENT.NS", "BANKBARODA.NS", "CANBK.NS", "NHPC.NS", "IRFC.NS",
    "SUZLON.NS", "INDIGO.NS"
]


def get_ist_now() -> datetime.datetime:
    return datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=5, minutes=30)


def send_telegram_alert(token: str, chat_id: str, message_html: str) -> bool:
    if not token or not chat_id:
        print("[Telegram] Token or Chat ID not set. Skipping dispatch.")
        return False
    url = f"https://api.telegram.org/bot{token.strip()}/sendMessage"
    payload = {
        "chat_id": chat_id.strip(),
        "text": message_html,
        "parse_mode": "HTML",
        "disable_notification": False
    }
    try:
        res = requests.post(url, json=payload, timeout=15)
        if res.status_code == 200:
            print("[Telegram] Alert delivered successfully!")
            return True
        print(f"[Telegram] Delivery failed. Status: {res.status_code}, response: {res.text}")
        return False
    except Exception as e:
        print(f"[Telegram] Request failed: {e}")
        return False


def clean_df(df: pd.DataFrame) -> pd.DataFrame:
    if hasattr(df, 'columns') and isinstance(df.columns, pd.MultiIndex):
        try:
            df.columns = df.columns.droplevel(1)
        except Exception:
            df.columns = [col[0] if isinstance(col, tuple) else col for col in df.columns]
    return df


def parse_firestore_value(v):
    if not isinstance(v, dict):
        return v
    if 'stringValue' in v: return v['stringValue']
    if 'integerValue' in v: return int(v['integerValue'])
    if 'doubleValue' in v: return float(v['doubleValue'])
    if 'booleanValue' in v: return v['booleanValue']
    if 'arrayValue' in v:
        return [parse_firestore_value(x) for x in v['arrayValue'].get('values', [])]
    if 'mapValue' in v:
        return {k: parse_firestore_value(val) for k, val in v['mapValue'].get('fields', {}).items()}
    return v


def fetch_alert_locks() -> dict:
    """Reads alert deduplication locks from marketNirav/alertLocks without touching liveAppData."""
    try:
        res = requests.get(f"{FIRESTORE_BASE}/alertLocks", timeout=10)
        if res.status_code == 200:
            fields = res.json().get('fields', {})
            return {k: parse_firestore_value(v) for k, v in fields.items()}
    except Exception as e:
        print(f"[AlertLocks] Read note: {e}")
    return {}


def set_alert_lock(key: str, value: str):
    """Writes a deduplication lock key to marketNirav/alertLocks so duplicate Telegram alerts never spam."""
    try:
        url = f"{FIRESTORE_BASE}/alertLocks?updateMask.fieldPaths={key}"
        payload = {"fields": {key: {"stringValue": str(value)}}}
        requests.patch(url, json=payload, timeout=10)
    except Exception as e:
        print(f"[AlertLocks] Write note: {e}")


def check_open_positions_watchdog(telegram_token: str, telegram_chat_id: str, alert_locks: dict):
    """
    Cloud Watchdog: Monitors active holdings in Firebase Firestore during NSE hours.
    Dispatches immediate Telegram sell alerts with exact price & share quantity when:
      1. Profit target is reached
      2. Safety stop-loss is touched
      3. +1.8% gain reached (raise Safety Stop to Entry+0.3% zero-risk level)
    """
    print("\n[Cloud Watchdog] Checking active holdings in Firebase Firestore...")
    try:
        res = requests.get(f"{FIRESTORE_BASE}/liveAppData", timeout=10)
        if res.status_code == 403:
            print("[Cloud Watchdog] Firestore returned 403 PERMISSION_DENIED.")
            return None
        if res.status_code != 200:
            print(f"[Cloud Watchdog] Firestore returned status {res.status_code}")
            return None

        fields = res.json().get('fields', {})
        app_data = {k: parse_firestore_value(v) for k, v in fields.items()}

        token = telegram_token or app_data.get('telegramToken', '')
        chat_id = telegram_chat_id or app_data.get('telegramChatId', '')
        positions = app_data.get('openPositions', [])

        if not positions:
            print("[Cloud Watchdog] No open positions found in portfolio.")
            return app_data

        print(f"[Cloud Watchdog] Monitoring {len(positions)} active position(s)...")

        for pos in positions:
            pos_id = str(pos.get('id', pos.get('symbol', 'unknown')))
            symbol = pos.get('symbol')
            qty = int(pos.get('qty', 0))
            target = float(pos.get('target', 0))
            raw_stop = float(pos.get('stopLoss', 0))
            entry_price = float(pos.get('entryPrice', 0))
            mode = pos.get('mode', 'swing')
            max_hold_days = int(pos.get('maxHoldDays', 10 if mode != '1day' else 1))
            entry_date_str = str(pos.get('entryDate', ''))
            mode_label = "⚡ 1-Day BTST" if mode == '1day' else "📈 V4 Swing"

            if not symbol or entry_price <= 0:
                continue

            # Guarantee an active Safety Stop even if a trade has no explicit stopLoss saved
            stop_loss = raw_stop if raw_stop > 0 else round(entry_price * (0.988 if mode == '1day' else 0.965), 2)

            # Calculate holding days in IST
            hold_days = int(pos.get('holdDay', 1))
            if entry_date_str:
                try:
                    entry_dt = datetime.datetime.strptime(entry_date_str[:10], "%Y-%m-%d").date()
                    hold_days = max(1, (get_ist_now().date() - entry_dt).days + 1)
                except Exception:
                    pass

            try:
                stock_data = yf.Ticker(f"{symbol}.NS")
                live_price = None
                fast_info = getattr(stock_data, 'fast_info', None)
                if fast_info:
                    live_price = getattr(fast_info, 'last_price', None)
                hist = clean_df(stock_data.history(period="15d"))
                if not live_price and not hist.empty:
                    live_price = float(hist['Close'].iloc[-1])

                if not live_price:
                    continue

                live_price = round(float(live_price), 2)
                sma5 = round(float(hist['Close'].tail(5).mean()), 2) if not hist.empty and len(hist) >= 5 else live_price
                gain_pct = round(((live_price - entry_price) / entry_price) * 100, 2)
                pnl_rs = round((live_price - entry_price) * qty, 0)
                ist_now = get_ist_now()
                ist_mins = ist_now.hour * 60 + ist_now.minute

                print(f"[Cloud Watchdog] {symbol} (Day {hold_days}): Live ₹{live_price} ({gain_pct:+.2f}%) | Target ₹{target} | Stop ₹{stop_loss} | SMA5 ₹{sma5}")

                target_lock_key = f"lock_{pos_id}_target"
                stop_lock_key = f"lock_{pos_id}_stop"
                trail_lock_key = f"lock_{pos_id}_trail"
                drop_lock_key = f"lock_{pos_id}_drop"
                plock_lock_key = f"lock_{pos_id}_plock"

                # 1. Target Reached
                if target > 0 and live_price >= (target - 0.15) and not pos.get('targetAlertSent') and not alert_locks.get(target_lock_key):
                    msg = (
                        f"🎯 <b>TRADEMITRA: TARGET REACHED! SELL NOW</b>\n\n"
                        f"🏢 Stock: <b>{symbol}</b> ({mode_label} • Day {hold_days})\n"
                        f"🔔 Action: <b>SELL {qty} SHARES AT ₹{live_price:.2f}</b>\n\n"
                        f"💵 Current Price: <b>₹{live_price:.2f}</b>\n"
                        f"🎯 Target Price: <b>₹{target:.2f}</b>\n"
                        f"💰 Profit: <b>+₹{abs(pnl_rs):,.0f} (+{gain_pct:.2f}%)</b>\n\n"
                        f"👉 <i>Sell now in your broker app & tap 'Sell Now' in TradeMitra!</i>"
                    )
                    if send_telegram_alert(token, chat_id, msg):
                        set_alert_lock(target_lock_key, ist_now.strftime("%Y-%m-%d %H:%M IST"))

                # 2. Hard Safety Stop Touched (Day 1, Day 2, Day 3+ — always protected)
                elif live_price <= (stop_loss + 0.15) and not pos.get('stopAlertSent') and not alert_locks.get(stop_lock_key):
                    msg = (
                        f"🛑 <b>TRADEMITRA: SAFETY STOP HIT — SELL TO PROTECT CAPITAL</b>\n\n"
                        f"🏢 Stock: <b>{symbol}</b> ({mode_label} • Day {hold_days})\n"
                        f"⚠️ Action: <b>SELL {qty} SHARES NOW AT ₹{live_price:.2f}</b>\n\n"
                        f"💵 Current Price: <b>₹{live_price:.2f}</b>\n"
                        f"🛑 Safety Stop Price: <b>₹{stop_loss:.2f}</b>\n"
                        f"🛡️ Capital Impact: <b>-₹{abs(pnl_rs):,.0f} ({gain_pct:+.2f}%)</b>\n\n"
                        f"👉 <i>Exit immediately in your broker app & TradeMitra to limit loss!</i>"
                    )
                    if send_telegram_alert(token, chat_id, msg):
                        set_alert_lock(stop_lock_key, ist_now.strftime("%Y-%m-%d %H:%M IST"))

                # 3. Swing Day 2-3+ Early Drop Protection (-2.0% or worse after holding >= 2 days)
                elif mode != '1day' and hold_days >= 2 and gain_pct <= -2.0 and not pos.get('earlyDropAlertSent') and not alert_locks.get(drop_lock_key):
                    msg = (
                        f"⚠️ <b>TRADEMITRA: SWING DROP ALERT (DAY {hold_days}) — PROTECT CAPITAL</b>\n\n"
                        f"🏢 Stock: <b>{symbol}</b> ({mode_label})\n"
                        f"📉 Condition: <b>Stock dropped {gain_pct:.2f}% after {hold_days} days</b>\n\n"
                        f"💵 Current Price: <b>₹{live_price:.2f}</b> (-₹{abs(pnl_rs):,.0f})\n"
                        f"🛑 Hard Safety Stop: <b>₹{stop_loss:.2f}</b>\n"
                        f"🔔 Suggested Protection: <b>Exit {qty} shares at ₹{live_price:.2f}</b> now OR keep strict Stop Loss at <b>₹{stop_loss:.2f}</b> to prevent larger loss.\n\n"
                        f"👉 <i>TradeMitra will also alert you immediately if ₹{stop_loss:.2f} is touched!</i>"
                    )
                    if send_telegram_alert(token, chat_id, msg):
                        set_alert_lock(drop_lock_key, ist_now.strftime("%Y-%m-%d %H:%M IST"))

                # 4. V4 +1.8% Breakeven Trailing Stop Milestone
                elif gain_pct >= 1.8 and not pos.get('isTrailingBreakeven') and not alert_locks.get(trail_lock_key):
                    safe_stop = round(entry_price * 1.003, 2)
                    msg = (
                        f"🛡️ <b>TRADEMITRA: RAISE STOP-LOSS TO NO-LOSS ZONE</b>\n\n"
                        f"🏢 Stock: <b>{symbol}</b> ({mode_label} • Day {hold_days})\n"
                        f"⚡ Milestone: <b>+{gain_pct:.2f}% Profit Reached (CMP ₹{live_price:.2f})</b>\n\n"
                        f"🛡️ New Safety Stop: <b>Raise Stop-Loss to ₹{safe_stop:.2f}</b> (Cost + 0.3%)\n"
                        f"🔒 Status: <b>Zero-Risk Profit Lock Protected</b>\n\n"
                        f"👉 <i>Update your broker GTT/SL to ₹{safe_stop:.2f} so this trade cannot turn into a loss!</i>"
                    )
                    if send_telegram_alert(token, chat_id, msg):
                        set_alert_lock(trail_lock_key, ist_now.strftime("%Y-%m-%d %H:%M IST"))

                # 5. V4 5-SMA Afternoon Profit-Lock Exit OR Max Hold Time-Stop (Day >= 3)
                elif mode != '1day' and hold_days >= 3 and gain_pct >= 0.8 and live_price > sma5 and (14 * 60 + 45) <= ist_mins <= (15 * 60 + 30) and not pos.get('profitLockAlertSent') and not alert_locks.get(plock_lock_key):
                    msg = (
                        f"💰 <b>TRADEMITRA: SWING PROFIT-LOCK EXIT (DAY {hold_days})</b>\n\n"
                        f"🏢 Stock: <b>{symbol}</b> ({mode_label})\n"
                        f"🔔 Action: <b>BOOK PROFIT — SELL {qty} SHARES AT ₹{live_price:.2f}</b>\n\n"
                        f"📈 Gain: <b>+₹{abs(pnl_rs):,.0f} (+{gain_pct:.2f}%)</b> (Closed strong above 5-SMA ₹{sma5:.2f})\n"
                        f"💡 <i>Locking steady multi-day profits early prevents sudden reversals!</i>"
                    )
                    if send_telegram_alert(token, chat_id, msg):
                        set_alert_lock(plock_lock_key, ist_now.strftime("%Y-%m-%d %H:%M IST"))

                elif mode != '1day' and hold_days >= max_hold_days and not pos.get('maxHoldAlertSent') and not alert_locks.get(f"lock_{pos_id}_maxh"):
                    msg = (
                        f"⏱️ <b>TRADEMITRA: {max_hold_days}-DAY SWING HOLD COMPLETE</b>\n\n"
                        f"🏢 Stock: <b>{symbol}</b> ({mode_label})\n"
                        f"🔔 Action: <b>EXIT {qty} SHARES AT ₹{live_price:.2f}</b> ({gain_pct:+.2f}%)\n\n"
                        f"💡 <i>Maximum swing holding period reached. Exit to free cash for fresher A+ V4 setups!</i>"
                    )
                    if send_telegram_alert(token, chat_id, msg):
                        set_alert_lock(f"lock_{pos_id}_maxh", ist_now.strftime("%Y-%m-%d %H:%M IST"))

            except Exception as pos_err:
                print(f"[Cloud Watchdog] Error checking {symbol}: {pos_err}")

        return app_data

    except Exception as e:
        print(f"[Cloud Watchdog] Watchdog error: {e}")
        return None


def check_nifty_cash_shield():
    """Evaluates ^NSEI (Nifty 50) health + returns (regime, summary, reasons, nifty_close_series)."""
    reasons = []
    summary = {"cmp": 0.0, "daily_chg": 0.0, "ema20": 0.0, "ema200": 0.0, "rsi14": 50.0}
    nifty_close = pd.Series(dtype=float)
    try:
        df = yf.download("^NSEI", period="2y", interval="1d", progress=False)
        if df.empty or len(df) < 30:
            return "good", summary, reasons, nifty_close
        df = clean_df(df)
        nifty_close = df["Close"]
        ind = calculate_technical_indicators(df)
        last = ind.iloc[-1]
        prev = ind.iloc[-2]
        cmp_val = float(last["Close"])
        prev_close = float(prev["Close"])
        daily_chg = ((cmp_val - prev_close) / prev_close) * 100.0 if prev_close > 0 else 0.0
        ema20 = float(last["EMA20"])
        ema200 = float(last["EMA200"])
        rsi14 = float(last["RSI14"])
        below_ema20_pct = ((ema20 - cmp_val) / ema20) * 100.0 if ema20 > 0 else 0.0

        summary = {
            "cmp": round(cmp_val, 2),
            "daily_chg": round(daily_chg, 2),
            "ema20": round(ema20, 2),
            "ema200": round(ema200, 2),
            "rsi14": round(rsi14, 1),
        }

        if daily_chg <= -1.25:
            reasons.append(f"Nifty 50 dropped {daily_chg:.2f}% today (panic threshold <= -1.25%).")
        if below_ema20_pct >= 1.2 and rsi14 < 40.0:
            reasons.append(f"Nifty 50 is {below_ema20_pct:.1f}% below 20 EMA with weak RSI ({rsi14:.1f} < 40).")
        elif rsi14 < 35.0:
            reasons.append(f"Nifty 50 RSI fell into high-risk weak zone ({rsi14:.1f} < 35).")
        if len(ind) >= 200 and cmp_val < ema200 * 0.99 and daily_chg <= -0.5:
            reasons.append(f"Nifty 50 trading below 200 EMA (₹{ema200:,.0f}) on negative session.")

        if len(reasons) > 0:
            return "crash", summary, reasons, nifty_close
        if daily_chg < -0.5 or cmp_val < ema20:
            return "bad", summary, reasons, nifty_close
        return "good", summary, reasons, nifty_close
    except Exception as e:
        print(f"[Market Shield] Error evaluating ^NSEI: {e}")
        return "good", summary, reasons, nifty_close


def run_daily_scan():
    ist_now = get_ist_now()
    today_ist = ist_now.strftime("%Y-%m-%d")
    ist_mins = ist_now.hour * 60 + ist_now.minute
    is_manual_dispatch = os.environ.get("GITHUB_EVENT_NAME") == "workflow_dispatch" or "--force-daily" in sys.argv
    is_315_window = (15 * 60) <= ist_mins <= (15 * 60 + 55)

    print("=" * 60)
    print(f"TradeMitra Scanner | IST: {ist_now.strftime('%Y-%m-%d %H:%M IST')} | Manual: {is_manual_dispatch}")
    print("=" * 60)

    telegram_token = (os.environ.get("TELEGRAM_BOT_TOKEN") or "").strip()
    telegram_chat_id = (os.environ.get("TELEGRAM_CHAT_ID") or "").strip()
    alert_locks = fetch_alert_locks()

    # 1. ALWAYS run Open Positions Watchdog (Target / Safety Stop / Breakeven Trail alerts)
    app_data = check_open_positions_watchdog(telegram_token, telegram_chat_id, alert_locks) or {}
    held_symbols = {str(p.get("symbol", "")).upper() for p in app_data.get("openPositions", []) if p.get("symbol")}
    if not telegram_token:
        telegram_token = app_data.get("telegramToken", "")
    if not telegram_chat_id:
        telegram_chat_id = app_data.get("telegramChatId", "")

    # 2. Enforce Fixed 3:15 PM IST Schedule for Daily Buy / Cash Shield Notifications!
    if not is_315_window and not is_manual_dispatch:
        print(f"[Schedule] Outside fixed 3:15 PM daily buy window ({ist_now.strftime('%H:%M IST')}). Only Safety Stop watchdog ran.")
        return

    if not is_manual_dispatch and alert_locks.get("lastDailyBuyDate") == today_ist:
        print(f"[Schedule] Daily 3:15 PM buy/cash alert already dispatched for {today_ist}. Skipping duplicate.")
        return

    # 3. Evaluate Nifty 50 Market Regime & Cash Shield
    regime, nifty_info, shield_reasons, nifty_close = check_nifty_cash_shield()
    print(f"[Market Shield] Nifty: ₹{nifty_info['cmp']} ({nifty_info['daily_chg']}%) | EMA20: ₹{nifty_info['ema20']} | RSI14: {nifty_info['rsi14']} | Regime: {regime.upper()}")

    if regime == "crash":
        reason_lines = "\n".join(f"• {r}" for r in shield_reasons)
        msg = (
            f"🛑 <b>TRADEMITRA 3:15 PM: MARKET UNSAFE — DO NOT INVEST TODAY</b>\n\n"
            f"⚠️ Decision: <b>HOLD 100% CASH TODAY</b>\n"
            f"📊 Nifty 50: <b>₹{nifty_info['cmp']:,.2f} ({nifty_info['daily_chg']:+.2f}%)</b>\n"
            f"📉 20-Day EMA: <b>₹{nifty_info['ema20']:,.2f}</b> | RSI: <b>{nifty_info['rsi14']}</b>\n\n"
            f"💡 <b>Why Avoid Buying Today:</b>\n{reason_lines}\n\n"
            f"👉 <i>Stay safely in cash until Nifty stabilizes above its 20 EMA!</i>"
        )
        if send_telegram_alert(telegram_token, telegram_chat_id, msg):
            set_alert_lock("lastDailyBuyDate", today_ist)
        return

    # 4. Scan liquid NSE universe dynamically (ZERO hardcoded stock fallbacks!)
    qualifying_setups = []
    for ticker in NIFTY_WATCHLIST:
        symbol = ticker.replace(".NS", "")
        if symbol in held_symbols:
            print(f"Skipping {symbol} (already held in portfolio).")
            continue
        try:
            df = yf.download(ticker, period="2y", interval="1d", progress=False)
            if df.empty or len(df) < 200:
                continue

            df = clean_df(df)
            data_ind = calculate_technical_indicators(df, nifty_close=nifty_close)
            signal = evaluate_multi_regime_signal(data_ind, mode="swing", market_regime=regime, current_idx=-1)

            if signal.get('qualifies', False):
                cmp_val = float(data_ind['Close'].iloc[-1])
                target = signal['target_price']
                stop_loss = signal['stop_loss']
                gain_pct = round(((target - cmp_val) / cmp_val) * 100, 2)
                risk_pct = round(((cmp_val - stop_loss) / cmp_val) * 100, 2)

                bt_stats = run_10yr_backtest(df, nifty_close=nifty_close)
                win_rate = float(bt_stats.get('win_rate', 0.0)) if bt_stats.get('total_trades', 0) > 0 else 0.0
                total_tested = int(bt_stats.get('total_trades', 0))
                rs10d = round(float(data_ind['RS10D'].iloc[-1]), 2)
                rsi2 = round(float(data_ind['RSI2'].iloc[-1]), 1)

                print(f"⭐ V4 QUALIFIED: {symbol} | WinRate: {win_rate}% ({total_tested} trades) | RS: {rs10d:+.1f}%")
                qualifying_setups.append({
                    'symbol': symbol,
                    'cmp': cmp_val,
                    'entry_min': round(cmp_val * 0.996, 2),
                    'entry_max': round(cmp_val * 1.003, 2),
                    'target': target,
                    'target_gain_pct': gain_pct,
                    'stop_loss': stop_loss,
                    'stop_loss_pct': risk_pct,
                    'win_rate': win_rate,
                    'total_tested': total_tested,
                    'rs10d': rs10d,
                    'rsi2': rsi2,
                    'hold_days': signal['hold_duration'],
                    'reason': signal['reason']
                })
        except Exception as e:
            print(f"Scan error for {symbol}: {e}")

    qualifying_setups.sort(key=lambda s: (s['win_rate'] >= 65.0, s['rs10d'], -s['rsi2']), reverse=True)

    # 5. Dispatch 3:15 PM Result (Top Qualified Picks OR Strict NO-TRADE Cash Message)
    if qualifying_setups:
        top = qualifying_setups[0]
        runner_up = f"\n🥈 #2 Option: <b>{qualifying_setups[1]['symbol']}</b> (CMP ₹{qualifying_setups[1]['cmp']:.2f}, Target ₹{qualifying_setups[1]['target']:.2f}, SL ₹{qualifying_setups[1]['stop_loss']:.2f})" if len(qualifying_setups) > 1 else ""
        regime_tag = "🛡️ DEFENSIVE LEADER MODE" if regime == "bad" else "🚀 V4 UPTREND DIP"

        msg = (
            f"⏰ <b>TRADEMITRA: 3:15 PM DAILY BUY DECISION ({today_ist})</b>\n\n"
            f"🏢 #1 Top Stock: <b>{top['symbol']}</b> ({regime_tag})\n"
            f"🟢 Best Buy Window: <b>NOW (3:10 PM – 3:25 PM IST Before Close)</b>\n"
            f"💰 Capital Safety Cap: <b>Max 25% of portfolio in 1 stock</b>\n\n"
            f"💵 Buy Range: <b>₹{top['entry_min']:.2f} – ₹{top['entry_max']:.2f}</b>\n"
            f"🎯 Profit Target: <b>₹{top['target']:.2f} (+{top['target_gain_pct']}%)</b>\n"
            f"🛑 Safety Stop: <b>₹{top['stop_loss']:.2f} (-{top['stop_loss_pct']}%)</b>\n"
            f"🛡️ Auto-Trail: <b>Raise stop to Entry+0.3% after +1.8% gain</b>\n"
            f"⏱ Hold Time: <b>{top['hold_days']}</b>\n\n"
            f"📊 <b>Walk-Forward V4 Win Rate:</b> <b>{top['win_rate']}%</b> ({top['total_tested']} real signals) | RS vs Nifty: <b>{top['rs10d']:+.1f}%</b>\n"
            f"💡 <b>Reason:</b> {top['reason']}"
            f"{runner_up}\n\n"
            f"👉 <i>Review in TradeMitra before 3:25 PM!</i>"
        )
        if send_telegram_alert(telegram_token, telegram_chat_id, msg):
            set_alert_lock("lastDailyBuyDate", today_ist)
    else:
        msg = (
            f"🛡️ <b>TRADEMITRA 3:15 PM: NO QUALIFIED SETUP — DO NOT BUY TODAY</b>\n\n"
            f"📊 Nifty 50: <b>₹{nifty_info['cmp']:,.2f} ({nifty_info['daily_chg']:+.2f}%)</b> | Regime: <b>{regime.upper()}</b>\n"
            f"⚠️ Result: <b>0 of {len(NIFTY_WATCHLIST)} NSE stocks passed strict V4 safety checks today.</b>\n\n"
            f"💡 <i>Capital preservation comes first — TradeMitra never forces weak trades. Stay safely in cash until tomorrow's 3:15 PM scan!</i>"
        )
        if send_telegram_alert(telegram_token, telegram_chat_id, msg):
            set_alert_lock("lastDailyBuyDate", today_ist)


if __name__ == "__main__":
    run_daily_scan()
