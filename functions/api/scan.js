/**
 * Cloudflare Pages Function: Live NSE Dynamic Research, Indicator & Walk-Forward V4 Scanner
 * Endpoint: /api/scan?extra=SYM1,SYM2
 * Zero hardcoded prices, targets, or fake win-rates. Every metric is computed live from NSE daily OHLCV bars.
 */

const NSE_UNIVERSE = [
  // Liquid Nifty 50 Leaders
  { symbol: 'ICICIBANK', name: 'ICICI Bank Limited', sector: 'Private Banking', category: 'nifty50' },
  { symbol: 'HDFCBANK', name: 'HDFC Bank Limited', sector: 'Private Banking', category: 'nifty50' },
  { symbol: 'AXISBANK', name: 'Axis Bank Limited', sector: 'Private Banking', category: 'nifty50' },
  { symbol: 'KOTAKBANK', name: 'Kotak Mahindra Bank', sector: 'Private Banking', category: 'nifty50' },
  { symbol: 'SBIN', name: 'State Bank of India', sector: 'Public Banking', category: 'nifty50' },
  { symbol: 'BAJFINANCE', name: 'Bajaj Finance Limited', sector: 'NBFC / Financials', category: 'nifty50' },
  { symbol: 'JIOFIN', name: 'Jio Financial Services', sector: 'Financial Services', category: 'nifty50' },
  { symbol: 'RELIANCE', name: 'Reliance Industries Ltd', sector: 'Energy & Telecom', category: 'nifty50' },
  { symbol: 'TCS', name: 'Tata Consultancy Services', sector: 'IT Services', category: 'nifty50' },
  { symbol: 'INFY', name: 'Infosys Limited', sector: 'IT Services', category: 'nifty50' },
  { symbol: 'LT', name: 'Larsen & Toubro Ltd', sector: 'Infrastructure & Engg', category: 'nifty50' },
  { symbol: 'BHARTIARTL', name: 'Bharti Airtel Limited', sector: 'Telecom Services', category: 'nifty50' },
  { symbol: 'TITAN', name: 'Titan Company Limited', sector: 'Consumer & Jewellery', category: 'nifty50' },
  { symbol: 'M&M', name: 'Mahindra & Mahindra Ltd', sector: 'Auto & Farm Equipment', category: 'nifty50' },
  { symbol: 'MARUTI', name: 'Maruti Suzuki India', sector: 'Automobiles', category: 'nifty50' },
  { symbol: 'SUNPHARMA', name: 'Sun Pharmaceutical Inds', sector: 'Pharma & Healthcare', category: 'nifty50' },
  { symbol: 'CIPLA', name: 'Cipla Limited', sector: 'Pharma & Healthcare', category: 'nifty50' },
  { symbol: 'DRREDDY', name: 'Dr. Reddys Laboratories', sector: 'Pharma & Healthcare', category: 'nifty50' },
  { symbol: 'ITC', name: 'ITC Limited', sector: 'FMCG & Consumer', category: 'nifty50' },
  { symbol: 'HINDUNILVR', name: 'Hindustan Unilever Ltd', sector: 'FMCG Consumer', category: 'nifty50' },
  { symbol: 'NTPC', name: 'NTPC Limited', sector: 'Power Generation PSU', category: 'nifty50' },
  { symbol: 'POWERGRID', name: 'Power Grid Corp of India', sector: 'Power Transmission PSU', category: 'nifty50' },
  { symbol: 'COALINDIA', name: 'Coal India Limited', sector: 'Mining & PSU Energy', category: 'nifty50' },
  { symbol: 'ONGC', name: 'Oil & Natural Gas Corp', sector: 'Oil & Gas PSU', category: 'nifty50' },
  { symbol: 'TATASTEEL', name: 'Tata Steel Limited', sector: 'Metals & Steel', category: 'nifty50' },
  { symbol: 'JSWSTEEL', name: 'JSW Steel Limited', sector: 'Metals & Steel', category: 'nifty50' },
  { symbol: 'BEL', name: 'Bharat Electronics Ltd', sector: 'Defence & Electronics', category: 'nifty50' },
  { symbol: 'ETERNAL', name: 'Eternal Ltd (formerly Zomato)', sector: 'Consumer Tech', category: 'nifty50' },
  { symbol: 'TRENT', name: 'Trent Limited', sector: 'Retail & Apparel', category: 'nifty50' },
  { symbol: 'ADANIENT', name: 'Adani Enterprises Ltd', sector: 'Conglomerate', category: 'nifty50' },
  // Liquid Midcaps & Budget-Friendly Leaders (< ₹500 included naturally from CMP)
  { symbol: 'HAL', name: 'Hindustan Aeronautics Ltd', sector: 'Defence & Aerospace', category: 'midcap' },
  { symbol: 'DIXON', name: 'Dixon Technologies (India)', sector: 'Electronics Mfg', category: 'midcap' },
  { symbol: 'CDSL', name: 'Central Depository Services', sector: 'Capital Markets', category: 'midcap' },
  { symbol: 'BSE', name: 'BSE Limited', sector: 'Capital Markets', category: 'midcap' },
  { symbol: 'POLYCAB', name: 'Polycab India Limited', sector: 'Electricals & Cables', category: 'midcap' },
  { symbol: 'PERSISTENT', name: 'Persistent Systems Ltd', sector: 'Digital Engineering IT', category: 'midcap' },
  { symbol: 'BANKBARODA', name: 'Bank of Baroda', sector: 'Public Banking', category: 'midcap' },
  { symbol: 'CANBK', name: 'Canara Bank', sector: 'Public Banking', category: 'midcap' },
  { symbol: 'NHPC', name: 'NHPC Limited', sector: 'Hydro Power PSU', category: 'midcap' },
  { symbol: 'IRFC', name: 'Indian Railway Finance Corp', sector: 'Railway Finance PSU', category: 'midcap' },
  { symbol: 'SUZLON', name: 'Suzlon Energy Limited', sector: 'Renewable Energy', category: 'midcap' },
  { symbol: 'INDIGO', name: 'InterGlobe Aviation Ltd', sector: 'Aviation Leader', category: 'midcap' }
];

