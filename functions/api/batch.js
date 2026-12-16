/**
 * Cloudflare Pages Function: Batch NSE Quotes + Live Technical Indicators & NIFTY 50 Proxy
 * Endpoint: /api/batch?symbols=NIFTY50,ICICIBANK,RELIANCE,...
 */
function calcEma(values, period) {
  if (!values || values.length === 0) return null;
  const k = 2 / (period + 1);
  let ema = values[0];
  for (let i = 1; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
  }
  return Number(ema.toFixed(2));
}

function calcRsi(closes, period = 14) {
  if (!closes || closes.length <= period) return null;
  let gains = 0;
  let losses = 0;
  for (let i = closes.length - period; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) gains += diff;
    else losses += Math.abs(diff);
  }
  const avgGain = gains / period;
  const avgLoss = losses / period;
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return Number((100 - 100 / (1 + rs)).toFixed(1));
}

export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const rawSymbols = url.searchParams.get('symbols') ||
    'NIFTY50,ICICIBANK,RELIANCE,TCS,HDFCBANK,INFY,LT,BHARTIARTL,SBIN,ITC,ETERNAL,BEL,HAL,CDSL,BANKBARODA';

  const symbolList = rawSymbols.split(',')
    .map(s => s.trim().toUpperCase().replace(/[^A-Z0-9^&]/g, ''))
    .filter(Boolean);

  const quotes = {};

  await Promise.all(symbolList.map(async (sym) => {
    try {
      const yahooTicker = (sym === 'NIFTY50' || sym === 'NSEI' || sym === '^NSEI') ? '%5ENSEI' : encodeURIComponent(`${sym}.NS`);
      const targetUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${yahooTicker}?range=3mo&interval=1d`;
      const res = await fetch(targetUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          'Accept': 'application/json'
        }
      });
      if (res.ok) {
        const json = await res.json();
        const result = json?.chart?.result?.[0];
        const meta = result?.meta;
        if (meta && meta.regularMarketPrice) {
          const cmp = Number(meta.regularMarketPrice);
          const prev = Number(meta.chartPreviousClose || meta.previousClose || cmp);
          let change = Number(meta.regularMarketChangePercent || 0);
          if (change === 0 && prev > 0) {
            change = Number((((cmp - prev) / prev) * 100).toFixed(2));
          }

          const rawCloses = (result?.indicators?.quote?.[0]?.close || []).filter(c => typeof c === 'number' && c > 0);
          const rawVols = (result?.indicators?.quote?.[0]?.volume || []).filter(v => typeof v === 'number' && v >= 0);
          const ema20 = calcEma(rawCloses, 20);
          const rsi14 = calcRsi(rawCloses, 14);
          const avgVol20 = rawVols.length > 0
            ? rawVols.slice(-20).reduce((a, b) => a + b, 0) / Math.min(20, rawVols.length)
            : 0;
          const latestVol = Number(meta.regularMarketVolume || rawVols[rawVols.length - 1] || 0);
          const volumeRatio = avgVol20 > 0 ? Number((latestVol / avgVol20).toFixed(2)) : 1.0;

          const outKey = (sym === '^NSEI' || sym === 'NSEI') ? 'NIFTY50' : sym;
          quotes[outKey] = {
            symbol: outKey,
            cmp,
            change: Number(change.toFixed(2)),
            dayHigh: Number(meta.regularMarketDayHigh || cmp),
            dayLow: Number(meta.regularMarketDayLow || cmp),
            volume: latestVol,
            ema20,
            rsi14,
            volumeRatio
          };
        }
      }
    } catch (e) {
      // Ignore individual ticker error
    }
  }));

  return new Response(JSON.stringify({
    success: true,
    quotes,
    count: Object.keys(quotes).length,
    timestamp: Math.floor(Date.now() / 1000)
  }), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Cache-Control': 'public, max-age=5, s-maxage=5'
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
