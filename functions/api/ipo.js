/**
 * Cloudflare Pages Function: Live Indian IPO Research & Subscription Feed
 * Endpoint: /api/ipo
 * Sources:
 *  - NSE India current open issues (/api/ipo-current-issue)
 *  - NSE India forthcoming issues (/api/all-upcoming-issues?category=ipo)
 *  - Chittorgarh Mainboard + SME calendar (Fresh % vs OFS %, dates, size)
 *  - IPOs.markets official NSE/BSE subscription feed (QIB / NII / Retail multipliers)
 */

function getIstDateInfo() {
  const now = new Date();
  const istMs = now.getTime() + 5.5 * 60 * 60 * 1000;
  const ist = new Date(istMs);
  const year = ist.getUTCFullYear();
  const month = ist.getUTCMonth() + 1;
  const day = ist.getUTCDate();
  const yyyyMmDd = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const fyStart = month >= 4 ? year : year - 1;
  const fyEndShort = String((fyStart + 1) % 100).padStart(2, '0');
  const fy = `${fyStart}-${fyEndShort}`;
  return { year, month, day, yyyyMmDd, fy };
}

function normalizeName(raw = '') {
  return String(raw)
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;|&/gi, ' ')
    .replace(/\b(and|the|ipo|limited|ltd\.?|private|pvt\.?|india|\(india\)|holdings?|industries|enterprises?)\b/gi, ' ')
    .replace(/[^a-z0-9]/gi, '')
    .toLowerCase()
    .replace(/s+$/, '')
    .trim();
}

function findMatchingKey(ipoMap, key, openIso, priceBandRaw) {
  if (ipoMap.has(key)) return key;
  const targetPrice = parseUpperBand(priceBandRaw);
  for (const [existingKey, existingVal] of ipoMap.entries()) {
    if (existingKey.startsWith(key) || key.startsWith(existingKey)) {
      if (Math.min(existingKey.length, key.length) >= 6) return existingKey;
    }
    if (openIso && existingVal.openIso === openIso && targetPrice && parseUpperBand(existingVal.priceBandRaw) === targetPrice) {
      if (existingKey.slice(0, 5) === key.slice(0, 5)) return existingKey;
    }
  }
  return key;
}

function stripHtml(raw = '') {
  return String(raw).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function parseUpperBand(priceStr = '') {
  const nums = String(priceStr).match(/\d+(?:\.\d+)?/g);
  if (!nums || nums.length === 0) return null;
  const last = parseFloat(nums[nums.length - 1]);
  return Number.isFinite(last) ? last : null;
}

function formatPriceBand(priceStr = '') {
  if (!priceStr || /tba/i.test(priceStr)) return 'TBA';
  const nums = String(priceStr).match(/\d+(?:\.\d+)?/g);
  if (!nums || nums.length === 0) return priceStr;
  if (nums.length === 1) return `₹${Number(nums[0]).toLocaleString('en-IN')}`;
  const low = Number(nums[0]).toLocaleString('en-IN');
  const high = Number(nums[nums.length - 1]).toLocaleString('en-IN');
  return `₹${low} – ₹${high}`;
}

function parseDmyDateToIso(dmy = '') {
  // Converts "03-Dec-2026" or "2026-12-03T..." to "2026-12-03"
  if (!dmy) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(dmy)) return dmy.slice(0, 10);
  const months = {
    jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
    jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12'
  };
  const m = String(dmy).trim().match(/^(\d{1,2})[- ]([A-Za-z]{3})[- ](\d{4})/);
  if (!m) return '';
  const dd = String(m[1]).padStart(2, '0');
  const mm = months[m[2].toLowerCase()] || '01';
  return `${m[3]}-${mm}-${dd}`;
}