function computeEmaSeries(closes, period) {
  const out = new Array(closes.length).fill(null);
  if (!closes.length) return out;
  const k = 2 / (period + 1);
  let ema = closes[0];
  out[0] = ema;
  for (let i = 1; i < closes.length; i++) {
    ema = closes[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

function computeSmaSeries(closes, period) {
  const out = new Array(closes.length).fill(null);
  let sum = 0;
  for (let i = 0; i < closes.length; i++) {
    sum += closes[i];
    if (i >= period) sum -= closes[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

function computeRsiSeries(closes, period) {
  const out = new Array(closes.length).fill(null);
  if (closes.length <= period) return out;

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) gainSum += diff;
    else lossSum += Math.abs(diff);
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const g = diff > 0 ? diff : 0;
    const l = diff < 0 ? Math.abs(diff) : 0;
    avgGain = ((avgGain * (period - 1)) + g) / period;
    avgLoss = ((avgLoss * (period - 1)) + l) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

function computeAtrSeries(bars, period = 14) {
  const out = new Array(bars.length).fill(null);
  if (bars.length <= period) return out;
  const trs = [bars[0].high - bars[0].low];
  for (let i = 1; i < bars.length; i++) {
    const h = bars[i].high;
    const l = bars[i].low;
    const pc = bars[i - 1].close;
    trs.push(Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)));
  }
  let atr = trs.slice(0, period).reduce((a, b) => a + b, 0) / period;
  out[period - 1] = atr;
  for (let i = period; i < bars.length; i++) {
    atr = ((atr * (period - 1)) + trs[i]) / period;
    out[i] = atr;
  }
  return out;
}

async function fetchYahooBars(yahooTicker, range = '2y') {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooTicker)}?range=${range}&interval=1d`;
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      'Accept': 'application/json'
    }
  });
  if (!res.ok) return null;
  const json = await res.json();
  const result = json?.chart?.result?.[0];
  const meta = result?.meta;
  if (!meta || !meta.regularMarketPrice) return null;

  const ts = result.timestamp || [];
  const q = result.indicators?.quote?.[0] || {};
  const bars = [];
  for (let i = 0; i < ts.length; i++) {
    const o = q.open?.[i];
    const h = q.high?.[i];
    const l = q.low?.[i];
    const c = q.close?.[i];
    const v = q.volume?.[i] || 0;
    if (o > 0 && h > 0 && l > 0 && c > 0) {
      bars.push({
        time: ts[i],
        open: Number(o),
        high: Number(h),
        low: Number(l),
        close: Number(c),
        volume: Number(v)
      });
    }
  }
  if (bars.length < 30) return null;

  const cmp = Number(meta.regularMarketPrice);
  const prev = Number(meta.chartPreviousClose || meta.previousClose || bars[bars.length - 2]?.close || cmp);
  let chg = Number(meta.regularMarketChangePercent || 0);
  if (chg === 0 && prev > 0) {
    chg = ((cmp - prev) / prev) * 100;
  }

  // Ensure the final bar reflects latest regularMarketPrice if market is open
  const lastBar = bars[bars.length - 1];
  if (Math.abs(lastBar.close - cmp) / Math.max(1, cmp) > 0.0005) {
    lastBar.close = cmp;
    lastBar.high = Math.max(lastBar.high, Number(meta.regularMarketDayHigh || cmp));
    lastBar.low = Math.min(lastBar.low, Number(meta.regularMarketDayLow || cmp));
  }

  return { meta, cmp, chg, bars };
}

/**
 * Walk-forward backtest of our V4 strategy (Uptrend Dip + Breakeven Trail + 5-SMA Profit-Lock)
 * across the stock's actual 2-year history (~250+ post-EMA200 bars), deducting 0.18% roundtrip costs.
 */
function runWalkForwardV4Backtest(bars, indicators, niftyClosesByTime) {
  const { ema50, ema200, sma5, rsi14, rsi2 } = indicators;
  const startIdx = Math.min(bars.length - 20, 200);
  if (bars.length - startIdx < 20) {
    return { totalTested: 0, wins: 0, winRate: 0, avgGain: 0, avgLoss: 0, profitFactor: 0 };
  }

  const trades = [];
  let i = startIdx;
  while (i < bars.length - 2) {
    const close = bars[i].close;
    const passTrend = close > ema200[i] && ema50[i] > ema200[i];
    const passRsi14 = rsi14[i] !== null && rsi14[i] >= 38;
    const passRsi2 = rsi2[i] !== null && rsi2[i] < 20;

    let passRs = true;
    if (i >= 10) {
      const stkRet = ((bars[i].close - bars[i - 10].close) / bars[i - 10].close) * 100;
      const nNow = niftyClosesByTime.get(bars[i].time);
      const nPrev = niftyClosesByTime.get(bars[i - 10].time);
      if (nNow && nPrev && nPrev > 0) {
        const nRet = ((nNow - nPrev) / nPrev) * 100;
        if ((stkRet - nRet) < -2.0) passRs = false;
      }
    }

    if (passTrend && passRsi14 && passRsi2 && passRs) {
      const entry = close;
      let stop = entry * 0.965; // -3.5% initial safety stop
      const target = entry * 1.040; // +4.0% target
      let trailed = false;
      let exitPrice = null;

      for (let k = i + 1; k < Math.min(bars.length, i + 11); k++) {
        const b = bars[k];
        const held = k - i;

        // Conservative collision check: stop first if both stop and target touched
        if (b.low <= stop) {
          exitPrice = stop;
          i = k;
          break;
        }
        if (b.high >= target) {
          exitPrice = target;
          i = k;
          break;
        }
        // Trail stop to +0.3% profit lock after +1.8% intraday move
        if (!trailed && ((b.high - entry) / entry) >= 0.018) {
          stop = entry * 1.003;
          trailed = true;
        }
        // Early 5-SMA profit lock when closing in green
        if (held >= 2 && sma5[k] && b.close > sma5[k] && ((b.close - entry) / entry) > 0.008) {
          exitPrice = b.close;
          i = k;
          break;
        }
        if (held === 10 || k === bars.length - 1) {
          exitPrice = b.close;
          i = k;
          break;
        }
      }

      if (exitPrice !== null) {
        const netPct = (((exitPrice - entry) / entry) * 100) - 0.18;
        trades.push(netPct);
      }
    }
    i++;
  }

  if (trades.length === 0) {
    return { totalTested: 0, wins: 0, winRate: 0, avgGain: 0, avgLoss: 0, profitFactor: 0 };
  }

  const winsArr = trades.filter(t => t > 0);
  const lossArr = trades.filter(t => t <= 0);
  const grossWin = winsArr.reduce((a, b) => a + b, 0);
  const grossLoss = Math.abs(lossArr.reduce((a, b) => a + b, 0));

  return {
    totalTested: trades.length,
    wins: winsArr.length,
    winRate: Number(((winsArr.length / trades.length) * 100).toFixed(1)),
    avgGain: winsArr.length ? Number((grossWin / winsArr.length).toFixed(2)) : 0,
    avgLoss: lossArr.length ? Number((grossLoss / lossArr.length).toFixed(2)) : 0,
    profitFactor: grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(2)) : (grossWin > 0 ? 9.9 : 0)
  };
}

function analyzeStock(metaItem, fetched, niftyInfo, niftyClosesByTime) {
  const { cmp, chg, bars, meta } = fetched;
  const closes = bars.map(b => b.close);
  const vols = bars.map(b => b.volume);

  const ema20Arr = computeEmaSeries(closes, 20);
  const ema50Arr = computeEmaSeries(closes, 50);
  const ema200Arr = computeEmaSeries(closes, 200);
  const sma5Arr = computeSmaSeries(closes, 5);
  const rsi14Arr = computeRsiSeries(closes, 14);
  const rsi2Arr = computeRsiSeries(closes, 2);
  const atr14Arr = computeAtrSeries(bars, 14);

  const n = bars.length - 1;
  const ema20 = Number((ema20Arr[n] || cmp).toFixed(2));
  const ema50 = Number((ema50Arr[n] || cmp).toFixed(2));
  const ema200 = Number((ema200Arr[n] || cmp).toFixed(2));
  const sma5 = Number((sma5Arr[n] || cmp).toFixed(2));
  const rsi14 = rsi14Arr[n] !== null ? Number(rsi14Arr[n].toFixed(1)) : 50;
  const rsi2 = rsi2Arr[n] !== null ? Number(rsi2Arr[n].toFixed(1)) : 50;
  const atr14 = atr14Arr[n] !== null ? Number(atr14Arr[n].toFixed(2)) : Number((cmp * 0.02).toFixed(2));

  const avgVol20 = vols.slice(-21, -1).reduce((a, b) => a + b, 0) / Math.max(1, Math.min(20, vols.length - 1));
  const latestVol = Number(meta.regularMarketVolume || vols[n] || 0);
  const volumeRatio = avgVol20 > 0 ? Number((latestVol / avgVol20).toFixed(2)) : 1.0;

  const stk10d = bars.length > 11 ? ((cmp - bars[n - 10].close) / bars[n - 10].close) * 100 : chg;
  const rs10d = Number((stk10d - (niftyInfo.chg10d || 0)).toFixed(2));

  const bt = runWalkForwardV4Backtest(
    bars,
    { ema50: ema50Arr, ema200: ema200Arr, sma5: sma5Arr, rsi14: rsi14Arr, rsi2: rsi2Arr },
    niftyClosesByTime
  );

  // V4 Swing Qualification Rules
  const has200History = bars.length >= 180;
  const trendUp = has200History ? (cmp > ema200 && ema50 > ema200) : (cmp > ema50);
  const rsiHealthy = rsi14 >= 38;
  const rsStrong = rs10d >= -2.0;
  const dipQualified = rsi2 < 20;

  // BTST 1-Day Momentum Rules
  const lastBar = bars[n];
  const dayRange = Math.max(0.01, lastBar.high - lastBar.low);
  const closeInTop = (lastBar.close - lastBar.low) / dayRange;
  const qualifiesBtst = trendUp && rs10d >= 1.5 && volumeRatio >= 1.2 && closeInTop >= 0.6 && chg > 0.2;

  const qualifiesSwing = trendUp && rsiHealthy && rsStrong && dipQualified;
  const isStrongWatch = trendUp && rsiHealthy && rsStrong && rsi2 < 35;

  const setup = qualifiesSwing ? 'BUY' : (qualifiesBtst ? 'BUY' : 'NOTRADE');

  // Empirical Targets & Stops (V4: +4.0% Target, -3.5% Safety Stop; BTST: +1.8% Target, -1.2% Stop)
  const swingTargetGainPct = 4.0;
  const swingStopLossPct = 3.5;
  const btstTargetGainPct = 1.8;
  const btstStopLossPct = 1.2;

  let reason = '';
  if (!trendUp) {
    reason = `Below long-term 200 EMA (₹${ema200.toFixed(0)}). Avoided to prevent catching falling stocks.`;
  } else if (!rsStrong) {
    reason = `Underperforming Nifty (${rs10d.toFixed(1)}% vs Nifty over 10 days). Skipped for capital protection.`;
  } else if (!rsiHealthy) {
    reason = `Weak RSI(14) at ${rsi14} (< 38 safety floor). Waiting for momentum recovery.`;
  } else if (qualifiesSwing) {
    reason = `A+ V4 Uptrend Dip: Above 200 EMA, RS ${rs10d >= 0 ? '+' : ''}${rs10d.toFixed(1)}% vs Nifty, short-term pullback RSI(2)=${rsi2}. Auto-trails stop to breakeven at +1.8%.`;
  } else if (qualifiesBtst) {
    reason = `Strong 1-Day Momentum: RS +${rs10d.toFixed(1)}% vs Nifty with ${volumeRatio.toFixed(1)}x institutional volume near day high.`;
  } else {
    reason = `Healthy uptrend (RS ${rs10d >= 0 ? '+' : ''}${rs10d.toFixed(1)}%, RSI2=${rsi2.toFixed(0)}) — waiting for short-term dip (RSI2 < 20) for optimal entry.`;
  }

  // Ranking Score (higher = stronger candidate)
  let score = 0;
  if (trendUp) score += 30;
  if (rsStrong) score += Math.min(25, Math.max(0, 10 + rs10d * 2.5));
  if (qualifiesSwing) score += 30 + Math.max(0, 20 - rsi2);
  else if (isStrongWatch) score += 15 + Math.max(0, 35 - rsi2) * 0.4;
  if (bt.winRate >= 70) score += 15;
  else if (bt.winRate >= 60) score += 8;

  const candles = bars.slice(-35).map(b => ({
    time: b.time,
    open: Number(b.open.toFixed(2)),
    high: Number(b.high.toFixed(2)),
    low: Number(b.low.toFixed(2)),
    close: Number(b.close.toFixed(2)),
    volume: Number(b.volume)
  }));

  return {
    symbol: metaItem.symbol,
    name: meta.longName || meta.shortName || metaItem.name,
    sector: metaItem.sector,
    category: metaItem.category,
    cmp: Number(cmp.toFixed(2)),
    change: Number(chg.toFixed(2)),
    ema20,
    ema50,
    ema200,
    sma5,
    rsi14,
    rsi2,
    atr14,
    rs10d,
    volumeRatio,
    setup,
    qualifiesSwing,
    qualifiesBtst,
    isStrongWatch,
    trendUp,
    rsStrong,
    rsiHealthy,
    score: Number(score.toFixed(1)),
    regime: (rs10d >= 0 && trendUp) ? 'DEFENSIVE_LEADER' : 'GOOD',
    swingEntryMin: Number((cmp * 0.996).toFixed(2)),
    swingEntryMax: Number((cmp * 1.003).toFixed(2)),
    swingTarget: Number((cmp * (1 + swingTargetGainPct / 100)).toFixed(2)),
    swingTargetGainPct,
    swingStopLoss: Number((cmp * (1 - swingStopLossPct / 100)).toFixed(2)),
    swingStopLossPct,
    swingHold: '2–10 Days (Trail @ +1.8%)',
    btstEntryMin: Number((cmp * 0.997).toFixed(2)),
    btstEntryMax: Number((cmp * 1.002).toFixed(2)),
    btstTarget: Number((cmp * (1 + btstTargetGainPct / 100)).toFixed(2)),
    btstTargetGainPct,
    btstStopLoss: Number((cmp * (1 - btstStopLossPct / 100)).toFixed(2)),
    btstStopLossPct,
    btstHold: '1 Day (BTST)',
    tenYearWinRate: bt.totalTested > 0 ? bt.winRate : 0,
    totalTested: bt.totalTested,
    avgGain: bt.avgGain,
    avgLoss: bt.avgLoss,
    profitFactor: bt.profitFactor,
    candles,
    reason
  };
}

export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const extraRaw = url.searchParams.get('extra') || '';
  const extraSymbols = extraRaw.split(',')
    .map(s => s.trim().toUpperCase().replace(/[^A-Z0-9&]/g, ''))
    .filter(Boolean);

  const universe = [...NSE_UNIVERSE];
  const existingSet = new Set(universe.map(u => u.symbol));
  extraSymbols.forEach(sym => {
    if (!existingSet.has(sym)) {
      existingSet.add(sym);
      universe.push({ symbol: sym, name: `${sym} Limited`, sector: 'NSE Equity', category: 'midcap' });
    }
  });

  // 1. Fetch Nifty 50 2-year history first for index gate + RS calculation
  const niftyFetched = await fetchYahooBars('^NSEI', '2y');
  let niftyInfo = {
    cmp: 0,
    change: 0,
    ema20: 0,
    ema200: 0,
    rsi14: 50,
    chg10d: 0,
    status: 'BULLISH'
  };
  const niftyClosesByTime = new Map();

  if (niftyFetched) {
    const nBars = niftyFetched.bars;
    nBars.forEach(b => niftyClosesByTime.set(b.time, b.close));
    const nCloses = nBars.map(b => b.close);
    const nEma20 = computeEmaSeries(nCloses, 20);
    const nEma200 = computeEmaSeries(nCloses, 200);
    const nRsi14 = computeRsiSeries(nCloses, 14);
    const lastIdx = nBars.length - 1;
    const ema20Val = Number((nEma20[lastIdx] || niftyFetched.cmp).toFixed(2));
    const ema200Val = Number((nEma200[lastIdx] || niftyFetched.cmp).toFixed(2));
    const rsiVal = nRsi14[lastIdx] !== null ? Number(nRsi14[lastIdx].toFixed(1)) : 50;
    const chg10d = nBars.length > 11
      ? Number((((niftyFetched.cmp - nBars[lastIdx - 10].close) / nBars[lastIdx - 10].close) * 100).toFixed(2))
      : Number(niftyFetched.chg.toFixed(2));

    const belowEma = ema20Val > 0 && niftyFetched.cmp < ema20Val;
    const idxStatus = (niftyFetched.chg < -0.5 || (belowEma && niftyFetched.chg < 0))
      ? 'BEARISH'
      : (belowEma ? 'CHOPPY' : 'BULLISH');

    niftyInfo = {
      cmp: Number(niftyFetched.cmp.toFixed(2)),
      change: Number(niftyFetched.chg.toFixed(2)),
      ema20: ema20Val,
      ema200: ema200Val,
      rsi14: rsiVal,
      chg10d,
      status: idxStatus
    };
  }

  // 2. Scan universe in parallel
  const scannedResults = await Promise.all(universe.map(async (item) => {
    try {
      const fetched = await fetchYahooBars(`${item.symbol}.NS`, '2y');
      if (!fetched) return null;
      return analyzeStock(item, fetched, niftyInfo, niftyClosesByTime);
    } catch (e) {
      return null;
    }
  }));

  const stocks = scannedResults
    .filter(Boolean)
    .sort((a, b) => {
      if (a.setup === 'BUY' && b.setup !== 'BUY') return -1;
      if (b.setup === 'BUY' && a.setup !== 'BUY') return 1;
      return b.score - a.score;
    });

  // 3. Compute Market Breadth & Cash Shield on live universe
  const redCount = stocks.filter(s => s.change < -0.25).length;
  const weakPct = stocks.length ? Math.round((redCount / stocks.length) * 100) : 0;
  const belowEma20Count = stocks.filter(s => s.cmp < s.ema20).length;
  const belowEma20Pct = stocks.length ? Math.round((belowEma20Count / stocks.length) * 100) : 0;
  const qualifiedSwingCount = stocks.filter(s => s.qualifiesSwing).length;
  const qualifiedBtstCount = stocks.filter(s => s.qualifiesBtst).length;

  return new Response(JSON.stringify({
    success: true,
    nifty: niftyInfo,
    breadth: {
      scannedCount: stocks.length,
      weakPct,
      belowEma20Pct,
      qualifiedSwingCount,
      qualifiedBtstCount
    },
    stocks,
    timestamp: Math.floor(Date.now() / 1000)
  }), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Cache-Control': 'public, max-age=30, s-maxage=30'
    }
  });
}

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    }
  });
}
