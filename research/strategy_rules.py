"""
Multi-Regime & Dual-Horizon Trading Strategy Rules for NSE Equities (V4 Empirically Verified)
Deterministic, testable algorithms for Good & Bad market conditions,
supporting both 1-Day BTST Momentum and V4 Uptrend Dip Swing.
"""
import pandas as pd
import numpy as np


def _wilder_rsi(series: pd.Series, period: int) -> pd.Series:
    """Computes Wilder's smoothed RSI identically to TradingView / scan.js."""
    delta = series.diff()
    gain = delta.clip(lower=0.0)
    loss = (-delta).clip(lower=0.0)
    avg_gain = gain.ewm(alpha=1.0 / period, adjust=False, min_periods=period).mean()
    avg_loss = loss.ewm(alpha=1.0 / period, adjust=False, min_periods=period).mean()
    rs = avg_gain / (avg_loss + 1e-9)
    return 100.0 - (100.0 / (1.0 + rs))


def calculate_technical_indicators(df: pd.DataFrame, nifty_close: pd.Series = None) -> pd.DataFrame:
    """Calculates EMA20/50/200, SMA5, RSI14, RSI2, ATR14, VolAvg20, and optional RS vs Nifty."""
    data = df.copy()

    data['EMA20'] = data['Close'].ewm(span=20, adjust=False).mean()
    data['EMA50'] = data['Close'].ewm(span=50, adjust=False).mean()
    data['EMA200'] = data['Close'].ewm(span=200, adjust=False).mean()
    data['SMA5'] = data['Close'].rolling(window=5).mean()

    data['RSI14'] = _wilder_rsi(data['Close'], 14)
    data['RSI2'] = _wilder_rsi(data['Close'], 2)

    high_low = data['High'] - data['Low']
    high_close = (data['High'] - data['Close'].shift()).abs()
    low_close = (data['Low'] - data['Close'].shift()).abs()
    tr = pd.concat([high_low, high_close, low_close], axis=1).max(axis=1)
    data['ATR14'] = tr.rolling(window=14).mean()

    data['VolAvg20'] = data['Volume'].rolling(window=20).mean()

    stk_10d = ((data['Close'] - data['Close'].shift(10)) / (data['Close'].shift(10) + 1e-9)) * 100.0
    if nifty_close is not None and not nifty_close.empty:
        aligned_nifty = nifty_close.reindex(data.index, method='ffill')
        nifty_10d = ((aligned_nifty - aligned_nifty.shift(10)) / (aligned_nifty.shift(10) + 1e-9)) * 100.0
        data['RS10D'] = (stk_10d - nifty_10d).fillna(0.0)
    else:
        data['RS10D'] = stk_10d.fillna(0.0)

    return data


def evaluate_multi_regime_signal(df: pd.DataFrame, mode: str = "swing", market_regime: str = "good", current_idx: int = -1):
    """
    Evaluates V4 Swing (Uptrend Dip + Breakeven Trail + 5-SMA Profit-Lock)
    and 1-Day BTST Momentum across Good & Bad market conditions.
    """
    if len(df) < 200:
        return {'qualifies': False, 'reason': 'DATA_INVALID: Less than 200 daily bars'}

    row = df.iloc[current_idx]
    prev_row = df.iloc[current_idx - 1]
    entry_price = float(row['Close'])
    ema50 = float(row['EMA50'])
    ema200 = float(row['EMA200'])
    rsi14 = float(row['RSI14']) if pd.notna(row['RSI14']) else 50.0
    rsi2 = float(row['RSI2']) if pd.notna(row['RSI2']) else 50.0
    rs10d = float(row.get('RS10D', 0.0)) if pd.notna(row.get('RS10D', 0.0)) else 0.0
    vol_avg = float(row['VolAvg20']) if pd.notna(row['VolAvg20']) and row['VolAvg20'] > 0 else 1.0
    vol_ratio = float(row['Volume']) / vol_avg

    if market_regime == "crash":
        return {'qualifies': False, 'reason': 'NO_TRADE: Cash Shield Active. Stay safely in cash.'}

    trend_up = (entry_price > ema200) and (ema50 > ema200)
    if not trend_up:
        return {'qualifies': False, 'reason': 'NO_TRADE: Below long-term 200 EMA uptrend filter'}

    # In defensive/bad market, tighten relative strength requirement strictly to leaders (>= 0%)
    min_rs = 0.0 if market_regime == "bad" else -2.0
    if rs10d < min_rs:
        return {'qualifies': False, 'reason': f'NO_TRADE: Weak Relative Strength ({rs10d:.1f}% vs Nifty)'}

    if rsi14 < 38.0:
        return {'qualifies': False, 'reason': f'NO_TRADE: Weak RSI14 ({rsi14:.1f} < 38.0)'}

    if mode == "1day":
        day_range = max(0.01, float(row['High'] - row['Low']))
        close_in_top = float(entry_price - float(row['Low'])) / day_range
        chg_pct = ((entry_price - float(prev_row['Close'])) / max(0.01, float(prev_row['Close']))) * 100.0
        if rs10d >= 1.5 and vol_ratio >= 1.2 and close_in_top >= 0.6 and chg_pct > 0.2:
            stop_loss = round(entry_price * 0.988, 2)   # -1.2%
            target_price = round(entry_price * 1.018, 2)  # +1.8%
            return {
                'qualifies': True,
                'mode': '1day',
                'regime': market_regime,
                'entry_price': round(entry_price, 2),
                'target_price': target_price,
                'stop_loss': stop_loss,
                'risk_reward': 1.5,
                'hold_duration': '1 Day (Sell Tomorrow Morning 09:30-10:30 IST)',
                'reason': f"Strong 1-Day Momentum: RS +{rs10d:.1f}% vs Nifty with {vol_ratio:.1f}x volume."
            }
        return {'qualifies': False, 'reason': 'NO_TRADE: 1-Day BTST momentum & volume criteria not met'}

    # V4 Swing Mode: Short-term RSI(2) dip inside confirmed 200-EMA uptrend
    max_rsi2 = 15.0 if market_regime == "bad" else 20.0
    if rsi2 < max_rsi2:
        stop_loss = round(entry_price * 0.965, 2)   # -3.5% initial safety stop
        target_price = round(entry_price * 1.040, 2)  # +4.0% target (trails @ +1.8%, exits on >5-SMA profit lock)
        return {
            'qualifies': True,
            'mode': 'swing',
            'regime': market_regime,
            'entry_price': round(entry_price, 2),
            'target_price': target_price,
            'stop_loss': stop_loss,
            'risk_reward': 1.14,
            'hold_duration': '2–10 Days (Trail @ +1.8%)',
            'reason': f"A+ V4 Uptrend Dip: Above 200 EMA, RS {rs10d:+.1f}% vs Nifty, pullback RSI(2)={rsi2:.1f}."
        }

    return {'qualifies': False, 'reason': f'NO_TRADE: Waiting for short-term pullback (RSI2 {rsi2:.1f} >= {max_rsi2})'}


def evaluate_swing_signal(df: pd.DataFrame, current_idx: int = -1, market_regime: str = "good") -> dict:
    """Wrapper for V4 swing setup evaluation."""
    return evaluate_multi_regime_signal(df, mode="swing", market_regime=market_regime, current_idx=current_idx)
