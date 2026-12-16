"""
Historical Walk-Forward Backtest Validator for NSE Equities (V4 Empirically Verified)
Walks forward bar by bar without look-ahead bias, models 0.18% statutory fees,
breakeven trailing stops (+0.3% after +1.8% gain), and 5-SMA profit-lock exits.
"""
import sys
import os
import pandas as pd
import numpy as np

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from strategy_rules import calculate_technical_indicators, evaluate_swing_signal


def run_10yr_backtest(df: pd.DataFrame, initial_capital: float = 100000.0, risk_pct: float = 1.5, nifty_close: pd.Series = None):
    """Executes a chronological walk-forward V4 simulation across historical daily bars."""
    if hasattr(df, 'columns') and isinstance(df.columns, pd.MultiIndex):
        try:
            df.columns = df.columns.droplevel(1)
        except Exception:
            df.columns = [col[0] if isinstance(col, tuple) else col for col in df.columns]

    data = calculate_technical_indicators(df, nifty_close=nifty_close)
    trades = []
    capital = initial_capital

    if len(data) < 220:
        return {'total_trades': 0, 'win_rate': 0.0, 'status': 'INSUFFICIENT_SAMPLE'}

    i = 200
    while i < len(data) - 2:
        signal = evaluate_swing_signal(data, current_idx=i)
        if signal.get('qualifies'):
            entry_price = float(data['Close'].iloc[i])
            stop_loss = entry_price * 0.965   # -3.5% safety stop
            target_price = entry_price * 1.040  # +4.0% target
            trailed = False

            # Cap allocation at 25% of equity for passive income diversification
            qty = max(1, int((capital * 0.25) / max(1.0, entry_price)))
            exit_triggered = False
            exit_price = entry_price
            exit_reason = ""
            exit_k = i + 1

            for k in range(i + 1, min(len(data), i + 11)):
                bar = data.iloc[k]
                held = k - i
                low = float(bar['Low'])
                high = float(bar['High'])
                close = float(bar['Close'])
                sma5 = float(bar['SMA5']) if pd.notna(bar['SMA5']) else close

                # Conservative collision assumption: check stop first
                if low <= stop_loss:
                    exit_triggered = True
                    exit_price = stop_loss
                    exit_reason = "Trail Stop (+0.3%)" if trailed else "Safety Stop (-3.5%)"
                    exit_k = k
                    break
                if high >= target_price:
                    exit_triggered = True
                    exit_price = target_price
                    exit_reason = "Target Hit (+4.0%)"
                    exit_k = k
                    break
                if not trailed and ((high - entry_price) / entry_price) >= 0.018:
                    stop_loss = entry_price * 1.003
                    trailed = True
                if held >= 2 and close > sma5 and ((close - entry_price) / entry_price) > 0.008:
                    exit_triggered = True
                    exit_price = close
                    exit_reason = "5-SMA Profit Lock"
                    exit_k = k
                    break
                if held == 10 or k == len(data) - 1:
                    exit_triggered = True
                    exit_price = close
                    exit_reason = "Max Hold Exit (10d)"
                    exit_k = k
                    break

            if exit_triggered:
                gross_pnl = (exit_price - entry_price) * qty
                estimated_costs = (entry_price + exit_price) * qty * 0.0009
                net_pnl = gross_pnl - estimated_costs
                capital += net_pnl
                net_pct = ((exit_price - entry_price) / entry_price) * 100.0 - 0.18

                trades.append({
                    'entry_date': str(data.index[i]),
                    'exit_date': str(data.index[exit_k]),
                    'entry_price': entry_price,
                    'exit_price': exit_price,
                    'qty': qty,
                    'bars_held': exit_k - i,
                    'net_pnl': net_pnl,
                    'pnl_pct': net_pct,
                    'reason': exit_reason
                })
                i = exit_k
        i += 1

    total_trades = len(trades)
    if total_trades == 0:
        return {'total_trades': 0, 'win_rate': 0.0, 'status': 'INSUFFICIENT_SAMPLE'}

    winning_trades = [t for t in trades if t['pnl_pct'] > 0]
    losing_trades = [t for t in trades if t['pnl_pct'] <= 0]

    win_rate = (len(winning_trades) / total_trades) * 100.0
    avg_gain = np.mean([t['pnl_pct'] for t in winning_trades]) if winning_trades else 0.0
    avg_loss = abs(np.mean([t['pnl_pct'] for t in losing_trades])) if losing_trades else 0.0
    total_return = ((capital - initial_capital) / initial_capital) * 100.0

    return {
        'total_trades': total_trades,
        'win_rate': round(win_rate, 1),
        'winning_count': len(winning_trades),
        'losing_count': len(losing_trades),
        'avg_gain_pct': round(float(avg_gain), 2),
        'avg_loss_pct': round(float(avg_loss), 2),
        'final_capital': round(capital, 2),
        'total_return_pct': round(total_return, 1),
        'qualifies_70pct_filter': win_rate >= 70.0
    }


if __name__ == "__main__":
    print("V4 Walk-Forward Backtest Engine Loaded Successfully.")
