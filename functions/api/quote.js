/**
 * Cloudflare Pages Function: Single Stock Quote + 3-Month Daily OHLCV Candles Proxy
 * Endpoint: /api/quote?symbol=ICICIBANK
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
  const rawSymbol = context.params?.symbol || url.searchParams.get('symbol') || 'ICICIBANK';
  const symbol = rawSymbol.toUpperCase().replace(/[^A-Z0-9^&]/g, '');

  if (!symbol) {
    return new Response(JSON.stringify({ error: 'Missing symbol' }), {
      status: 400,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*'
      }
    });
  }

  const yahooTicker = (symbol === 'NIFTY50' || symbol === 'NSEI' || symbol === '^NSEI') ? '%5ENSEI' : encodeURIComponent(`${symbol}.NS`);
  const targetUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${yahooTicker}?range=3mo&interval=1d`;

  try {
    const response = await fetch(targetUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Accept': 'application/json'
      }
    });

    if (!response.ok) {
      return new Response(JSON.stringify({ error: `Upstream error: ${response.statusText}`, symbol }), {
        status: response.status,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Access-Control-Allow-Origin': '*'
        }
      });
    }

    const data = await response.json();
    const result = data?.chart?.result?.[0];
    const meta = result?.meta;

    if (!meta || !meta.regularMarketPrice) {
      return new Response(JSON.stringify({ error: 'Quote not found', symbol }), {
        status: 404,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Access-Control-Allow-Origin': '*'
        }
      });
    }

    const cmp = Number(meta.regularMarketPrice);
    const prevClose = Number(meta.chartPreviousClose || meta.previousClose || cmp);
    let change = Number(meta.regularMarketChangePercent || 0);
    if (change === 0 && prevClose > 0) {
      change = Number((((cmp - prevClose) / prevClose) * 100).toFixed(2));
    }

    // Build clean daily OHLCV candles array (last 35 sessions) + technical indicators
    const timestamps = result?.timestamp || [];
    const q = result?.indicators?.quote?.[0] || {};
    const candles = [];
    const closes = [];
    const volumes = [];

    for (let i = 0; i < timestamps.length; i++) {
      const o = q.open?.[i];
      const h = q.high?.[i];
      const l = q.low?.[i];
      const c = q.close?.[i];
      const v = q.volume?.[i] || 0;
      if (o > 0 && h > 0 && l > 0 && c > 0) {
        candles.push({
          time: timestamps[i],
          open: Number(o.toFixed(2)),
          high: Number(h.toFixed(2)),
          low: Number(l.toFixed(2)),
          close: Number(c.toFixed(2)),
          volume: Number(v)
        });
        closes.push(Number(c));
        volumes.push(Number(v));
      }
    }

    const ema20 = calcEma(closes, 20);
    const ema50 = calcEma(closes, 50);
    const rsi14 = calcRsi(closes, 14);
    const avgVol20 = volumes.length > 0
      ? volumes.slice(-20).reduce((a, b) => a + b, 0) / Math.min(20, volumes.length)
      : 0;
    const latestVol = Number(meta.regularMarketVolume || volumes[volumes.length - 1] || 0);
    const volumeRatio = avgVol20 > 0 ? Number((latestVol / avgVol20).toFixed(2)) : 1.0;

    const output = {
      success: true,
      symbol,
      ticker: yahooTicker === '%5ENSEI' ? '^NSEI' : `${symbol}.NS`,
      companyName: meta.longName || meta.shortName || null,
      cmp,
      change: Number(change.toFixed(2)),
      dayHigh: Number(meta.regularMarketDayHigh || cmp),
      dayLow: Number(meta.regularMarketDayLow || cmp),
      prevClose,
      volume: latestVol,
      ema20,
      ema50,
      rsi14,
      volumeRatio,
      candles: candles.slice(-35),
      timestamp: Math.floor(Date.now() / 1000)
    };

    return new Response(JSON.stringify(output), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Cache-Control': 'public, max-age=15, s-maxage=15'
      }
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message, symbol }), {
      status: 502,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*'
      }
    });
  }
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