function buildResearchVerdict(item) {
  const isSme = item.board === 'SME';
  const freshPct = item.freshPct !== null && item.freshPct !== undefined ? Number(item.freshPct) : null;
  const ofsPct = item.ofsPct !== null && item.ofsPct !== undefined ? Number(item.ofsPct) : null;
  const issueSizeCr = item.issueSizeCr !== null && item.issueSizeCr !== undefined ? Number(item.issueSizeCr) : null;
  const qib = item.qibTimes !== null && item.qibTimes !== undefined ? Number(item.qibTimes) : null;
  const total = item.totalTimes !== null && item.totalTimes !== undefined ? Number(item.totalTimes) : null;
  const upperPrice = parseUpperBand(item.priceBandRaw || item.priceBand);
  const isOpen = item.status === 'OPEN';

  let verdict = 'CAUTION';
  let verdictLabel = 'CAUTION (Check Day-3 QIB)';
  let verdictClass = 'caution';
  let rationaleParts = [];
  let longTermOutlook = '';
  let risks = '';

  if (freshPct !== null) {
    if (freshPct >= 75) {
      rationaleParts.push(`${freshPct.toFixed(0)}% Fresh Issue — most IPO capital goes directly into company growth/debt reduction.`);
    } else if (ofsPct !== null && ofsPct >= 90) {
      rationaleParts.push(`100% / High Offer For Sale (${ofsPct.toFixed(0)}% OFS) — IPO proceeds go to exiting shareholders, not company expansion.`);
    } else if (ofsPct !== null) {
      rationaleParts.push(`Mixed issue (${freshPct.toFixed(0)}% Fresh Issue, ${ofsPct.toFixed(0)}% OFS).`);
    }
  }

  if (issueSizeCr !== null && issueSizeCr > 0) {
    rationaleParts.push(`Issue size: ₹${issueSizeCr.toLocaleString('en-IN')} Cr.`);
  }

  if (isOpen && (qib !== null || total !== null)) {
    const qStr = qib !== null ? `${qib.toFixed(2)}×` : 'N/A';
    const tStr = total !== null ? `${total.toFixed(2)}×` : 'N/A';
    rationaleParts.push(`Live NSE/BSE demand: Total ${tStr} | QIB Institutions ${qStr}.`);
  }

  if (isSme) {
    verdict = 'CAUTION';
    verdictLabel = 'SME IPO (High Risk / ₹1L+ Lot)';
    verdictClass = 'caution';
    longTermOutlook = 'SME issues require ₹1,00,000+ minimum lot size and have low post-listing liquidity. Prefer Mainboard IPOs for safer long-term retail investing.';
    risks = 'Lower institutional coverage, strict lot-size exit rules on SME exchange, and higher volatility.';
  } else {
    // Mainboard Long-Term Evaluation
    if (ofsPct !== null && ofsPct >= 90) {
      if (qib !== null && qib < 1.0 && item.closingIso && item.closingIso <= item.todayIso) {
        verdict = 'AVOID';
        verdictLabel = 'AVOID (100% OFS & Weak QIB)';
        verdictClass = 'avoid';
      } else {
        verdict = 'CAUTION';
        verdictLabel = qib !== null && qib >= 2.0 ? 'CAUTION (100% OFS / Institutional Demand)' : 'CAUTION (100% Promoter/PE Exit)';
        verdictClass = 'caution';
      }
      longTermOutlook = 'Because virtually the entire IPO is Offer For Sale (OFS), watch post-listing QIB holding and quarterly margins before committing large long-term capital.';
      risks = 'Zero growth capital enters the business from the IPO; heavy PE/promoter stake sale overhang.';
    } else if (freshPct !== null && freshPct >= 70 && (!issueSizeCr || issueSizeCr >= 150)) {
      if (qib !== null && qib >= 2.0) {
        verdict = 'APPLY';
        verdictLabel = 'APPLY (Strong Fresh Issue + QIB)';
        verdictClass = 'apply';
      } else {
        verdict = 'APPLY';
        verdictLabel = isOpen ? 'APPLY (On Final Day if QIB > 2×)' : 'APPLY (High Fresh Capital Quality)';
        verdictClass = 'apply';
      }
      longTermOutlook = 'Strong capital structure for long-term wealth creation: high Fresh Issue % directly funds business expansion, capacity, or debt repayment.';
      risks = isOpen && (qib === null || qib < 2)
        ? 'Live QIB subscription is still below 2× — wait until closing day afternoon (1–2 PM) to confirm institutional demand before submitting UPI mandate.'
        : 'Monitor valuation multiples and post-listing earnings execution over 4–8 quarters.';
    } else {
      verdict = 'CAUTION';
      verdictLabel = 'CAUTION (Mixed Issue / Track QIB)';
      verdictClass = 'caution';
      longTermOutlook = 'Moderate long-term profile with notable secondary share sale (OFS). Apply selectively on the final day only if QIB subscription crosses 2×–3×.';
      risks = 'Significant OFS component and moderate institutional bid visibility so far.';
    }
  }

  const bestPrice = upperPrice
    ? `₹${upperPrice.toLocaleString('en-IN')} (Always tick "Cut-Off Price")`
    : 'Cut-Off Price (Upper Band)';

  const bestDay = verdict === 'AVOID'
    ? 'Skip / Do Not Apply'
    : (item.closingDate
      ? `Closing Day (${item.closingDate}) between 1:00 PM – 2:30 PM (check QIB > 2×)`
      : 'Day 2 or Day 3 (Before 2:00 PM)');

  return {
    verdict,
    verdictLabel,
    verdictClass,
    bestPrice,
    bestDay,
    rationale: rationaleParts.join(' ') || 'Live exchange issue tracked via NSE & Chittorgarh.',
    longTermOutlook,
    risks
  };
}

export async function onRequestGet() {
  const { year, month, yyyyMmDd, fy } = getIstDateInfo();
  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Accept': 'application/json, text/plain, */*',
    'Accept-Language': 'en-US,en;q=0.9',
    'Referer': 'https://www.nseindia.com/'
  };

  const chittorUrl = `https://webnodejs.chittorgarh.com/cloud/report/data-read/82/1/${month}/${year}/${fy}/0/all`;

  const [nseCurrRes, nseUpcRes, chittorRes, iposMarketsRes] = await Promise.allSettled([
    fetch('https://www.nseindia.com/api/ipo-current-issue', { headers }),
    fetch('https://www.nseindia.com/api/all-upcoming-issues?category=ipo', { headers }),
    fetch(chittorUrl, {
      headers: {
        'User-Agent': headers['User-Agent'],
        'Accept': 'application/json',
        'Referer': 'https://www.chittorgarh.com/'
      }
    }),
    fetch('https://ipos.markets/api/v1/subscription', {
      headers: { 'User-Agent': headers['User-Agent'], 'Accept': 'application/json' }
    })
  ]);

  let nseCurrent = [];
  let nseUpcoming = [];
  let chittorRows = [];
  let marketsIssues = [];

  try {
    if (nseCurrRes.status === 'fulfilled' && nseCurrRes.value.ok) {
      const json = await nseCurrRes.value.json();
      if (Array.isArray(json)) nseCurrent = json;
    }
  } catch (e) {}

  try {
    if (nseUpcRes.status === 'fulfilled' && nseUpcRes.value.ok) {
      const json = await nseUpcRes.value.json();
      if (Array.isArray(json)) nseUpcoming = json;
    }
  } catch (e) {}

  try {
    if (chittorRes.status === 'fulfilled' && chittorRes.value.ok) {
      const json = await chittorRes.value.json();
      if (Array.isArray(json.reportTableData)) chittorRows = json.reportTableData;
    }
  } catch (e) {}

  try {
    if (iposMarketsRes.status === 'fulfilled' && iposMarketsRes.value.ok) {
      const json = await iposMarketsRes.value.json();
      if (Array.isArray(json.issues)) marketsIssues = json.issues;
    }
  } catch (e) {}

  // Map ipos.markets by normalized name & symbol
  const marketsByKey = new Map();
  const marketsBySym = new Map();
  for (const m of marketsIssues) {
    if (m.status !== 'open' && m.status !== 'upcoming') continue;
    if (m.symbol) marketsBySym.set(m.symbol.toUpperCase(), m);
    if (m.name) marketsByKey.set(normalizeName(m.name), m);
  }

  // Fetch category-level QIB/NII/Retail breakdown for currently open issues
  const openMarketItems = marketsIssues.filter(m => m.status === 'open').slice(0, 10);
  const categoryDetailsBySym = new Map();
  await Promise.allSettled(
    openMarketItems.map(async (m) => {
      if (!m.path) return;
      try {
        const res = await fetch(`https://ipos.markets${m.path}`, {
          headers: { 'User-Agent': headers['User-Agent'], 'Accept': 'application/json' }
        });
        if (res.ok) {
          const detail = await res.json();
          if (detail.symbol) categoryDetailsBySym.set(detail.symbol.toUpperCase(), detail);
          if (detail.name) categoryDetailsBySym.set(normalizeName(detail.name), detail);
        }
      } catch (e) {}
    })
  );

  // Unified Map keyed by normalized company name
  const ipoMap = new Map();

  // 1. Seed with Chittorgarh open & upcoming records (>= today IST)
  for (const row of chittorRows) {
    const closeIso = parseDmyDateToIso(row['~IssueCloseDate'] || row['Closing Date']);
    const openIso = parseDmyDateToIso(row['~Issue_Open_Date'] || row['Opening Date']);
    if (!closeIso || closeIso < yyyyMmDd) continue;

    // Clean company title (remove trailing anchor / badge)
    const rawComp = stripHtml(row.Company || row['~IPO'] || '').replace(/\s+[OCU]\s*$/i, '').trim();
    const key = normalizeName(rawComp);
    if (!key) continue;

    const isOpen = openIso && openIso <= yyyyMmDd && closeIso >= yyyyMmDd;
    const catRaw = (row['Issue Category'] || 'Mainboard').trim();
    const board = /sme/i.test(catRaw) ? 'SME' : 'Mainboard';
    const sizeCr = parseFloat(String(row['Total Issue Amount (Incl.Firm reservations) (Rs.cr.)'] || row['Issue Amount (Rs.cr.)'] || '').replace(/,/g, '')) || null;
    const freshPct = row['Fresh Capital as % of Issue Amount'] !== '' && row['Fresh Capital as % of Issue Amount'] !== undefined
      ? parseFloat(row['Fresh Capital as % of Issue Amount'])
      : null;
    const ofsPct = row['Offer for sale as % of Issue Amount'] !== '' && row['Offer for sale as % of Issue Amount'] !== undefined
      ? parseFloat(row['Offer for sale as % of Issue Amount'])
      : null;

    ipoMap.set(key, {
      id: `ipo_${key}`,
      symbol: (row['~nse_symbol'] || '').toUpperCase() || null,
      name: rawComp,
      board,
      exchange: row['Listing at'] || 'BSE, NSE',
      openDate: row['Opening Date'] || '',
      closingDate: row['Closing Date'] || '',
      openIso,
      closingIso: closeIso,
      todayIso: yyyyMmDd,
      status: isOpen ? 'OPEN' : 'UPCOMING',
      priceBandRaw: row['Issue Price (Rs.)'] || '',
      priceBand: formatPriceBand(row['Issue Price (Rs.)'] || ''),
      issueSizeCr: sizeCr,
      issueSize: sizeCr ? `₹${sizeCr.toLocaleString('en-IN')} Cr` : 'TBA',
      freshPct,
      ofsPct,
      totalTimes: null,
      qibTimes: null,
      niiTimes: null,
      riiTimes: null
    });
  }

  // 2. Enrich / add from NSE Current Open Issues
  for (const nse of nseCurrent) {
    const rawKey = normalizeName(nse.companyName);
    if (!rawKey) continue;
    const nseOpenIso = parseDmyDateToIso(nse.issueStartDate);
    const key = findMatchingKey(ipoMap, rawKey, nseOpenIso, nse.issuePrice);
    const existing = ipoMap.get(key) || {};
    const nseTotal = nse.noOfTotalMeantcons ? parseFloat(nse.noOfTotalMeantcons) : (nse.noOfTime ? parseFloat(nse.noOfTime) : null);
    const openIso = nseOpenIso || existing.openIso || '';
    const closeIso = parseDmyDateToIso(nse.issueEndDate) || existing.closingIso || '';

    ipoMap.set(key, {
      ...existing,
      id: existing.id || `ipo_${key}`,
      symbol: (nse.symbol || existing.symbol || '').toUpperCase() || null,
      name: nse.companyName || existing.name,
      board: existing.board || ((nse.segment === 'SME' || nse.series === 'SME') ? 'SME' : 'Mainboard'),
      exchange: existing.exchange || 'NSE, BSE',
      openDate: nse.issueStartDate || existing.openDate || '',
      closingDate: nse.issueEndDate || existing.closingDate || '',
      openIso,
      closingIso: closeIso,
      todayIso: yyyyMmDd,
      status: 'OPEN',
      priceBandRaw: existing.priceBandRaw || nse.issuePrice || '',
      priceBand: existing.priceBand && existing.priceBand !== 'TBA' ? existing.priceBand : formatPriceBand(nse.issuePrice || ''),
      issueSizeCr: existing.issueSizeCr || null,
      issueSize: existing.issueSize || (nse.issueSize ? `${Number(nse.issueSize).toLocaleString('en-IN')} Shares` : 'TBA'),
      freshPct: existing.freshPct !== undefined ? existing.freshPct : null,
      ofsPct: existing.ofsPct !== undefined ? existing.ofsPct : null,
      totalTimes: Number.isFinite(nseTotal) ? Number(nseTotal.toFixed(2)) : (existing.totalTimes ?? null)
    });
  }

  // 3. Enrich / add from NSE Upcoming Issues
  for (const nse of nseUpcoming) {
    const rawKey = normalizeName(nse.companyName);
    if (!rawKey) continue;
    const nseOpenIso = parseDmyDateToIso(nse.issueStartDate);
    const key = findMatchingKey(ipoMap, rawKey, nseOpenIso, nse.issuePrice);
    const existing = ipoMap.get(key) || {};
    const openIso = nseOpenIso || existing.openIso || '';
    const closeIso = parseDmyDateToIso(nse.issueEndDate) || existing.closingIso || '';
    if (closeIso && closeIso < yyyyMmDd) continue;
    const isOpen = existing.status === 'OPEN' || (openIso && openIso <= yyyyMmDd && closeIso >= yyyyMmDd);

    ipoMap.set(key, {
      ...existing,
      id: existing.id || `ipo_${key}`,
      symbol: (nse.symbol || existing.symbol || '').toUpperCase() || null,
      name: nse.companyName || existing.name,
      board: existing.board || (nse.series === 'SME' ? 'SME' : 'Mainboard'),
      exchange: existing.exchange || 'NSE, BSE',
      openDate: nse.issueStartDate || existing.openDate || '',
      closingDate: nse.issueEndDate || existing.closingDate || '',
      openIso,
      closingIso: closeIso,
      todayIso: yyyyMmDd,
      status: isOpen ? 'OPEN' : 'UPCOMING',
      priceBandRaw: existing.priceBandRaw || nse.issuePrice || '',
      priceBand: existing.priceBand && existing.priceBand !== 'TBA' ? existing.priceBand : formatPriceBand(nse.issuePrice || ''),
      issueSizeCr: existing.issueSizeCr || null,
      issueSize: existing.issueSize || (nse.issueSize ? `${Number(nse.issueSize).toLocaleString('en-IN')} Shares` : 'TBA'),
      freshPct: existing.freshPct !== undefined ? existing.freshPct : null,
      ofsPct: existing.ofsPct !== undefined ? existing.ofsPct : null
    });
  }

  // 4. Enrich with IPOs.markets category-wise subscription breakdown
  const finalList = Array.from(ipoMap.values()).map((item) => {
    const key = normalizeName(item.name);
    const mSummary = (item.symbol && marketsBySym.get(item.symbol)) || marketsByKey.get(key);
    const mDetail = (item.symbol && categoryDetailsBySym.get(item.symbol)) || categoryDetailsBySym.get(key);

    if (mSummary && (item.totalTimes === null || item.totalTimes === undefined) && mSummary.total_times !== null && mSummary.total_times !== undefined) {
      item.totalTimes = Number(mSummary.total_times);
    }
    if (mSummary && !item.symbol && mSummary.symbol) {
      item.symbol = mSummary.symbol.toUpperCase();
    }
    if (mDetail && mDetail.categories) {
      const cats = mDetail.categories;
      if (cats.QIB && cats.QIB.times !== null && cats.QIB.times !== undefined) item.qibTimes = Number(cats.QIB.times);
      if (cats.NII && cats.NII.times !== null && cats.NII.times !== undefined) item.niiTimes = Number(cats.NII.times);
      if (cats.RII && cats.RII.times !== null && cats.RII.times !== undefined) item.riiTimes = Number(cats.RII.times);
      if (mDetail.total_times !== null && mDetail.total_times !== undefined) item.totalTimes = Number(mDetail.total_times);
    }

    const analysis = buildResearchVerdict(item);
    const upper = parseUpperBand(item.priceBandRaw || item.priceBand);
    const estLotSize = upper
      ? (item.board === 'SME' ? Math.max(100, Math.round(120000 / upper)) : Math.max(1, Math.round(14500 / upper)))
      : null;
    const minInv = estLotSize && upper ? estLotSize * upper : (item.board === 'SME' ? 120000 : 14500);

    const hasQib = typeof item.qibTimes === 'number' && Number.isFinite(item.qibTimes);
    const hasTotal = typeof item.totalTimes === 'number' && Number.isFinite(item.totalTimes);

    let qibLabel = 'Opens Soon';
    if (item.status === 'OPEN') {
      if (hasQib) {
        const totalNum = hasTotal ? item.totalTimes : item.qibTimes;
        qibLabel = `QIB ${item.qibTimes.toFixed(2)}× | Total ${totalNum.toFixed(2)}×`;
      } else if (hasTotal) {
        qibLabel = `Total ${item.totalTimes.toFixed(2)}× (Live)`;
      } else {
        qibLabel = 'Live Bidding Active';
      }
    }

    const hasFresh = typeof item.freshPct === 'number' && Number.isFinite(item.freshPct);
    const hasOfs = typeof item.ofsPct === 'number' && Number.isFinite(item.ofsPct);
    const issueTypeTag = hasFresh
      ? (item.freshPct >= 99 ? '100% Fresh Issue' : ((hasOfs && item.ofsPct >= 99) ? '100% OFS' : `${item.freshPct.toFixed(0)}% Fresh / ${(hasOfs ? item.ofsPct : 100 - item.freshPct).toFixed(0)}% OFS`))
      : item.board;

    return {
      id: item.id,
      symbol: item.symbol || '',
      name: item.name,
      board: item.board,
      sector: `${item.board} IPO • ${item.exchange}`,
      status: item.status,
      issueDates: item.openDate && item.closingDate ? `${item.openDate} to ${item.closingDate}` : 'Dates TBA',
      openDate: item.openDate,
      closingDate: item.closingDate,
      priceBand: item.priceBand || 'TBA',
      lotSize: estLotSize,
      minInvestment: Math.round(minInv),
      issueSize: item.issueSizeCr ? `${item.issueSize} (${issueTypeTag})` : item.issueSize,
      qibSubscription: qibLabel,
      qibTimes: item.qibTimes,
      totalTimes: item.totalTimes,
      niiTimes: item.niiTimes,
      riiTimes: item.riiTimes,
      freshPct: item.freshPct,
      ofsPct: item.ofsPct,
      ...analysis
    };
  });

  // Sort: OPEN first (Mainboard before SME, then highest Total/Fresh), then UPCOMING by opening date ascending
  finalList.sort((a, b) => {
    if (a.status !== b.status) return a.status === 'OPEN' ? -1 : 1;
    if (a.board !== b.board) return a.board === 'Mainboard' ? -1 : 1;
    const da = parseDmyDateToIso(a.openDate) || '9999-12-31';
    const db = parseDmyDateToIso(b.openDate) || '9999-12-31';
    if (da !== db) return da.localeCompare(db);
    return (b.totalTimes || 0) - (a.totalTimes || 0);
  });

  const openCount = finalList.filter(i => i.status === 'OPEN').length;
  const upcomingCount = finalList.filter(i => i.status === 'UPCOMING').length;

  return new Response(JSON.stringify({
    success: true,
    asOfDateIST: yyyyMmDd,
    openCount,
    upcomingCount,
    totalCount: finalList.length,
    ipos: finalList,
    sources: ['NSE India', 'Chittorgarh', 'IPOs.markets'],
    timestamp: Math.floor(Date.now() / 1000)
  }), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Cache-Control': 'public, max-age=120, s-maxage=120'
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
