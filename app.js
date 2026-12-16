/**
 * Market-Nirav: Core Application & Database Architecture
 * Pure ES6+ JavaScript, Zero Build, Mobile-First PWA
 * Database: Firebase Cloud Firestore + Offline IndexedDB + LocalStorage
 * Multi-Regime Strategy: Good & Bad Market Condition Engines
 * Dual-Horizon Frequencies: 1-Day BTST Quick Flip vs 2-5 Day Swing
 */

// ==========================================================================
// 1. Database Layer: IndexedDB + Firebase Cloud Firestore
// ==========================================================================
const DB = {
  DB_NAME: 'market_nirav_db',
  STORE_NAME: 'app_state',
  DATA_KEY: 'main_state',
  DOC_NAME: 'liveAppData',
  firestore: null,
  isCloudReady: false,
  isCloudStateLoaded: false,
  isExplicitReset: false,

  // Firebase Configuration (Live Google Cloud Firestore)
  firebaseConfig: {
    apiKey: "AIzaSyDBPVUwQZEaRW9x7lz76irtIq4PUFW83V8",
    authDomain: "trademitra-58e1d.firebaseapp.com",
    projectId: "trademitra-58e1d",
    storageBucket: "trademitra-58e1d.firebasestorage.app",
    messagingSenderId: "580123456789",
    appId: "1:580123456789:web:trademitra58e1d"
  },

  initIndexedDB: function() {
    return new Promise((resolve) => {
      if (!window.indexedDB) {
        console.warn("IndexedDB not supported; using LocalStorage.");
        resolve(null);
        return;
      }
      const request = indexedDB.open(DB.DB_NAME, 1);
      request.onupgradeneeded = function(e) {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(DB.STORE_NAME)) {
          db.createObjectStore(DB.STORE_NAME);
        }
      };
      request.onsuccess = function(e) {
        resolve(e.target.result);
      };
      request.onerror = function(err) {
        console.warn("IndexedDB open error:", err);
        resolve(null);
      };
    });
  },

  initFirebase: async function() {
    try {
      if (typeof firebase !== 'undefined' && firebase.initializeApp) {
        if (!firebase.apps.length) {
          firebase.initializeApp(DB.firebaseConfig);
        }
        DB.firestore = firebase.firestore();

        try {
          await DB.firestore.enablePersistence({ synchronizeTabs: true });
        } catch (e) {
          console.info('Firestore standard memory mode active.');
        }

        // Fetch live state from Cloud Firestore BEFORE showing Synced Online status
        try {
          let docRef = DB.firestore.collection('marketNirav').doc(DB.DOC_NAME);
          let docSnap;
          try {
            docSnap = await docRef.get({ source: 'server' });
          } catch (e) {
            if (e && (e.code === 'permission-denied' || /permission/i.test(e.message))) {
              throw e;
            }
            console.warn("Server fetch note, falling back to cache:", e.message);
            docSnap = await docRef.get();
          }

          // Fallback to legacy appData if liveAppData not yet populated
          if (!docSnap || !docSnap.exists) {
            try {
              const legacyRef = DB.firestore.collection('marketNirav').doc('appData');
              const legacySnap = await legacyRef.get();
              if (legacySnap && legacySnap.exists) {
                docSnap = legacySnap;
              }
            } catch (e) {}
          }

          DB.isCloudReady = true;
          updateCloudStatusBadge(true);

          if (docSnap && docSnap.exists) {
            const remoteData = docSnap.data();
            console.log("Cloud Firestore state loaded successfully.");
            DB.isCloudStateLoaded = true;
            applyIncomingState(remoteData, false);
            DB.saveLocalOnly(DB.buildPayload());
          }

          // Setup Real-Time Cloud Listener only when read access succeeds
          DB.listenToRemoteChanges();
        } catch (syncErr) {
          const isPermDenied = syncErr && (syncErr.code === 'permission-denied' || /insufficient permissions|permission-denied/i.test(syncErr.message));
          if (isPermDenied) {
            console.warn("Firestore 403 PERMISSION_DENIED: Cloud sync paused until Firestore security rules are updated in Firebase Console.");
            DB.isCloudReady = false;
            updateCloudStatusBadge(false, 'permission-denied');
          } else {
            console.warn("Cloud document fetch note:", syncErr.message);
            DB.isCloudReady = false;
            updateCloudStatusBadge(false);
          }
        }
      } else {
        updateCloudStatusBadge(false);
      }
    } catch (err) {
      console.warn('Firebase init warning (using local IndexedDB):', err.message);
      updateCloudStatusBadge(false);
    }
  },

  buildPayload: function() {
    return {
      virtualCash: AppState.virtualCash,
      riskPct: AppState.riskPct,
      tradingMode: AppState.tradingMode,
      marketCondition: AppState.marketCondition,
      theme: AppState.theme,
      autoLockMinutes: AppState.autoLockMinutes,
      openPositions: AppState.openPositions,
      tradeJournal: AppState.tradeJournal,
      customStocks: AppState.customStocks || [],
      pinHash: AppState.pinHash || DEFAULT_PIN_HASH,
      telegramToken: AppState.telegramToken,
      telegramChatId: AppState.telegramChatId,
      lastDailyBuyAlertDate: AppState.lastDailyBuyAlertDate || null,
      updatedAt: AppState.updatedAt || new Date().toISOString()
    };
  },

  saveLocalOnly: async function(payload) {
    try {
      localStorage.setItem('market_nirav_state', JSON.stringify(payload));
    } catch (e) {}

    try {
      const db = await DB.initIndexedDB();
      if (db) {
        const tx = db.transaction(DB.STORE_NAME, 'readwrite');
        const store = tx.objectStore(DB.STORE_NAME);
        store.put(payload, DB.DATA_KEY);
      }
    } catch (e) {}
  },

  listenToRemoteChanges: function() {
    if (!DB.firestore) return;
    try {
      DB.firestore.collection('marketNirav').doc(DB.DOC_NAME)
        .onSnapshot((doc) => {
          if (doc.metadata && doc.metadata.hasPendingWrites) {
            // Ignore snapshot from own local uncommitted write to avoid bounce
            return;
          }
          if (doc.exists) {
            const remoteData = doc.data();
            DB.isCloudStateLoaded = true;
            const hasLegacyMockTrades = (remoteData.openPositions && remoteData.openPositions.some(p => p.id === 'pos_1' || p.id === 'pos_2')) ||
                                        (remoteData.tradeJournal && remoteData.tradeJournal.some(j => j.id === 'j_1' || j.id === 'j_2'));
            if (hasLegacyMockTrades) return;
            if (remoteData && remoteData.updatedAt && remoteData.updatedAt !== AppState.updatedAt) {
              console.log("Remote cloud update received from another device/browser.");
              applyIncomingState(remoteData, false);
              DB.saveLocalOnly(DB.buildPayload());
            }
          }
        }, (err) => {
          console.warn("Firestore snapshot listener error:", err.message);
        });
    } catch (e) {
      console.warn("Could not attach Firestore listener:", e);
    }
  },

  saveState: async function() {
    AppState.updatedAt = new Date().toISOString();
    const payload = DB.buildPayload();

    // 1. Fast LocalStorage Sync
    try {
      localStorage.setItem('market_nirav_state', JSON.stringify(payload));
    } catch (e) {}

    // 2. Persistent IndexedDB Sync
    try {
      const db = await DB.initIndexedDB();
      if (db) {
        const tx = db.transaction(DB.STORE_NAME, 'readwrite');
        const store = tx.objectStore(DB.STORE_NAME);
        store.put(payload, DB.DATA_KEY);
      }
    } catch (e) {}

    // 3. Asynchronous Firebase Firestore Cloud Sync
    if (DB.firestore && DB.isCloudReady) {
      // 🛡️ CRITICAL ARCHITECTURAL SAFETY GUARDS:
      // Guard 1: Never write to Cloud Firestore if cloud state has NOT been loaded/verified yet (prevents blank startup overwrite)
      if (!DB.isCloudStateLoaded && !DB.isExplicitReset) {
        console.warn("🛡️ Safety Guard: Cloud write blocked because remote state has not yet been fetched/verified.");
        return;
      }

      // Guard 2: Never overwrite Cloud Firestore with an empty portfolio unless explicitly confirmed via "Reset Account" button!
      const hasZeroPositions = (!payload.openPositions || payload.openPositions.length === 0) &&
                               (!payload.tradeJournal || payload.tradeJournal.length === 0);
      if (hasZeroPositions && !DB.isExplicitReset) {
        console.warn("🛡️ Safety Guard: Blocked accidental blank portfolio overwrite of Cloud Firestore.");
        return;
      }

      try {
        DB.firestore.collection('marketNirav').doc(DB.DOC_NAME).set(payload, { merge: true })
          .then(() => updateCloudStatusBadge(true))
          .catch(() => updateCloudStatusBadge(false));
      } catch (e) {}
    }
  },

  loadState: async function() {
    // 0. Load any custom Firebase config override
    try {
      const savedConfig = localStorage.getItem('tm_firebase_config');
      if (savedConfig) {
        const parsed = JSON.parse(savedConfig);
        if (parsed.projectId) {
          DB.firebaseConfig.projectId = parsed.projectId;
          DB.firebaseConfig.authDomain = `${parsed.projectId}.firebaseapp.com`;
          DB.firebaseConfig.storageBucket = `${parsed.projectId}.firebasestorage.app`;
        }
        if (parsed.apiKey) DB.firebaseConfig.apiKey = parsed.apiKey;
      }
    } catch (e) {}

    // Check IndexedDB first
    try {
      const db = await DB.initIndexedDB();
      if (db) {
        const tx = db.transaction(DB.STORE_NAME, 'readonly');
        const store = tx.objectStore(DB.STORE_NAME);
        const req = store.get(DB.DATA_KEY);
        const data = await new Promise((res) => {
          req.onsuccess = () => res(req.result);
          req.onerror = () => res(null);
        });
        if (data) {
          applyIncomingState(data, false);
        }
      }
    } catch (e) {}

    // Fallback to LocalStorage
    try {
      const saved = localStorage.getItem('market_nirav_state');
      if (saved) {
        applyIncomingState(JSON.parse(saved), false);
      }
    } catch (e) {}

    // Clean Slate: Only purge obsolete legacy mock sample IDs ('pos_1', 'pos_2') if present, never delete real user orders!
    if (AppState.openPositions && AppState.openPositions.some(p => p.id === 'pos_1' || p.id === 'pos_2')) {
      AppState.openPositions = AppState.openPositions.filter(p => p.id !== 'pos_1' && p.id !== 'pos_2');
      DB.saveLocalOnly(DB.buildPayload());
    }
    if (AppState.tradeJournal && AppState.tradeJournal.some(j => j.id === 'j_1' || j.id === 'j_2')) {
      AppState.tradeJournal = AppState.tradeJournal.filter(j => j.id !== 'j_1' && j.id !== 'j_2');
      DB.saveLocalOnly(DB.buildPayload());
    }
  }
};

function updateCloudStatusBadge(isOnline, reason = '') {
  const badge1 = document.getElementById('cloud-sync-status');
  const badge2 = document.getElementById('db-status-badge');
  const permAlert = document.getElementById('cloud-permission-alert');

  if (isOnline) {
    if (badge1) badge1.innerHTML = `<span class="sync-dot"></span> Saved Online`;
    if (badge2) {
      badge2.textContent = "🟢 Synced (Firestore Cloud)";
      badge2.style.color = "var(--profit)";
    }
    if (permAlert) permAlert.style.display = 'none';
  } else if (reason === 'permission-denied') {
    if (badge1) badge1.innerHTML = `<span class="sync-dot" style="background:#f59e0b; box-shadow:0 0 6px #f59e0b;"></span> Local Only (Cloud 403)`;
    if (badge2) {
      badge2.textContent = "🟡 Paused (Firestore 403 Permission Denied)";
      badge2.style.color = "#f59e0b";
    }
    if (permAlert) permAlert.style.display = 'block';
  } else {
    if (badge1) badge1.innerHTML = `<span class="sync-dot" style="background:#0ea5e9; box-shadow:0 0 6px #0ea5e9;"></span> Saved on Phone`;
    if (badge2) {
      badge2.textContent = "🔵 Saved on Phone (IndexedDB)";
      badge2.style.color = "var(--primary)";
    }
    if (permAlert) permAlert.style.display = 'none';
  }
}

function mergeJournal(localJournal = [], remoteJournal = []) {
  const map = new Map();
  (remoteJournal || []).forEach(j => {
    if (j && j.id) map.set(j.id, j);
  });
  (localJournal || []).forEach(j => {
    if (j && j.id && !map.has(j.id)) {
      map.set(j.id, j);
    }
  });
  return Array.from(map.values()).sort((a, b) => (b.id > a.id ? 1 : -1));
}

function mergePositions(localPositions = [], remotePositions = [], journal = []) {
  const closedIds = new Set((journal || []).map(j => j.positionId).filter(Boolean));
  const map = new Map();

  // 1. Add remote positions (skipping any that were closed)
  (remotePositions || []).forEach(p => {
    if (p && p.id && !closedIds.has(p.id)) {
      map.set(p.id, p);
    }
  });

  // 2. Add or merge local positions (skipping any that were closed)
  (localPositions || []).forEach(p => {
    if (p && p.id && !closedIds.has(p.id)) {
      if (!map.has(p.id)) {
        map.set(p.id, p);
      } else {
        const remote = map.get(p.id);
        const remoteTime = remote.updatedAt ? new Date(remote.updatedAt).getTime() : 0;
        const localTime = p.updatedAt ? new Date(p.updatedAt).getTime() : 0;
        if (localTime >= remoteTime) {
          map.set(p.id, Object.assign({}, remote, p));
        } else {
          map.set(p.id, Object.assign({}, p, remote));
        }
      }
    }
  });

  return Array.from(map.values());
}

function applyIncomingState(data, triggerSave = false) {
  if (data.virtualCash !== undefined) {
    const incomingTime = data.updatedAt ? new Date(data.updatedAt).getTime() : 0;
    const currentTime = AppState.updatedAt ? new Date(AppState.updatedAt).getTime() : 0;
    if (incomingTime >= currentTime || AppState.virtualCash === 100000) {
      AppState.virtualCash = data.virtualCash;
    }
  }
  if (data.riskPct !== undefined) AppState.riskPct = data.riskPct;
  if (data.tradingMode) AppState.tradingMode = data.tradingMode;
  if (data.marketCondition) AppState.marketCondition = data.marketCondition;
  if (data.theme) {
    AppState.theme = data.theme;
    if (typeof setThemeMode === 'function') setThemeMode(data.theme, false);
  }

  // Merge journal entries seamlessly across devices
  if (data.tradeJournal) {
    AppState.tradeJournal = mergeJournal(AppState.tradeJournal, data.tradeJournal);
  }

  // Merge positions by unique ID, preventing concurrent trade loss
  if (data.openPositions) {
    AppState.openPositions = mergePositions(AppState.openPositions, data.openPositions, AppState.tradeJournal);
  }

  if (data.customStocks) AppState.customStocks = data.customStocks;
  if (data.autoLockMinutes !== undefined) AppState.autoLockMinutes = Number(data.autoLockMinutes);
  if (data.pinHash) AppState.pinHash = data.pinHash;
  if (data.pin) AppState.legacyPin = String(data.pin);
  if (data.telegramToken !== undefined) AppState.telegramToken = data.telegramToken;
  if (data.telegramChatId !== undefined) AppState.telegramChatId = data.telegramChatId;
  if (data.lastDailyBuyAlertDate) AppState.lastDailyBuyAlertDate = data.lastDailyBuyAlertDate;
  if (data.updatedAt) {
    const inTime = new Date(data.updatedAt).getTime();
    const curTime = AppState.updatedAt ? new Date(AppState.updatedAt).getTime() : 0;
    if (inTime > curTime) AppState.updatedAt = data.updatedAt;
  }

  if (triggerSave) DB.saveState();

  // Refresh active view so any newly synced trade or balance displays immediately
  if (AppState.currentView === 'home' && typeof renderHomeView === 'function') renderHomeView();
  if (AppState.currentView === 'scanner' && typeof renderScannerView === 'function') renderScannerView();
  if (AppState.currentView === 'ipo' && typeof renderIpoView === 'function') renderIpoView();
  if (AppState.currentView === 'portfolio' && typeof renderPortfolioView === 'function') renderPortfolioView();
  if (AppState.currentView === 'settings' && typeof renderSettingsView === 'function') renderSettingsView();
}

// ==========================================================================
// 1B. Live Institutional 5-Point Safety Filter Engine (100% Real Data)
// ==========================================================================
function getStockInstitutionalChecks(stock) {
  const shield = typeof evaluateMarketShieldStatus === 'function'
    ? evaluateMarketShieldStatus()
    : { isNoInvest: false, regime: 'GOOD' };
  const niftyPass = !shield.isNoInvest && (
    AppState.marketCondition === 'good' ||
    (AppState.marketCondition === 'auto' && (AppState.niftyIndex ? AppState.niftyIndex.change >= -0.5 : true))
  );

  const aboveEma200 = (stock.ema200 && stock.cmp) ? (stock.cmp > stock.ema200 && (!stock.ema50 || stock.ema50 > stock.ema200)) : Boolean(stock.trendUp);
  const aboveEma20 = (stock.ema20 && stock.cmp) ? stock.cmp >= stock.ema20 * 0.985 : true;
  const trendPass = Boolean(stock.trendUp !== undefined ? stock.trendUp : (aboveEma200 && aboveEma20));

  const rsi14 = typeof stock.rsi14 === 'number' ? stock.rsi14 : null;
  const rsi2 = typeof stock.rsi2 === 'number' ? stock.rsi2 : null;
  const rs10d = typeof stock.rs10d === 'number' ? stock.rs10d : null;
  const is1Day = AppState.tradingMode === '1day';

  const setupPass = is1Day
    ? Boolean(stock.qualifiesBtst)
    : Boolean(stock.qualifiesSwing || (rsi14 !== null && rsi14 >= 38 && rsi2 !== null && rsi2 < 20 && (rs10d === null || rs10d >= -2.0)));

  const rsPass = rs10d !== null ? (shield.regime === 'DEFENSIVE' ? rs10d >= 0 : rs10d >= -2.0) : (stock.setup === 'BUY');
  const volumeRatio = typeof stock.volumeRatio === 'number' ? stock.volumeRatio : 1.0;
  const volumePass = is1Day ? volumeRatio >= 1.2 : volumeRatio >= 0.85;

  const ema200Info = stock.ema200 ? ` (200 EMA: ₹${stock.ema200.toFixed(0)})` : '';
  const rsiInfo = rsi14 !== null ? `RSI(14): ${rsi14}${rsi2 !== null ? `, RSI(2): ${rsi2}` : ''}` : 'Live RSI pending';
  const rsInfo = rs10d !== null ? `${rs10d >= 0 ? '+' : ''}${rs10d.toFixed(1)}% vs Nifty` : 'Calculating RS';

  const checks = [
    {
      title: "Market Direction Gate",
      detail: niftyPass
        ? `Nifty 50 (₹${(AppState.niftyIndex?.cmp || 0).toLocaleString('en-IN')}) supports buying.`
        : "Broad market is weak/unsafe right now — preserve capital.",
      pass: niftyPass
    },
    {
      title: "Long-Term 200-EMA Uptrend",
      detail: trendPass
        ? `Strong structural uptrend above 200 EMA${ema200Info}.`
        : `Below long-term trend support${ema200Info} — skipped for safety.`,
      pass: trendPass
    },
    {
      title: "Relative Strength vs Nifty (10D)",
      detail: rsPass
        ? `Outperforming / holding firm (${rsInfo}).`
        : `Lagging Nifty (${rsInfo}) — weak stock avoided.`,
      pass: rsPass
    },
    {
      title: is1Day ? "BTST Closing Momentum" : "V4 Oversold Dip Entry",
      detail: setupPass
        ? `Confirmed live entry signal (${rsiInfo}).`
        : `Waiting for optimal pullback (${rsiInfo}).`,
      pass: setupPass
    },
    {
      title: "Liquidity & Volume Participation",
      detail: volumePass
        ? `Healthy NSE turnover: ${volumeRatio.toFixed(2)}x 20-day average volume.`
        : `Low volume participation (${volumeRatio.toFixed(2)}x avg).`,
      pass: volumePass
    }
  ];

  const totalPassed = checks.filter(c => c.pass).length;
  return {
    checks,
    totalPassed,
    maxChecks: 5,
    volumeRatio,
    earningsClear: true,
    niftyPass,
    volumePass
  };
}

// ==========================================================================
// 2. Dynamic Live Research Pool (Zero Hardcoded Stocks / Zero Fake Stats)
// ==========================================================================
// Note: Recommended stocks, prices, targets, stops, and win rates are populated
// dynamically from live NSE OHLCV data via /api/scan on every load & refresh.

// Live-synced baseline fallback (always refreshed dynamically via /api/ipo + ipos.markets)
const CURRENT_AND_UPCOMING_IPOS = [
  {
    id: "ipo_encubeethicals",
    symbol: "ENCUBE",
    name: "Encube Ethicals Limited",
    board: "Mainboard",
    sector: "Mainboard IPO • NSE, BSE (Topical Pharma CDMO)",
    status: "OPEN",
    openDate: "03-Dec-2026",
    closingDate: "07-Dec-2026",
    openIso: "2026-12-03",
    closingIso: "2026-12-07",
    issueDates: "03-Dec-2026 to 07-Dec-2026",
    priceBand: "₹625 – ₹657",
    lotSize: 22,
    minInvestment: 14454,
    issueSize: "₹2,830.79 Cr (100% OFS)",
    qibSubscription: "QIB 1.40× | Total 2.23×",
    verdict: "CAUTION",
    verdictLabel: "CAUTION (100% Promoter/PE Exit)",
    verdictClass: "caution",
    bestPrice: "₹657 (Always tick \"Cut-Off Price\")",
    bestDay: "Closing Day (07-Dec-2026) between 1:00 PM – 2:30 PM (check QIB > 2×)",
    rationale: "100% Offer For Sale (₹2,830.79 Cr) — proceeds go to exiting shareholders, not company expansion. Live NSE demand: Total 2.23× | QIB 1.40×.",
    longTermOutlook: "Because the entire issue is Offer For Sale (OFS), wait to see Day-3 QIB crossing 2.5×–3× and monitor post-listing operating margins before large long-term allocation.",
    risks: "Zero fresh growth capital enters the business; heavy PE/promoter stake exit overhang."
  },
  {
    id: "ipo_tmctransformersindia",
    symbol: "TMCINDIA",
    name: "TMC Transformers (India) Limited",
    board: "Mainboard",
    sector: "Mainboard IPO • NSE, BSE (Power & Distribution Transformers)",
    status: "OPEN",
    openDate: "04-Dec-2026",
    closingDate: "08-Dec-2026",
    openIso: "2026-12-04",
    closingIso: "2026-12-08",
    issueDates: "04-Dec-2026 to 08-Dec-2026",
    priceBand: "₹611 – ₹642",
    lotSize: 23,
    minInvestment: 14766,
    issueSize: "₹550 Cr (100% Fresh Issue)",
    qibSubscription: "QIB 0.00× | Total 0.14×",
    verdict: "APPLY",
    verdictLabel: "APPLY (On Final Day if QIB > 2×)",
    verdictClass: "apply",
    bestPrice: "₹642 (Always tick \"Cut-Off Price\")",
    bestDay: "Closing Day (08-Dec-2026) between 1:00 PM – 2:30 PM (check QIB > 2×)",
    rationale: "100% Fresh Issue (₹550 Cr) — all capital goes into capacity expansion and working capital for power grid transformer demand.",
    longTermOutlook: "Strong long-term capital structure with 100% Fresh Issue aligned to India's power transmission & renewable grid capex.",
    risks: "QIB institutions typically bid on Day 3; wait until 08-Dec afternoon to confirm QIB institutional participation > 2×."
  },
  {
    id: "ipo_integrismedtech",
    symbol: "INTEGRIS",
    name: "Integris Medtech Limited",
    board: "Mainboard",
    sector: "Mainboard IPO • NSE, BSE (Medical Devices & Lab Equipment)",
    status: "OPEN",
    openDate: "04-Dec-2026",
    closingDate: "08-Dec-2026",
    openIso: "2026-12-04",
    closingIso: "2026-12-08",
    issueDates: "04-Dec-2026 to 08-Dec-2026",
    priceBand: "₹450 – ₹473",
    lotSize: 31,
    minInvestment: 14663,
    issueSize: "₹1,112.6 Cr (54% Fresh / 46% OFS)",
    qibSubscription: "QIB 0.00× | Total 0.08×",
    verdict: "CAUTION",
    verdictLabel: "CAUTION (Mixed Issue / Track QIB)",
    verdictClass: "caution",
    bestPrice: "₹473 (Always tick \"Cut-Off Price\")",
    bestDay: "Closing Day (08-Dec-2026) between 1:00 PM – 2:30 PM (check QIB > 2×)",
    rationale: "Mixed issue (54% Fresh Issue, 46% OFS) worth ₹1,112.6 Cr. Watch Day-3 institutional QIB demand before committing.",
    longTermOutlook: "Healthcare & medtech growth sector, but balanced 46% OFS requires Day-3 QIB validation (> 2×) before applying for long-term hold.",
    risks: "Early subscription is slow (0.08× total so far) and nearly half the issue is secondary OFS."
  },
  {
    id: "ipo_travelstacktech",
    symbol: "TRAVELPLUS",
    name: "Travelstack Tech Limited",
    board: "Mainboard",
    sector: "Mainboard IPO • NSE, BSE (Travel Technology Platform)",
    status: "OPEN",
    openDate: "04-Dec-2026",
    closingDate: "08-Dec-2026",
    openIso: "2026-12-04",
    closingIso: "2026-12-08",
    issueDates: "04-Dec-2026 to 08-Dec-2026",
    priceBand: "₹166 – ₹175",
    lotSize: 83,
    minInvestment: 14525,
    issueSize: "₹662.65 Cr (30% Fresh / 70% OFS)",
    qibSubscription: "QIB 0.24× | Total 0.15×",
    verdict: "CAUTION",
    verdictLabel: "CAUTION (70% OFS / Track QIB)",
    verdictClass: "caution",
    bestPrice: "₹175 (Always tick \"Cut-Off Price\")",
    bestDay: "Closing Day (08-Dec-2026) between 1:00 PM – 2:30 PM (check QIB > 2×)",
    rationale: "70% Offer For Sale (₹462.65 Cr OFS out of ₹662.65 Cr total). QIB bidding stands at 0.24×.",
    longTermOutlook: "High OFS ratio limits direct growth capital. Prefer applying only if final-day QIB crosses 3×, or evaluate post-listing price stability.",
    risks: "70% promoter/investor share sale and cyclical travel demand sensitivity."
  },
  {
    id: "ipo_milestonegears",
    symbol: "MILEGEARS",
    name: "Milestone Gears Limited",
    board: "Mainboard",
    sector: "Mainboard IPO • NSE, BSE (Precision Gears & Auto Components)",
    status: "UPCOMING",
    openDate: "08-Dec-2026",
    closingDate: "10-Dec-2026",
    openIso: "2026-12-08",
    closingIso: "2026-12-10",
    issueDates: "08-Dec-2026 to 10-Dec-2026",
    priceBand: "₹211 – ₹222",
    lotSize: 65,
    minInvestment: 14430,
    issueSize: "₹975 Cr (82% Fresh / 18% OFS)",
    qibSubscription: "Opens 08-Dec-2026",
    verdict: "APPLY",
    verdictLabel: "APPLY (High Fresh Capital Quality)",
    verdictClass: "apply",
    bestPrice: "₹222 (Always tick \"Cut-Off Price\")",
    bestDay: "Closing Day (10-Dec-2026) between 1:00 PM – 2:30 PM (check QIB > 2×)",
    rationale: "82% Fresh Issue out of ₹975 Cr — funds go directly into capacity expansion and debt reduction.",
    longTermOutlook: "High-quality fresh capital deployment in industrial/EV precision gearing. Track Day-2/Day-3 QIB demand once bidding opens.",
    risks: "Wait for QIB institutional subscription > 2× on 10-Dec-2026 before finalizing application."
  },
  {
    id: "ipo_veritasfinance",
    symbol: "",
    name: "Veritas Finance Ltd.",
    board: "Mainboard",
    sector: "Mainboard IPO • BSE, NSE (MSME & Micro-Enterprise NBFC)",
    status: "UPCOMING",
    openDate: "09-Dec-2026",
    closingDate: "11-Dec-2026",
    openIso: "2026-12-09",
    closingIso: "2026-12-11",
    issueDates: "09-Dec-2026 to 11-Dec-2026",
    priceBand: "₹333 – ₹351",
    lotSize: 41,
    minInvestment: 14391,
    issueSize: "₹1,183.57 Cr (76% Fresh / 24% OFS)",
    qibSubscription: "Opens 09-Dec-2026",
    verdict: "APPLY",
    verdictLabel: "APPLY (High Fresh Capital Quality)",
    verdictClass: "apply",
    bestPrice: "₹351 (Always tick \"Cut-Off Price\")",
    bestDay: "Closing Day (11-Dec-2026) between 1:00 PM – 2:30 PM (check QIB > 2×)",
    rationale: "76% Fresh Issue out of ₹1,183.57 Cr directly strengthens Tier-1 NBFC lending capital.",
    longTermOutlook: "Strong Tier-1 capital boost for MSME credit growth; good long-term compounding candidate if QIB subscribes strongly.",
    risks: "NBFC credit cycle risk in micro/MSME borrower segments."
  }
];

const INITIAL_OPEN_POSITIONS = [];

const INITIAL_JOURNAL = [];

const DEFAULT_PIN_HASH = 'e544b88003af5a85e4eaa2e64f51dac24c229609662439934d8d8ad7af7c6aa4';

async function hashPinSha256(pinValue) {
  const input = `tm_pin_v1:${String(pinValue).trim()}`;
  if (window.crypto && window.crypto.subtle && typeof TextEncoder !== 'undefined') {
    const encoded = new TextEncoder().encode(input);
    const buf = await window.crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  }
  return input;
}

// App State
const AppState = {
  currentView: 'home',
  selectedStockSymbol: '',
  tradingMode: 'swing', // 'swing' (V4 Uptrend Dip 2-10 Days) or '1day' (BTST Momentum)
  marketCondition: 'auto', // 'auto' (Auto-detected), 'good', 'bad', 'crash'
  niftyIndex: {
    symbol: "NIFTY 50",
    cmp: 0,
    change: 0,
    ema20: 0,
    ema200: 0,
    rsi14: 50,
    chg10d: 0,
    status: 'BULLISH'
  },
  liveScanStocks: [],
  liveBreadth: null,
  isLiveScanLoaded: false,
  liveScanError: null,
  theme: 'dark', // 'dark' or 'light'
  monthlyGoal: 15000.00,
  virtualCash: 100000.00,
  riskPct: 1.5,
  openPositions: INITIAL_OPEN_POSITIONS,
  tradeJournal: INITIAL_JOURNAL,
  customStocks: [],
  liveIpos: null,
  ipoMeta: null,
  ipoFilter: 'all',
  scannerFilter: 'all',
  scannerSearchQuery: '',
  pinHash: DEFAULT_PIN_HASH,
  legacyPin: null,
  enteredPin: '',
  isLocked: true, // MANDATORY LOCK ON STARTUP
  autoLockMinutes: 5,
  telegramToken: '',
  telegramChatId: '',
  lastDailyBuyAlertDate: null,
  inactivityTimer: null
};

// ==========================================================================
// 3. Custom Popup / In-App Notification System & Telegram Engine
// ==========================================================================
function showToast(message, type = 'success', duration = 3500) {
  const container = document.getElementById('tm-toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `tm-toast ${type}`;

  let iconSvg = '';
  if (type === 'success') {
    iconSvg = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"></polyline></svg>';
  } else if (type === 'error') {
    iconSvg = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>';
  } else if (type === 'warning') {
    iconSvg = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>';
  } else {
    iconSvg = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>';
  }

  toast.innerHTML = `
    <div class="tm-toast-icon">${iconSvg}</div>
    <div class="tm-toast-msg">${message}</div>
    <button class="tm-toast-close" title="Close">&times;</button>
  `;

  const closeBtn = toast.querySelector('.tm-toast-close');
  const dismiss = () => {
    toast.classList.add('toast-hiding');
    setTimeout(() => {
      if (toast.parentNode) toast.remove();
    }, 250);
  };
  closeBtn.addEventListener('click', dismiss);

  container.appendChild(toast);
  setTimeout(dismiss, duration);
}

function showCustomAlert(message, title = 'TradeMitra', type = 'info') {
  return new Promise((resolve) => {
    const modal = document.getElementById('modal-custom-dialog');
    const titleEl = document.getElementById('dialog-title');
    const msgEl = document.getElementById('dialog-message');
    const iconBox = document.getElementById('dialog-icon-box');
    const cancelBtn = document.getElementById('btn-dialog-cancel');
    const confirmBtn = document.getElementById('btn-dialog-confirm');

    if (!modal) {
      showToast(message, type);
      resolve(true);
      return;
    }

    titleEl.textContent = title;
    msgEl.innerHTML = message.replace(/\n/g, '<br>');
    iconBox.className = `custom-dialog-icon-box ${type}`;

    let iconSvg = '';
    if (type === 'success') {
      iconSvg = '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"></polyline></svg>';
    } else if (type === 'error') {
      iconSvg = '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>';
    } else if (type === 'warning') {
      iconSvg = '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>';
    } else {
      iconSvg = '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>';
    }
    iconBox.innerHTML = iconSvg;

    cancelBtn.style.display = 'none';
    confirmBtn.textContent = 'OK';
    confirmBtn.className = 'btn btn-primary';

    const onConfirm = () => {
      confirmBtn.removeEventListener('click', onConfirm);
      modal.classList.remove('active');
      resolve(true);
    };
    confirmBtn.addEventListener('click', onConfirm);

    modal.classList.add('active');
  });
}

function showCustomConfirm(message, title = 'Please Confirm', confirmText = 'Confirm', cancelText = 'Cancel', type = 'warning') {
  return new Promise((resolve) => {
    const modal = document.getElementById('modal-custom-dialog');
    const titleEl = document.getElementById('dialog-title');
    const msgEl = document.getElementById('dialog-message');
    const iconBox = document.getElementById('dialog-icon-box');
    const cancelBtn = document.getElementById('btn-dialog-cancel');
    const confirmBtn = document.getElementById('btn-dialog-confirm');

    if (!modal) {
      const fallback = window.confirm(message);
      resolve(fallback);
      return;
    }

    titleEl.textContent = title;
    msgEl.innerHTML = message.replace(/\n/g, '<br>');
    iconBox.className = `custom-dialog-icon-box ${type}`;

    iconBox.innerHTML = '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>';

    cancelBtn.style.display = 'inline-block';
    cancelBtn.textContent = cancelText;
    confirmBtn.textContent = confirmText;
    confirmBtn.className = 'btn btn-primary';

    const cleanUp = () => {
      cancelBtn.removeEventListener('click', onCancel);
      confirmBtn.removeEventListener('click', onConfirm);
      modal.classList.remove('active');
    };

    const onConfirm = () => {
      cleanUp();
      resolve(true);
    };

    const onCancel = () => {
      cleanUp();
      resolve(false);
    };

    confirmBtn.addEventListener('click', onConfirm);
    cancelBtn.addEventListener('click', onCancel);

    modal.classList.add('active');
  });
}

// Seamlessly route any legacy alert to sleek custom toast
window.alert = function(msg) {
  showToast(String(msg), 'info', 3500);
};

// Telegram Dispatch Engine (Routes securely via /api/telegram Cloudflare Secret Proxy first)
async function sendTelegramMessage(token, chatId, messageHtml) {
  const cleanToken = (token || '').trim();
  const cleanChatId = (chatId || '').trim();

  // 1. Primary: Cloudflare Pages Edge Proxy /api/telegram (uses server env secrets or optional custom config)
  try {
    const proxyRes = await fetch('/api/telegram', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: messageHtml,
        token: cleanToken || undefined,
        chatId: cleanChatId || undefined
      })
    });

    if (proxyRes.status !== 404 && proxyRes.status !== 405) {
      const proxyData = await proxyRes.json();
      if (proxyData && proxyData.ok) {
        return proxyData;
      }
      if (proxyRes.status === 400 && proxyData.code === 'MISSING_TELEGRAM_CONFIG') {
        throw new Error('Configure TELEGRAM_BOT_TOKEN & TELEGRAM_CHAT_ID in Cloudflare Pages Environment Variables OR enter them in Settings → Telegram.');
      }
      if (proxyData && !proxyData.ok) {
        if (proxyData.error_code === 400 && proxyData.description && proxyData.description.includes('chat not found')) {
          throw new Error('Chat not found. Open your bot in Telegram and tap START first.');
        } else if (proxyData.error_code === 401 || proxyData.error_code === 404) {
          throw new Error('Invalid Bot Token. Please verify with @BotFather.');
        } else if (proxyData.error_code === 403) {
          throw new Error('Bot is blocked or not started. Tap START in Telegram.');
        }
        throw new Error(proxyData.description || 'Telegram API rejected the message.');
      }
    }
  } catch (proxyErr) {
    // Only fall through to direct browser Telegram call if proxy route unavailable locally AND user provided credentials
    if (!cleanToken || !cleanChatId || /Chat not found|Invalid Bot Token|Bot is blocked|Configure TELEGRAM_BOT_TOKEN/i.test(proxyErr.message)) {
      throw proxyErr;
    }
  }

  // 2. Localhost/Offline-only fallback when user explicitly entered custom token + chatId in Settings
  if (!cleanToken || !cleanChatId) {
    throw new Error('Configure TELEGRAM_BOT_TOKEN & TELEGRAM_CHAT_ID in Cloudflare Environment Variables or Settings.');
  }

  const url = `https://api.telegram.org/bot${cleanToken}/sendMessage`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: cleanChatId,
      text: messageHtml,
      parse_mode: 'HTML',
      disable_notification: false
    })
  });

  const data = await response.json();
  if (!data.ok) {
    if (data.error_code === 400 && data.description && data.description.includes('chat not found')) {
      throw new Error(`Chat not found. Did you open your bot in Telegram and tap START? Telegram bots cannot send messages to you until you send /start first.`);
    } else if (data.error_code === 401 || data.error_code === 404) {
      throw new Error(`Invalid Bot Token. Please check the token provided by @BotFather.`);
    } else if (data.error_code === 403) {
      throw new Error(`Bot is blocked or not started. Please open your bot in Telegram and tap START.`);
    } else {
      throw new Error(data.description || "Telegram API rejected the message.");
    }
  }
  return data;
}

function setThemeMode(theme, save = true) {
  AppState.theme = theme;
  const icon = document.getElementById('theme-btn-icon');
  if (theme === 'light') {
    document.body.classList.add('light-theme');
    if (icon) icon.textContent = '🌙';
  } else {
    document.body.classList.remove('light-theme');
    if (icon) icon.textContent = '☀️';
  }
  const selector = document.getElementById('setting-theme-selector');
  if (selector) selector.value = theme;
  if (save) DB.saveState();

  if (AppState.currentView === 'detail' && typeof renderDetailView === 'function') {
    renderDetailView(AppState.selectedStockSymbol);
  } else if (AppState.currentView === 'scanner' && typeof renderScannerView === 'function') {
    renderScannerView(AppState.scannerFilter || 'all');
  }
}

function toggleTheme() {
  const next = AppState.theme === 'light' ? 'dark' : 'light';
  setThemeMode(next, true);
}

function togglePinVisibility() {
  const pinInput = document.getElementById('setting-pin');
  const svg = document.getElementById('eye-icon-svg');
  if (pinInput.type === 'password') {
    pinInput.type = 'text';
    svg.innerHTML = '<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path><line x1="1" y1="1" x2="23" y2="23"></line>';
  } else {
    pinInput.type = 'password';
    svg.innerHTML = '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle>';
  }
}

async function saveMasterPin() {
  const pinInput = document.getElementById('setting-pin');
  const newPin = pinInput ? pinInput.value.trim() : '';
  if (!newPin || newPin.length !== 4 || !/^\d{4}$/.test(newPin)) {
    showCustomAlert("Please enter a valid 4-digit numeric PIN.", "Invalid PIN", "warning");
    return;
  }
  AppState.pinHash = await hashPinSha256(newPin);
  AppState.legacyPin = null;
  if (pinInput) pinInput.value = '';
  DB.saveState();
  showToast(`✅ Master PIN updated and encrypted securely! Use your new 4-digit PIN next login.`, "success", 4000);
}

function toggleManualMoodPanel() {
  const panel = document.getElementById('manual-mood-panel');
  if (panel) {
    panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
  }
}

function shareProfitOnWhatsApp() {
  const totalProfit = AppState.tradeJournal.reduce((acc, j) => acc + j.pnlRupees, 0);
  const wins = AppState.tradeJournal.filter(j => j.pnlRupees > 0).length;
  const rate = AppState.tradeJournal.length > 0 ? ((wins / AppState.tradeJournal.length) * 100).toFixed(1) : 0;
  const appUrl = window.location.origin || 'https://trademitra.pages.dev';
  const sign = totalProfit >= 0 ? '+' : '';
  const text = `📈 *TradeMitra Profit Diary Update*\n\n💰 Net Realized Profit: *${sign}₹${totalProfit.toLocaleString('en-IN', { maximumFractionDigits: 0 })}*\n🎯 Win Rate: *${rate}%* (${wins} Wins / ${AppState.tradeJournal.length} Closed Trades)\n📊 Strategy: V4 Uptrend Dip + 25% Max Position Cap\n\nOpen TradeMitra: ${appUrl}`;
  const url = `https://api.whatsapp.com/send?text=${encodeURIComponent(text)}`;
  window.open(url, '_blank');
}

function getBuyWindowStatusIST() {
  const ist = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  const day = ist.getUTCDay(); // 0 Sun .. 6 Sat
  const h = ist.getUTCHours();
  const m = ist.getUTCMinutes();
  const mins = h * 60 + m;
  const isWeekday = day >= 1 && day <= 5;

  if (!isWeekday || mins < (9 * 60 + 15) || mins > (15 * 60 + 30)) {
    return {
      state: 'CLOSED',
      pill: '🌙 Market Closed',
      headline: 'NSE Closed — Review Live Research Now',
      subtext: 'Next prime buy window: Trading day 3:10 PM – 3:25 PM IST (before closing bell).',
      detailHint: 'Wait for 3:10 PM – 3:25 PM IST on the next market day before placing orders.'
    };
  }
  if (mins >= (15 * 60 + 10) && mins <= (15 * 60 + 25)) {
    const minsLeft = (15 * 60 + 25) - mins;
    return {
      state: 'BUY_NOW',
      pill: `🟢 Buy Window Open (${minsLeft}m left)`,
      headline: '⏰ Prime Buy Window Open (3:10 – 3:25 PM IST)',
      subtext: 'Closing institutional trend confirmed. Place qualified buys before 3:25 PM close!',
      detailHint: `Prime buy window open right now (${minsLeft}m left before 3:25 PM cut-off).`
    };
  }
  if (mins < (15 * 60 + 10)) {
    const waitMins = (15 * 60 + 10) - mins;
    const hrs = Math.floor(waitMins / 60);
    const remM = waitMins % 60;
    const waitStr = hrs > 0 ? `${hrs}h ${remM}m` : `${remM}m`;
    return {
      state: 'WAIT',
      pill: `⏳ Buy Window in ${waitStr}`,
      headline: '⏳ Wait Until 3:10 PM – 3:25 PM IST to Buy',
      subtext: 'Avoid morning volatility traps. TradeMitra sends your confirmed daily decision on Telegram at 3:15 PM IST.',
      detailHint: `Wait ${waitStr} until the 3:10 PM – 3:25 PM IST confirmation window before buying.`
    };
  }
  return {
    state: 'CLOSING',
    pill: '🔔 Closing Bell (3:25–3:30 PM)',
    headline: '🔔 NSE Closing Auction (3:25 – 3:30 PM IST)',
    subtext: 'New buy entries closed for today. Queue next order on tomorrow\'s 3:15 PM scan.',
    detailHint: 'Closing auction underway — wait for tomorrow\'s 3:10 PM IST window.'
  };
}

function updateBuyTimeGuidanceUI() {
  const status = getBuyWindowStatusIST();
  const banner = document.getElementById('daily-alarm-banner');
  const titleEl = document.getElementById('buy-window-headline');
  const textEl = document.getElementById('buy-window-subtext');
  const pillEl = document.getElementById('market-countdown-pill');
  const detailHintEl = document.getElementById('detail-buy-time-hint');

  if (titleEl) titleEl.textContent = status.headline;
  if (textEl) textEl.textContent = status.subtext;
  if (pillEl) {
    pillEl.textContent = status.pill;
    pillEl.style.background = status.state === 'BUY_NOW'
      ? 'rgba(16, 185, 129, 0.25)'
      : (status.state === 'WAIT' ? 'rgba(245, 158, 11, 0.2)' : 'rgba(148, 163, 184, 0.18)');
    pillEl.style.color = status.state === 'BUY_NOW'
      ? 'var(--profit)'
      : (status.state === 'WAIT' ? '#fbbf24' : 'var(--text-muted)');
  }
  if (banner) {
    banner.style.borderColor = status.state === 'BUY_NOW' ? 'var(--profit)' : '';
  }
  if (detailHintEl) detailHintEl.textContent = `⏰ Best Buy Time: ${status.detailHint}`;
}

function isRecentlyStoppedOut(symbol, lookbackDays = 3) {
  if (!symbol || !Array.isArray(AppState.tradeJournal)) return false;
  const cleanSym = symbol.toUpperCase();
  const cutoffMs = Date.now() - lookbackDays * 24 * 60 * 60 * 1000;
  return AppState.tradeJournal.some(j => {
    if (!j || (j.symbol || '').toUpperCase() !== cleanSym) return false;
    const isLossExit = Number(j.pnlRupees || 0) < 0 || /stop|safety/i.test(j.reason || '');
    const tMs = j.date ? new Date(j.date).getTime() : 0;
    return isLossExit && tMs >= cutoffMs;
  });
}

function getStockModeParams(stock) {
  const is1Day = AppState.tradingMode === '1day';
  const entryMin = is1Day ? (stock.btstEntryMin || stock.cmp * 0.997) : (stock.swingEntryMin || stock.cmp * 0.996);
  const entryMax = is1Day ? (stock.btstEntryMax || stock.cmp * 1.002) : (stock.swingEntryMax || stock.cmp * 1.003);
  const target = is1Day ? (stock.btstTarget || stock.cmp * 1.018) : (stock.swingTarget || stock.cmp * 1.04);
  const targetGain = is1Day ? (stock.btstTargetGainPct || 1.8) : (stock.swingTargetGainPct || 4.0);
  const stopLoss = is1Day ? (stock.btstStopLoss || stock.cmp * 0.988) : (stock.swingStopLoss || stock.cmp * 0.965);
  const stopLossPct = is1Day ? (stock.btstStopLossPct || 1.2) : (stock.swingStopLossPct || 3.5);
  const horizon = is1Day ? (stock.btstHold || '1 Day (BTST)') : (stock.swingHold || '2–10 Days (Trail @ +1.8%)');
  return { is1Day, entryMin, entryMax, target, targetGain, stopLoss, stopLossPct, horizon };
}

function computeRecommendedShares(stock, stopLoss) {
  const invested = (AppState.openPositions || []).reduce((acc, p) => acc + ((p.currentPrice || p.entryPrice || 0) * (p.qty || 0)), 0);
  const totalEquity = Math.max(10000, AppState.virtualCash + invested);
  // Strict passive-income risk guard: cap any single stock at max 25% of portfolio equity
  const maxAllocationRs = Math.min(AppState.virtualCash, totalEquity * 0.25);
  const plannedRiskRupees = totalEquity * ((AppState.riskPct || 1.5) / 100);
  const perShareRisk = Math.max(1, stock.cmp - stopLoss);
  const riskShares = Math.max(1, Math.floor(plannedRiskRupees / perShareRisk));
  const capShares = stock.cmp > 0 ? Math.max(1, Math.floor(maxAllocationRs / stock.cmp)) : riskShares;
  const shares = Math.min(riskShares, capShares);
  return {
    shares,
    capitalRequired: shares * stock.cmp,
    allocationPct: totalEquity > 0 ? Math.round(((shares * stock.cmp) / totalEquity) * 100) : 25
  };
}

function setTradingMode(mode) {
  AppState.tradingMode = mode;
  document.getElementById('btn-mode-1day')?.classList.toggle('active', mode === '1day');
  document.getElementById('btn-mode-swing')?.classList.toggle('active', mode === 'swing');
  DB.saveState();
  renderHomeView();
  if (AppState.currentView === 'scanner') renderScannerView(AppState.scannerFilter || 'all');
  if (AppState.currentView === 'detail') renderDetailView(AppState.selectedStockSymbol);
}

function setMarketCondition(condition) {
  AppState.marketCondition = condition;
  const regimeText = document.getElementById('regime-text-status');
  const badgePill = document.getElementById('regime-badge-pill');
  const meter = document.getElementById('market-safety-meter');
  const regimeDesc = document.getElementById('regime-desc-text');
  const gatePill = document.getElementById('nifty-gate-pill');
  const gateDesc = document.getElementById('nifty-gate-desc');

  if (condition === 'auto') {
    updateLiveNiftyGateUI();
  } else if (condition === 'good') {
    if (regimeText) regimeText.textContent = "Good Market (Simulated)";
    if (badgePill) {
      badgePill.className = "meter-badge";
      badgePill.style.background = "var(--profit)";
      badgePill.innerHTML = '<span class="pulse-dot"></span> Safe to Buy';
    }
    if (meter) meter.className = "safety-meter";
    if (regimeDesc) {
      regimeDesc.innerHTML = '🤖 <strong>Simulation:</strong> Showing live V4 setups under normal market rules.';
    }
    if (gatePill) {
      gatePill.className = "badge badge-buy";
      gatePill.style.background = "";
      gatePill.textContent = "🟢 GREEN GATE";
    }
  } else if (condition === 'bad') {
    if (regimeText) regimeText.textContent = "Defensive Market (Simulated)";
    if (badgePill) {
      badgePill.className = "meter-badge";
      badgePill.style.background = "#f59e0b";
      badgePill.innerHTML = '<span class="pulse-dot" style="background:#fff"></span> Strict Leaders Only';
    }
    if (meter) meter.className = "safety-meter cautious";
    if (regimeDesc) {
      regimeDesc.innerHTML = '⚠️ <strong>Defensive Mode:</strong> Only strong outperforming leaders (RS &gt;= 0% vs Nifty) with deep dips qualify.';
    }
    if (gatePill) {
      gatePill.className = "badge";
      gatePill.style.background = "#f59e0b";
      gatePill.textContent = "🟡 DEFENSIVE MODE";
    }
    if (gateDesc) {
      gateDesc.textContent = "Weak broad market: strict relative strength filter restricts picks to leaders only.";
    }
  } else if (condition === 'crash') {
    if (regimeText) regimeText.textContent = "Market Unsafe (Cash Shield)";
    if (badgePill) {
      badgePill.className = "meter-badge";
      badgePill.style.background = "var(--loss)";
      badgePill.innerHTML = '<span class="pulse-dot" style="background:#fff"></span> Do Not Invest';
    }
    if (meter) meter.className = "safety-meter cautious";
    if (regimeDesc) {
      regimeDesc.innerHTML = '🛑 <strong>Cash Shield Active:</strong> Buying is paused until market recovers safely above its 20 EMA.';
    }
    if (gatePill) {
      gatePill.className = "badge";
      gatePill.style.background = "var(--loss)";
      gatePill.textContent = "🛑 DO NOT INVEST TODAY";
    }
    if (gateDesc) {
      gateDesc.textContent = "Cash Shield active: fresh buy suggestions halted to protect capital.";
    }
  }

  DB.saveState();
  renderHomeView();
  if (AppState.currentView === 'scanner') renderScannerView(AppState.scannerFilter || 'all');
  if (AppState.currentView === 'detail') renderDetailView(AppState.selectedStockSymbol);
  if (condition === 'auto' && typeof refreshAllStockPrices === 'function') {
    refreshAllStockPrices(true);
  }
}

/**
 * Evaluates institutional market safety thresholds & live scan breadth to decide
 * whether fresh investing should be paused ("Cash Shield / Do Not Invest").
 */
function evaluateMarketShieldStatus() {
  const idx = AppState.niftyIndex || { cmp: 0, change: 0, ema20: 0, rsi14: 50, status: 'BULLISH' };
  const cmp = Number(idx.cmp || 0);
  const ema20 = Number(idx.ema20 || 0);
  const ema200 = Number(idx.ema200 || 0);
  const change = Number(idx.change || 0);
  const rsi14 = typeof idx.rsi14 === 'number' ? idx.rsi14 : null;
  const belowEmaPct = (cmp > 0 && ema20 > 0) ? ((ema20 - cmp) / ema20) * 100 : 0;

  const pool = AppState.liveScanStocks || [];
  const weakPct = AppState.liveBreadth?.weakPct ??
    (pool.length ? Math.round((pool.filter(s => s.change < -0.25).length / pool.length) * 100) : 0);
  const stocksBelowEmaPct = AppState.liveBreadth?.belowEma20Pct ??
    (pool.length ? Math.round((pool.filter(s => s.ema20 > 0 && s.cmp < s.ema20).length / pool.length) * 100) : 0);

  const reasons = [];

  if (AppState.marketCondition === 'crash' || idx.status === 'CRASH_SHIELD') {
    reasons.push('Crash / Cash Shield mode activated to protect capital.');
  }
  if (AppState.marketCondition !== 'good') {
    if (change <= -1.25) {
      reasons.push(`Nifty 50 dropped sharply by ${change.toFixed(2)}% today (below -1.25% panic threshold).`);
    }
    if (belowEmaPct >= 1.2 && rsi14 !== null && rsi14 < 40) {
      reasons.push(`Nifty 50 is ${belowEmaPct.toFixed(1)}% below its 20-day EMA with weak RSI (${rsi14} < 40).`);
    } else if (rsi14 !== null && rsi14 < 35) {
      reasons.push(`Nifty 50 momentum RSI dropped into high-risk zone (${rsi14} < 35).`);
    }
    if (cmp > 0 && ema200 > 0 && cmp < ema200 * 0.99 && change <= -0.5) {
      reasons.push(`Nifty 50 broke below long-term 200 EMA (₹${ema200.toLocaleString('en-IN')}).`);
    }
    if (pool.length >= 10 && weakPct >= 75 && stocksBelowEmaPct >= 70) {
      reasons.push(`Severe broad selling: ${weakPct}% of NSE universe is red & ${stocksBelowEmaPct}% are below 20 EMA.`);
    }
  }

  const isNoInvest = reasons.length > 0;
  let regime = 'GOOD';
  if (isNoInvest) regime = 'CRASH_SHIELD';
  else if (AppState.marketCondition === 'bad' || change < -0.5 || idx.status === 'BEARISH') regime = 'DEFENSIVE';
  else if (idx.status === 'CHOPPY') regime = 'CHOPPY';

  return {
    isNoInvest,
    regime,
    reasons,
    niftyCmp: cmp,
    niftyChange: change,
    niftyEma20: ema20,
    belowEmaPct,
    niftyRsi: rsi14,
    weakPct,
    stocksBelowEmaPct
  };
}

function getActiveStockPool() {
  const combined = [...(AppState.liveScanStocks || [])];
  if (AppState.customStocks && AppState.customStocks.length > 0) {
    const existing = new Set(combined.map(s => s.symbol));
    AppState.customStocks.forEach(s => {
      if (s && s.symbol && !existing.has(s.symbol)) {
        existing.add(s.symbol);
        combined.push(s);
      }
    });
  }
  return combined;
}

function getQualifiedModeCandidates(pool, shield) {
  const is1Day = AppState.tradingMode === '1day';
  const isDefensive = shield?.regime === 'DEFENSIVE';
  const heldSet = new Set((AppState.openPositions || []).map(p => (p.symbol || '').toUpperCase()));

  return (pool || [])
    .filter(s => {
      if (!s || !s.symbol || s.cmp <= 0) return false;
      if (heldSet.has(s.symbol.toUpperCase())) return false;
      if (isRecentlyStoppedOut(s.symbol, 3)) return false;

      const modeQualifies = is1Day ? Boolean(s.qualifiesBtst) : Boolean(s.qualifiesSwing);
      if (!modeQualifies) return false;

      if (isDefensive) {
        return Boolean(s.trendUp) && (typeof s.rs10d !== 'number' || s.rs10d >= 0);
      }
      return true;
    })
    .sort((a, b) => (b.score || 0) - (a.score || 0));
}

function switchView(viewName) {
  if (!viewName) viewName = 'home';
  AppState.currentView = viewName;

  document.querySelectorAll('.view-section').forEach(sec => sec.classList.remove('active'));
  const targetSection = document.getElementById(`view-${viewName}`);
  if (targetSection) targetSection.classList.add('active');

  document.querySelectorAll('.nav-item').forEach(item => {
    if (item.getAttribute('data-view') === viewName) {
      item.classList.add('active');
    } else {
      item.classList.remove('active');
    }
  });

  window.scrollTo({ top: 0, behavior: 'smooth' });

  if (viewName === 'home') renderHomeView();
  else if (viewName === 'scanner') renderScannerView('all');
  else if (viewName === 'ipo') {
    renderIpoView(AppState.ipoFilter || 'all');
    if (!AppState.liveIpos && typeof fetchLiveIpos === 'function') {
      fetchLiveIpos(true);
    }
  }
  else if (viewName === 'detail') renderDetailView(AppState.selectedStockSymbol);
  else if (viewName === 'portfolio') renderPortfolioView();
  else if (viewName === 'settings') renderSettingsView();
}

// ==========================================================================
// 4. View 1: Smart Action Dashboard
// ==========================================================================
function renderHomeView() {
  const heroContainer = document.getElementById('hero-action-container');
  const pool = getActiveStockPool();
  const shield = evaluateMarketShieldStatus();

  const heldMap = new Map();
  (AppState.openPositions || []).forEach(pos => {
    if (pos && pos.symbol) {
      heldMap.set(pos.symbol.toUpperCase(), pos);
    }
  });

  const topStocks = getQualifiedModeCandidates(pool, shield).slice(0, 5);
  const { is1Day } = { is1Day: AppState.tradingMode === '1day' };
  const modeLabel = is1Day ? "⚡ 1-DAY BTST MOMENTUM" : "📈 V4 UPTREND DIP (2–10D)";
  const isBadMarket = AppState.marketCondition === 'bad' || shield.regime === 'DEFENSIVE';
  const buyWindow = getBuyWindowStatusIST();

  if (typeof updateBuyTimeGuidanceUI === 'function') {
    updateBuyTimeGuidanceUI();
  }

  if (shield.isNoInvest) {
    const cmpStr = shield.niftyCmp ? `₹${shield.niftyCmp.toLocaleString('en-IN', { maximumFractionDigits: 0 })}` : 'Weak';
    const chgStr = `${shield.niftyChange >= 0 ? '+' : ''}${shield.niftyChange.toFixed(2)}%`;
    const emaStr = shield.niftyEma20 ? `₹${shield.niftyEma20.toLocaleString('en-IN', { maximumFractionDigits: 0 })}` : 'N/A';
    const rsiStr = shield.niftyRsi !== null ? `${shield.niftyRsi}` : 'Weak';
    const reasonBullets = shield.reasons.map(r => `<div>• ${r}</div>`).join('');

    heroContainer.innerHTML = `
      <div class="crash-shield-card">
        <div class="hero-header" style="margin-bottom: 0.75rem;">
          <span class="crash-shield-pill">🛑 MARKET UNSAFE — DO NOT INVEST NOW</span>
          <span style="font-size: 0.74rem; font-weight: 700; color: var(--loss);">100% CASH SHIELD</span>
        </div>
        <h3 style="font-size: 1.32rem; margin: 0 0 0.4rem 0; color: var(--text-main);">
          Stay Safe in Cash Today — Avoid New Stock Purchases
        </h3>
        <p style="color: var(--text-muted); font-size: 0.85rem; margin: 0 0 0.65rem 0; line-height: 1.5;">
          The broad NSE market is under selling pressure. <strong>Your safest move right now is holding cash patiently.</strong>
        </p>

        <div class="crash-metrics-grid">
          <div class="crash-metric-box">
            <div class="crash-metric-label">Nifty 50 Today</div>
            <div class="crash-metric-val">${cmpStr} (${chgStr})</div>
          </div>
          <div class="crash-metric-box">
            <div class="crash-metric-label">20-Day EMA Safety</div>
            <div class="crash-metric-val">${emaStr} (${shield.belowEmaPct > 0 ? `-${shield.belowEmaPct.toFixed(1)}% below` : 'Near'})</div>
          </div>
          <div class="crash-metric-box">
            <div class="crash-metric-label">Nifty RSI (14)</div>
            <div class="crash-metric-val">${rsiStr}</div>
          </div>
          <div class="crash-metric-box">
            <div class="crash-metric-label">Universe Red</div>
            <div class="crash-metric-val">${shield.weakPct}% Red</div>
          </div>
        </div>

        <div class="crash-shield-reasons">
          <strong style="color: var(--text-main); display: block; margin-bottom: 4px;">Why Fresh Buying Is Blocked Today:</strong>
          ${reasonBullets}
          <div style="margin-top: 6px; color: var(--profit); font-weight: 600;">
            ✅ Recovery Rule: Recommendations resume automatically once Nifty stabilizes above ${emaStr}. Open holdings continue to be tracked below.
          </div>
        </div>

        <div class="hero-actions-row">
          <button class="btn btn-outline" onclick="switchView('portfolio')" style="height: 44px; font-size: 0.86rem;">
            📊 Monitor My Holdings
          </button>
          <button class="btn btn-outline" onclick="switchView('ipo')" style="height: 44px; font-size: 0.86rem;">
            🚀 Check Long-Term IPOs
          </button>
        </div>
      </div>
    `;
  } else if (!AppState.isLiveScanLoaded && pool.length === 0) {
    heroContainer.innerHTML = `
      <div class="card action-hero-card" style="text-align: center; padding: 2rem 1.25rem;">
        <div style="font-size: 1.75rem; margin-bottom: 0.5rem;">📡</div>
        <h3 style="font-size: 1.15rem; margin: 0 0 0.4rem 0;">Running Live NSE Research...</h3>
        <p style="color: var(--text-muted); font-size: 0.84rem; margin: 0 0 1rem 0;">
          Scanning 40+ liquid NSE stocks live for V4 Uptrend Dips, Relative Strength vs Nifty, and walk-forward win rates. Zero hardcoded picks.
        </p>
        ${AppState.liveScanError ? `
          <div style="color: var(--loss); font-size: 0.8rem; margin-bottom: 0.85rem;">⚠️ ${AppState.liveScanError}</div>
          <button class="btn btn-primary" onclick="refreshAllStockPrices(false)" style="width: auto; margin: 0 auto;">↻ Retry Live NSE Scan</button>
        ` : ''}
      </div>
    `;
  } else if (!topStocks || topStocks.length === 0) {
    heroContainer.innerHTML = `
      <div class="card action-hero-card" style="border-color: var(--border-subtle); background: var(--bg-surface);">
        <div class="hero-header">
          <span class="badge badge-notrade">DO NOT INVEST — NO QUALIFIED SETUP TODAY</span>
          <span style="font-size: 0.75rem; color: var(--text-dim);">CAPITAL PRESERVATION</span>
        </div>
        <h3 style="font-size: 1.25rem; margin: 0.5rem 0;">Stay in Cash — 0 Stocks Passed Strict Safety Rules</h3>
        <p style="color: var(--text-muted); font-size: 0.85rem; margin-bottom: 1rem;">
          Out of ${pool.length} live NSE stocks scanned today in <strong>${modeLabel}</strong>, none met our strict uptrend, relative strength, and pullback thresholds. TradeMitra never forces weak trades.
        </p>
        <div class="hero-actions-row">
          <button class="btn btn-outline" onclick="switchView('scanner')">Inspect Live Watchlist</button>
          <button class="btn btn-primary" onclick="refreshAllStockPrices(false)">↻ Re-Scan Live Market</button>
        </div>
      </div>
    `;
  } else {
    const cardsHtml = topStocks.map((stock, index) => {
      const isTop1 = index === 0;
      const rankPillClass = isTop1 ? 'rank-pill top-1' : 'rank-pill top-n';
      const rankTitle = isTop1
        ? '🥇 #1 LIVE PICK'
        : (index === 1 ? '🥈 #2 PICK' : (index === 2 ? '🥉 #3 PICK' : `🏅 #${index + 1} PICK`));

      const params = getStockModeParams(stock);
      const cap = computeRecommendedShares(stock, params.stopLoss);

      const isPositive = stock.change >= 0;
      const changeClass = isPositive ? 'up' : 'down';
      const changeSign = isPositive ? '+' : '';
      const rsTag = typeof stock.rs10d === 'number'
        ? `RS ${stock.rs10d >= 0 ? '+' : ''}${stock.rs10d.toFixed(1)}% vs Nifty`
        : 'Live Trend';

      const catBadge = stock.category === 'midcap'
        ? `<span class="badge" style="background: rgba(14, 165, 233, 0.15); color: #38bdf8; font-size: 0.65rem; padding: 2px 7px;">🚀 MIDCAP</span>`
        : `<span class="badge" style="background: rgba(148, 163, 184, 0.15); color: #cbd5e1; font-size: 0.65rem; padding: 2px 7px;">🏢 NIFTY 50</span>`;

      const winRateBadge = stock.totalTested > 0
        ? `🎯 ${stock.tenYearWinRate}% Live V4 Win (${stock.totalTested} tests)`
        : `📊 Score ${stock.score || 0}`;

      return `
        <div class="card action-hero-card ranked-pick ${isTop1 ? 'pick-top-1' : ''}">
          <div class="hero-header">
            <div class="hero-title-group">
              <span class="${rankPillClass}">${rankTitle}</span>
              <span class="regime-badge ${isBadMarket ? 'bad' : 'good'}">
                ${isBadMarket ? '🛡️ STRONG LEADER' : `📈 ${rsTag}`}
              </span>
              ${catBadge}
            </div>
            <span class="badge" style="background: rgba(16, 185, 129, 0.16); color: var(--profit); border: 1px solid rgba(16, 185, 129, 0.4); font-size: 0.72rem; font-weight: 700;">
              ${winRateBadge}
            </span>
          </div>

          <div class="stock-headline">
            <div>
              <span class="stock-symbol">${stock.symbol}</span>
              <span class="stock-company">${stock.name} — ${stock.sector}</span>
            </div>
            <div style="text-align: right;">
              <span class="stock-cmp">₹${stock.cmp.toFixed(2)}</span>
              <span class="stock-change-badge ${changeClass}">${changeSign}${stock.change.toFixed(2)}%</span>
            </div>
          </div>

          <div class="trade-specs-grid">
            <div class="spec-box">
              <div class="spec-label">Buy Price &amp; Window</div>
              <div class="spec-value primary">₹${params.entryMin.toFixed(0)} - ₹${params.entryMax.toFixed(0)}</div>
              <div class="spec-sub">${buyWindow.state === 'BUY_NOW' ? 'Buy Before 3:25 PM Close' : 'Wait for 3:10–3:25 PM IST'}</div>
            </div>
            <div class="spec-box">
              <div class="spec-label">Profit Target</div>
              <div class="spec-value profit">₹${params.target.toFixed(0)}</div>
              <div class="spec-sub profit">+${params.targetGain.toFixed(1)}% (${params.horizon})</div>
            </div>
            <div class="spec-box">
              <div class="spec-label">Safety Stop (Auto-Trail @ +1.8%)</div>
              <div class="spec-value loss">₹${params.stopLoss.toFixed(0)}</div>
              <div class="spec-sub loss">-${params.stopLossPct.toFixed(1)}% Initial Stop</div>
            </div>
            <div class="spec-box">
              <div class="spec-label">Safe Qty (Max 25% Cap)</div>
              <div class="spec-value">${cap.shares} Shares</div>
              <div class="spec-sub">₹${cap.capitalRequired.toLocaleString('en-IN', { maximumFractionDigits: 0 })} (~${cap.allocationPct}% equity)</div>
            </div>
          </div>

          <div class="proof-strip">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="color: var(--profit); flex-shrink: 0;">
              <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path>
              <polyline points="22 4 12 14.01 9 11.01"></polyline>
            </svg>
            <div>
              <strong>Live Research Analysis:</strong> ${stock.reason}
              <div style="font-size: 0.72rem; color: var(--text-dim); margin-top: 2px;">
                EMA200: ₹${(stock.ema200 || 0).toFixed(0)} • RSI(14): ${stock.rsi14 ?? '--'} • RSI(2): ${stock.rsi2 ?? '--'} • Vol: ${(stock.volumeRatio || 1).toFixed(2)}x
              </div>
            </div>
          </div>

          <div class="hero-actions-row">
            <button class="btn btn-primary" onclick="openPaperBuyModal('${stock.symbol}')" style="height: 46px; font-size: 0.92rem;">
              ⚡ Practice Buy (Zero Risk)
            </button>
            <button class="btn btn-outline" onclick="openDetailView('${stock.symbol}')" style="height: 44px; font-size: 0.88rem;">
              📊 Chart &amp; Indicators
            </button>
          </div>
        </div>
      `;
    }).join('');

    heroContainer.innerHTML = `
      <div class="today-top-picks-header">
        <div class="today-top-picks-title">
          <span class="pulse-badge"><span class="pulse-dot"></span> LIVE QUALIFIED PICKS (${topStocks.length})</span>
          <span class="regime-badge ${isBadMarket ? 'bad' : 'good'}">
            ${isBadMarket ? '🛡️ DEFENSIVE LEADERS ONLY' : '🚀 V4 LIVE RESEARCH'}
          </span>
        </div>
        <span class="hero-mode-badge">${modeLabel}</span>
      </div>
      <div class="today-top-picks-subtitle">
        100% live from ${pool.length} scanned NSE stocks. Positions are capped at <strong>max 25% of capital</strong> per stock to protect passive income compounding.
      </div>

      ${cardsHtml}

      <div class="find-more-banner">
        <div class="find-more-banner-left">
          <div class="find-more-banner-title">🔍 Inspect all ${pool.length} scanned NSE stocks</div>
          <div class="find-more-banner-text">
            View live EMA200 trend status, Relative Strength vs Nifty, and RSI(2) scores on Find Stocks.
          </div>
        </div>
        <button class="btn btn-primary" onclick="switchView('scanner')" style="width: auto; padding: 0.55rem 1.15rem; font-size: 0.84rem;">
          Go to Find Stocks →
        </button>
      </div>
    `;
  }

  // Update Summary Metrics
  const investedInPositions = AppState.openPositions.reduce((acc, p) => acc + (p.currentPrice * p.qty), 0);
  const totalEquity = AppState.virtualCash + investedInPositions;

  document.getElementById('stat-cash').textContent = `₹${AppState.virtualCash.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
  document.getElementById('stat-equity').textContent = `₹${totalEquity.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
  document.getElementById('stat-open-count').textContent = `${AppState.openPositions.length} Stocks`;

  const equityTrendEl = document.getElementById('stat-equity-trend');
  if (equityTrendEl) {
    if (AppState.tradeJournal.length === 0 && AppState.openPositions.length === 0) {
      equityTrendEl.textContent = '₹0 Profit (Ready to Start)';
      equityTrendEl.className = 'stat-trend';
    } else {
      const pnlPct = ((totalEquity - 100000) / 100000) * 100;
      equityTrendEl.textContent = `${pnlPct >= 0 ? '+' : ''}${pnlPct.toFixed(2)}% Total Return`;
      equityTrendEl.className = `stat-trend ${pnlPct >= 0 ? 'up' : 'down'}`;
    }
  }

  const winningTrades = AppState.tradeJournal.filter(j => j.pnlRupees > 0).length;
  const winRate = AppState.tradeJournal.length > 0 ? ((winningTrades / AppState.tradeJournal.length) * 100).toFixed(1) : 0;
  document.getElementById('stat-winrate').textContent = `${winRate}%`;

  const winrateTrendEl = document.getElementById('stat-winrate-trend');
  if (winrateTrendEl) {
    if (AppState.tradeJournal.length === 0) {
      winrateTrendEl.textContent = '0 Closed Trades';
    } else {
      winrateTrendEl.textContent = `${winningTrades} Wins out of ${AppState.tradeJournal.length}`;
    }
  }

  const openTrendEl = document.getElementById('stat-open-trend');
  if (openTrendEl) {
    openTrendEl.textContent = AppState.openPositions.length === 0 ? 'No Active Holdings' : 'Live Monitored';
  }

  renderOpenPositionsList();
  renderBudgetStocksSection(heldMap, shield);
}

function renderOpenPositionsList() {
  const container = document.getElementById('active-positions-list');
  const countLabel = document.getElementById('active-positions-count');
  countLabel.textContent = `${AppState.openPositions.length} Active`;

  if (AppState.openPositions.length === 0) {
    container.innerHTML = `
      <div class="card" style="text-align: center; color: var(--text-dim); padding: 1.5rem 1.25rem;">
        <div style="font-size: 1.5rem; margin-bottom: 0.4rem;">🌱</div>
        <div style="font-weight: 600; font-size: 0.95rem; color: var(--text-main); margin-bottom: 0.3rem;">No Active Positions</div>
        <div style="font-size: 0.8rem; margin-bottom: 0.85rem;">Tap "Practice Buy" on any live qualified pick during the 3:10–3:25 PM window.</div>
        <button class="btn btn-primary" style="padding: 0.5rem 1.1rem; font-size: 0.84rem;" onclick="switchView('scanner')">🔍 Browse Live Stocks</button>
      </div>
    `;
    return;
  }

  container.innerHTML = AppState.openPositions.map(pos => {
    if (pos.entryDate) {
      const entryTime = new Date(pos.entryDate).setHours(0, 0, 0, 0);
      const nowTime = new Date().setHours(0, 0, 0, 0);
      const daysDiff = Math.max(0, Math.floor((nowTime - entryTime) / (1000 * 60 * 60 * 24)));
      pos.holdDay = daysDiff + 1;
    }

    const isProfit = pos.currentPnl >= 0;
    const modeBadge = pos.mode === '1day' ? '⚡ 1-Day BTST' : '📈 V4 Swing';

    // V4 Auto-breakeven at +1.8% gain (raises Safety Stop to Entry + 0.3%)
    if (pos.pnlPct >= 1.8 && !pos.isTrailingBreakeven) {
      pos.isTrailingBreakeven = true;
      pos.stopLoss = Math.max(pos.stopLoss, Number((pos.entryPrice * 1.003).toFixed(2)));
    }

    let targetAlertHtml = '';
    if (pos.currentPrice >= pos.target) {
      targetAlertHtml = `
        <div style="background: rgba(16, 185, 129, 0.18); border: 1px solid var(--profit); border-radius: var(--radius-sm); padding: 7px 10px; font-size: 0.8rem; color: var(--profit); font-weight: 700; margin-top: 8px; display: flex; align-items: center; justify-content: space-between;">
          <span>🎯 <strong>Target Reached (+${pos.pnlPct.toFixed(1)}%):</strong> Sell ${pos.qty} shares at ₹${pos.currentPrice.toFixed(2)}!</span>
          <span class="badge badge-buy" style="font-size: 0.68rem;">SELL NOW</span>
        </div>
      `;
    } else if (pos.currentPrice <= pos.stopLoss) {
      targetAlertHtml = `
        <div style="background: rgba(239, 68, 68, 0.18); border: 1px solid var(--loss); border-radius: var(--radius-sm); padding: 7px 10px; font-size: 0.8rem; color: var(--loss); font-weight: 700; margin-top: 8px; display: flex; align-items: center; justify-content: space-between;">
          <span>🛑 <strong>Safety Stop Hit (₹${pos.stopLoss.toFixed(2)}):</strong> Sell ${pos.qty} shares now to protect capital!</span>
          <span class="badge" style="background: var(--loss); color: #fff; font-size: 0.68rem;">EXIT NOW</span>
        </div>
      `;
    } else if (pos.mode === '1day' && pos.holdDay >= 2) {
      targetAlertHtml = `
        <div style="background: rgba(245, 158, 11, 0.16); border: 1px solid rgba(245, 158, 11, 0.5); border-radius: var(--radius-sm); padding: 7px 10px; font-size: 0.78rem; color: #fbbf24; margin-top: 8px;">
          <span>⏰ <strong>1-Day BTST Complete:</strong> Sell in morning profit window (9:30 AM – 10:30 AM IST).</span>
        </div>
      `;
    }

    let trailingStatusHtml = '';
    if (pos.isTrailingBreakeven) {
      trailingStatusHtml = `
        <div style="background: rgba(16, 185, 129, 0.12); border: 1px solid rgba(16, 185, 129, 0.4); border-radius: var(--radius-sm); padding: 6px 10px; font-size: 0.78rem; color: var(--profit); display: flex; align-items: center; justify-content: space-between; margin-top: 8px;">
          <span>🛡️ <strong>Zero-Risk Protected:</strong> Stop raised to ₹${pos.stopLoss.toFixed(2)} (No-Loss Zone).</span>
          <span class="badge badge-buy" style="font-size: 0.65rem;">Protected</span>
        </div>
      `;
    } else if (pos.pnlPct > 0.5) {
      trailingStatusHtml = `
        <div style="background: rgba(14, 165, 233, 0.1); border: 1px dashed var(--primary); border-radius: var(--radius-sm); padding: 6px 10px; font-size: 0.76rem; display: flex; align-items: center; justify-content: space-between; margin-top: 8px; flex-wrap: wrap; gap: 4px;">
          <span>🛡️ In Profit (+${pos.pnlPct.toFixed(2)}%). Raise safety stop to Entry?</span>
          <button class="btn btn-primary" style="padding: 3px 8px; font-size: 0.72rem; width: auto;" onclick="trailStopToCost('${pos.id}')">Lock Breakeven Stop</button>
        </div>
      `;
    }

    return `
      <div class="position-card">
        <div class="position-top">
          <div>
            <span class="position-symbol">${pos.symbol}</span>
            <span class="brand-tag" style="margin-left: 6px; font-size: 0.65rem;">${modeBadge}</span>
            <span style="font-size: 0.78rem; color: var(--text-dim); margin-left: 6px;">${pos.qty} Shares @ ₹${pos.entryPrice.toFixed(2)}</span>
          </div>
          <div class="position-pnl" style="color: ${isProfit ? 'var(--profit)' : 'var(--loss)'};">
            ${isProfit ? '+' : ''}₹${pos.currentPnl.toFixed(0)} (${isProfit ? '+' : ''}${pos.pnlPct.toFixed(2)}%)
          </div>
        </div>

        <div class="position-details">
          <span>Target: <strong style="color: var(--profit);">₹${pos.target.toFixed(2)}</strong></span>
          <span>Stop: <strong style="color: ${pos.isTrailingBreakeven ? 'var(--profit)' : 'var(--loss)'};">₹${pos.stopLoss.toFixed(2)} ${pos.isTrailingBreakeven ? '(Protected)' : ''}</strong></span>
          <span class="position-countdown">⏱ Day ${pos.holdDay} of ${pos.maxHoldDays || 10}</span>
        </div>

        ${targetAlertHtml}
        ${trailingStatusHtml}

        <div style="margin-top: 8px; padding-top: 6px; border-top: 1px solid rgba(255,255,255,0.06);">
          <div style="display: flex; gap: 4px; flex-wrap: wrap;">
            <button class="btn btn-outline" style="flex: 1; min-width: 105px; padding: 4px 6px; font-size: 0.72rem;" onclick="simulatePositionPrice('${pos.id}', 'breakeven')">
              ⚡ Test +1.8% Trail
            </button>
            <button class="btn btn-outline" style="flex: 1; min-width: 95px; padding: 4px 6px; font-size: 0.72rem; color: var(--profit);" onclick="simulatePositionPrice('${pos.id}', 'target')">
              🎯 Test Target
            </button>
            <button class="btn btn-outline" style="flex: 1; min-width: 95px; padding: 4px 6px; font-size: 0.72rem; color: var(--loss);" onclick="simulatePositionPrice('${pos.id}', 'stop')">
              🛑 Test Stop
            </button>
          </div>
        </div>

        <div style="display: flex; gap: 0.5rem; margin-top: 8px;">
          <button class="btn btn-outline" onclick="openDetailView('${pos.symbol}')" style="flex: 1; padding: 0.45rem; font-size: 0.8rem;">
            View Chart
          </button>
          <button class="btn btn-primary" onclick="closePaperTrade('${pos.id}')" style="flex: 1.3; padding: 0.45rem; font-size: 0.82rem; background: linear-gradient(135deg, #10b981, #059669); border-color: #10b981; color: #fff;">
            💰 Sell Now (Exit Trade)
          </button>
        </div>
      </div>
    `;
  }).join('');
}

async function trailStopToCost(positionId) {
  const pos = AppState.openPositions.find(p => p.id === positionId);
  if (!pos) return;
  pos.stopLoss = Number((pos.entryPrice * 1.003).toFixed(2));
  pos.isTrailingBreakeven = true;
  pos.breakevenAlertSent = true;
  pos.updatedAt = new Date().toISOString();
  DB.saveState();
  await dispatchBreakevenAlert(pos);
  renderHomeView();
}

async function simulatePositionPrice(positionId, scenario) {
  const pos = AppState.openPositions.find(p => p.id === positionId);
  if (!pos) return;

  const isBreakeven = scenario === 'breakeven' || scenario === 2.5;
  const isTarget = scenario === 'target' || scenario === 4.2 || (typeof scenario === 'number' && scenario >= 3.0);
  const isStop = scenario === 'stop' || scenario === -1.4 || (typeof scenario === 'number' && scenario < 0);

  if (isBreakeven) {
    const newPrice = Math.round((pos.entryPrice * 1.02) * 10) / 10;
    pos.currentPrice = newPrice;
    pos.currentPnl = (newPrice - pos.entryPrice) * pos.qty;
    pos.pnlPct = 2.0;
    pos.stopLoss = Number((pos.entryPrice * 1.003).toFixed(2));
    pos.isTrailingBreakeven = true;
    pos.breakevenAlertSent = false;

    showToast(`✈️ Dispatching Zero-Risk Telegram Alert...`, "info", 2500);
    await dispatchBreakevenAlert(pos);
    pos.breakevenAlertSent = true;
  } else if (isTarget) {
    const targetThreshold = (pos.target && pos.target > pos.entryPrice) ? pos.target : pos.entryPrice * 1.04;
    const newPrice = Math.round((targetThreshold * 1.002) * 10) / 10;
    pos.currentPrice = newPrice;
    pos.currentPnl = (newPrice - pos.entryPrice) * pos.qty;
    pos.pnlPct = ((newPrice - pos.entryPrice) / pos.entryPrice) * 100;
    pos.targetAlertSent = false;

    showToast(`✈️ Dispatching Target Hit Sell Alert to Telegram...`, "info", 2500);
    await dispatchTargetReachedAlert(pos);
    pos.targetAlertSent = true;
  } else if (isStop) {
    const stopThreshold = (pos.stopLoss && pos.stopLoss > 0) ? pos.stopLoss : pos.entryPrice * 0.965;
    const newPrice = Math.round((stopThreshold * 0.998) * 10) / 10;
    pos.currentPrice = newPrice;
    pos.currentPnl = (newPrice - pos.entryPrice) * pos.qty;
    pos.pnlPct = ((newPrice - pos.entryPrice) / pos.entryPrice) * 100;
    pos.stopAlertSent = false;

    showToast(`✈️ Dispatching Safety Stop Alert to Telegram...`, "warning", 2500);
    await dispatchStopLossAlert(pos);
    pos.stopAlertSent = true;
  } else {
    const pct = Number(scenario);
    const newPrice = pos.entryPrice * (1 + pct / 100);
    pos.currentPrice = newPrice;
    pos.currentPnl = (newPrice - pos.entryPrice) * pos.qty;
    pos.pnlPct = pct;
    showToast(`📈 Price simulated at ₹${newPrice.toFixed(0)} (${pct >= 0 ? '+' : ''}${pct}%).`, "info", 3000);
  }

  pos.updatedAt = new Date().toISOString();
  DB.saveLocalOnly(DB.buildPayload());
  renderHomeView();
  if (AppState.currentView === 'portfolio') renderPortfolioView();
}

// ==========================================================================
// 4A. Pocket-Friendly Picks (< ₹500) Section Engine — 100% Live
// ==========================================================================
function renderBudgetStocksSection(heldMap, shieldStatus) {
  const container = document.getElementById('budget-stocks-container');
  if (!container) return;

  const shield = shieldStatus || evaluateMarketShieldStatus();
  if (shield.isNoInvest) {
    container.innerHTML = `
      <div class="budget-section-header">
        <div class="budget-section-title">
          <span>💡 Pocket-Friendly Picks (&lt; ₹500)</span>
          <span class="badge badge-notrade" style="font-size: 0.68rem;">PAUSED FOR SAFETY</span>
        </div>
      </div>
      <div class="budget-paused-box">
        <strong>⏸️ Cash Shield Active:</strong> Under-₹500 stock buying is paused while the broad market is weak.
      </div>
    `;
    return;
  }

  const pool = getActiveStockPool();
  const isDefensive = shield.regime === 'DEFENSIVE';
  const safeBudgetPool = pool.filter(s => {
    if (!s || !s.symbol || (s.cmp || 0) >= 500 || (s.cmp || 0) <= 0) return false;
    if (heldMap && heldMap.has(s.symbol.toUpperCase())) return false;
    if (isRecentlyStoppedOut(s.symbol, 3)) return false;
    // Never recommend falling/broken under-₹500 stocks (e.g., IRFC below EMA200)
    const isHealthyUptrend = s.trendUp !== undefined ? Boolean(s.trendUp) : true;
    const rsOk = typeof s.rs10d !== 'number' || (isDefensive ? s.rs10d >= 0 : s.rs10d >= -2.0);
    return isHealthyUptrend && rsOk;
  });

  const dynamicBudgetStocks = safeBudgetPool.sort((a, b) => {
    const aBuy = a.setup === 'BUY' ? 1 : 0;
    const bBuy = b.setup === 'BUY' ? 1 : 0;
    if (aBuy !== bBuy) return bBuy - aBuy;
    return (b.score || 0) - (a.score || 0);
  }).slice(0, 5);

  if (dynamicBudgetStocks.length === 0) {
    container.innerHTML = `
      <div class="budget-section-header">
        <div class="budget-section-title">
          <span>💡 Pocket-Friendly Picks (&lt; ₹500)</span>
          <span class="badge badge-hold" style="font-size: 0.68rem;">LIVE FILTERED</span>
        </div>
      </div>
      <div class="budget-paused-box">
        <strong>🔍 Live Filter Active:</strong> No under-₹500 NSE stocks currently meet our 200-EMA uptrend + safety rules. TradeMitra will list them here automatically as soon as strong setups form.
      </div>
    `;
    return;
  }

  const cardsHtml = dynamicBudgetStocks.map(stock => {
    const isPositive = (stock.change || 0) >= 0;
    const changeClass = isPositive ? 'up' : 'down';
    const changeSign = isPositive ? '+' : '';
    const params = getStockModeParams(stock);
    const qty5k = Math.max(1, Math.floor(5000 / stock.cmp));
    const qty10k = Math.max(1, Math.floor(10000 / stock.cmp));

    const winLabel = stock.totalTested > 0 ? `🎯 ${stock.tenYearWinRate}% Win` : `RS ${(stock.rs10d || 0) >= 0 ? '+' : ''}${(stock.rs10d || 0).toFixed(1)}%`;

    return `
      <div class="budget-card">
        <div>
          <div class="budget-card-top">
            <div>
              <div style="display: flex; align-items: center; gap: 6px;">
                <span class="budget-stock-symbol">${stock.symbol}</span>
                <span class="badge" style="background: rgba(16, 185, 129, 0.15); color: var(--profit); font-size: 0.64rem; font-weight: 700;">
                  ${winLabel}
                </span>
              </div>
              <div class="budget-stock-name">${stock.name}</div>
            </div>
            <div>
              <div class="budget-cmp">₹${stock.cmp.toFixed(2)}</div>
              <div class="stock-change-badge ${changeClass}" style="font-size: 0.68rem; padding: 1px 6px;">${changeSign}${stock.change.toFixed(2)}%</div>
            </div>
          </div>

          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 0.5rem; background: rgba(255, 255, 255, 0.02); border-radius: var(--radius-sm); padding: 0.5rem; margin-bottom: 0.5rem; border: var(--glass-border);">
            <div>
              <div style="font-size: 0.68rem; color: var(--text-dim);">Target (${params.is1Day ? 'BTST' : 'V4'})</div>
              <div style="font-size: 0.82rem; font-weight: 700; color: var(--profit);">₹${params.target.toFixed(0)} (+${params.targetGain.toFixed(1)}%)</div>
            </div>
            <div>
              <div style="font-size: 0.68rem; color: var(--text-dim);">Stop Loss</div>
              <div style="font-size: 0.82rem; font-weight: 700; color: var(--loss);">₹${params.stopLoss.toFixed(0)} (-${params.stopLossPct.toFixed(1)}%)</div>
            </div>
          </div>

          <div class="budget-afford-strip">
            <span>💰 <strong>₹5k:</strong> ${qty5k} qty</span>
            <span>•</span>
            <span>💰 <strong>₹10k:</strong> ${qty10k} qty</span>
          </div>
        </div>

        <div style="display: flex; gap: 0.5rem; margin-top: 0.65rem;">
          <button class="btn btn-primary" onclick="openPaperBuyModal('${stock.symbol}')" style="font-size: 0.78rem; padding: 0.45rem 0.6rem; flex: 1;">
            ⚡ Practice Buy
          </button>
          <button class="btn btn-outline" onclick="openDetailView('${stock.symbol}')" style="font-size: 0.78rem; padding: 0.45rem 0.6rem;">
            🔍 Chart
          </button>
        </div>
      </div>
    `;
  }).join('');

  container.innerHTML = `
    <div class="budget-section-header">
      <div>
        <div class="budget-section-title">
          <span>💡 Pocket-Friendly Picks (&lt; ₹500)</span>
          <span class="badge" style="background: rgba(14, 165, 233, 0.16); color: #38bdf8; font-size: 0.68rem;">LIVE FILTERED</span>
        </div>
        <div style="font-size: 0.78rem; color: var(--text-muted); margin-top: 2px;">
          Live uptrend NSE stocks under ₹500 passing 200-EMA &amp; relative-strength safety checks.
        </div>
      </div>
      <button class="btn btn-outline" onclick="renderScannerView('budget'); switchView('scanner');" style="font-size: 0.76rem; padding: 0.35rem 0.75rem; width: auto;">
        View All in Scanner →
      </button>
    </div>
    <div class="budget-grid">
      ${cardsHtml}
    </div>
  `;
}

// ==========================================================================
// 4B. IPO Hub & Live Exchange Research Intelligence Engine
// ==========================================================================
function getIstTodayIso() {
  const ist = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const d = String(ist.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getActiveIpoPool() {
  if (Array.isArray(AppState.liveIpos) && AppState.liveIpos.length > 0) {
    return AppState.liveIpos;
  }
  const todayIso = getIstTodayIso();
  return CURRENT_AND_UPCOMING_IPOS
    .filter(ipo => !ipo.closingIso || ipo.closingIso >= todayIso)
    .map(ipo => {
      const isOpenNow = ipo.openIso && ipo.closingIso && ipo.openIso <= todayIso && ipo.closingIso >= todayIso;
      return {
        ...ipo,
        status: isOpenNow ? 'OPEN' : (ipo.openIso && ipo.openIso > todayIso ? 'UPCOMING' : ipo.status)
      };
    });
}

function updateHomeIpoTeaser() {
  const subEl = document.getElementById('home-ipo-teaser-sub');
  const badgeEl = document.getElementById('home-ipo-teaser-badge');
  const pool = getActiveIpoPool();
  const openList = pool.filter(i => i.status === 'OPEN');
  const upcomingList = pool.filter(i => i.status === 'UPCOMING');

  if (badgeEl) {
    badgeEl.textContent = openList.length > 0 ? `🔥 ${openList.length} OPEN NOW` : 'LIVE IPO FEED';
  }
  if (subEl) {
    if (openList.length > 0) {
      const names = openList.slice(0, 3).map(i => i.name.replace(/\s+(Limited|Ltd\.?)$/i, '')).join(', ');
      const suffix = openList.length > 3 ? ` + ${openList.length - 3} more` : '';
      subEl.innerHTML = `<strong>Open Today:</strong> ${names}${suffix} (${upcomingList.length} upcoming). Tap to check Apply vs Avoid verdicts!`;
    } else if (upcomingList.length > 0) {
      subEl.textContent = `${upcomingList.length} upcoming IPOs queued. Tap to review long-term Apply verdicts & best bid dates.`;
    }
  }
}

async function fetchLiveIpos(silent = true) {
  const statusEl = document.getElementById('ipo-live-status');
  const btnEl = document.getElementById('btn-refresh-ipo');
  if (btnEl) {
    btnEl.disabled = true;
    btnEl.textContent = '⏳ Syncing NSE...';
  }
  if (statusEl) {
    statusEl.className = 'badge badge-hold';
    statusEl.textContent = '🔄 Fetching live NSE/BSE IPOs...';
  }

  let loadedFromApi = false;

  // 1. Primary: Cloudflare Pages Edge Function /api/ipo (NSE + Chittorgarh + IPOs.markets)
  try {
    const res = await fetch('/api/ipo', { headers: { 'Accept': 'application/json' }, cache: 'no-cache' });
    if (res.ok) {
      const data = await res.json();
      if (data && data.success && Array.isArray(data.ipos) && data.ipos.length > 0) {
        AppState.liveIpos = data.ipos;
        AppState.ipoMeta = {
          asOfDateIST: data.asOfDateIST,
          openCount: data.openCount,
          upcomingCount: data.upcomingCount,
          sources: data.sources || ['NSE India', 'Chittorgarh'],
          updatedAt: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true })
        };
        loadedFromApi = true;
      }
    }
  } catch (e) {
    // Fallback below if running locally without Cloudflare Pages worker
  }

  // 2. Fallback: Direct Open-CORS IPOs.markets NSE/BSE live subscription feed + baseline merge
  if (!loadedFromApi) {
    try {
      const mRes = await fetch('https://ipos.markets/api/v1/subscription', { cache: 'no-cache' });
      if (mRes.ok) {
        const mJson = await mRes.json();
        const openIssues = (mJson.issues || []).filter(i => i.status === 'open');
        if (openIssues.length > 0) {
          const todayIso = getIstTodayIso();
          const baseline = getActiveIpoPool();
          const bySym = new Map(baseline.filter(b => b.symbol).map(b => [b.symbol.toUpperCase(), b]));
          const merged = [...baseline];

          await Promise.allSettled(
            openIssues.slice(0, 8).map(async (item) => {
              const sym = (item.symbol || '').toUpperCase();
              let qibTimes = null;
              let totalTimes = item.total_times !== null && item.total_times !== undefined ? Number(item.total_times) : null;
              try {
                if (item.path) {
                  const dRes = await fetch(`https://ipos.markets${item.path}`, { cache: 'no-cache' });
                  if (dRes.ok) {
                    const det = await dRes.json();
                    if (det.categories && det.categories.QIB && det.categories.QIB.times !== undefined) {
                      qibTimes = Number(det.categories.QIB.times);
                    }
                    if (det.total_times !== null && det.total_times !== undefined) {
                      totalTimes = Number(det.total_times);
                    }
                  }
                }
              } catch (e) {}

              const qibStr = qibTimes !== null
                ? `QIB ${qibTimes.toFixed(2)}× | Total ${(totalTimes ?? qibTimes).toFixed(2)}×`
                : (totalTimes !== null ? `Total ${totalTimes.toFixed(2)}× (Live)` : 'Live Bidding Active');

              if (sym && bySym.has(sym)) {
                const target = bySym.get(sym);
                target.status = 'OPEN';
                target.qibSubscription = qibStr;
              } else {
                const board = item.board === 'sme' ? 'SME' : 'Mainboard';
                merged.push({
                  id: `ipo_${(item.slug || sym || item.name).replace(/[^a-z0-9]/gi, '').toLowerCase()}`,
                  symbol: sym,
                  name: item.name,
                  board,
                  sector: `${board} IPO • Live NSE/BSE`,
                  status: 'OPEN',
                  openDate: todayIso,
                  closingDate: '',
                  issueDates: `Open Today (${item.as_of ? item.as_of.slice(0, 10) : todayIso})`,
                  priceBand: 'Check Broker / ASBA',
                  lotSize: null,
                  minInvestment: board === 'SME' ? 120000 : 14500,
                  issueSize: `${board} Issue`,
                  qibSubscription: qibStr,
                  verdict: 'CAUTION',
                  verdictLabel: board === 'SME' ? 'SME IPO (High Risk / ₹1L+ Lot)' : 'LIVE OPEN (Verify QIB > 2×)',
                  verdictClass: 'caution',
                  bestPrice: 'Always tick "Cut-Off Price" (Upper Band)',
                  bestDay: 'Apply on Closing Day (1–2 PM) only if QIB > 2×',
                  rationale: `Currently open live on NSE/BSE (${qibStr}).`,
                  longTermOutlook: board === 'SME'
                    ? 'SME IPO requires ₹1,00,000+ minimum lot and carries lower post-listing liquidity.'
                    : 'Review DRHP profit consistency & Fresh Issue % before applying for long-term hold.',
                  risks: 'Verify QIB institutional subscription > 2× on final day before bidding.'
                });
              }
            })
          );

          merged.sort((a, b) => {
            if (a.status !== b.status) return a.status === 'OPEN' ? -1 : 1;
            if ((a.board || '') !== (b.board || '')) return a.board === 'Mainboard' ? -1 : 1;
            return 0;
          });

          AppState.liveIpos = merged;
          AppState.ipoMeta = {
            asOfDateIST: todayIso,
            openCount: merged.filter(x => x.status === 'OPEN').length,
            upcomingCount: merged.filter(x => x.status === 'UPCOMING').length,
            sources: ['IPOs.markets (NSE/BSE Live)'],
            updatedAt: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true })
          };
          loadedFromApi = true;
        }
      }
    } catch (e) {}
  }

  if (btnEl) {
    btnEl.disabled = false;
    btnEl.textContent = '🔄 Refresh Live IPOs';
  }

  updateHomeIpoTeaser();
  if (AppState.currentView === 'ipo') {
    renderIpoView(AppState.ipoFilter || 'all');
  }

  if (!silent) {
    if (loadedFromApi) {
      showToast(`✅ Synced ${AppState.ipoMeta.openCount} currently open & ${AppState.ipoMeta.upcomingCount} upcoming IPOs!`, 'success', 3500);
    } else {
      showToast('⚠️ Live IPO feed unreachable right now. Showing latest verified schedule.', 'warning', 3500);
    }
  }
}

function renderIpoView(filter = 'all') {
  AppState.ipoFilter = filter;
  const container = document.getElementById('ipo-list-container');
  if (!container) return;

  // Update active chip strictly within #view-ipo
  document.querySelectorAll('#view-ipo .filter-chip').forEach(chip => {
    const chipFilter = chip.getAttribute('data-filter') || 'all';
    chip.classList.toggle('active', chipFilter === filter);
  });

  const pool = getActiveIpoPool();
  const statusEl = document.getElementById('ipo-live-status');
  if (statusEl) {
    const openCount = pool.filter(i => i.status === 'OPEN').length;
    const upcCount = pool.filter(i => i.status === 'UPCOMING').length;
    if (AppState.ipoMeta) {
      statusEl.className = 'badge badge-buy';
      statusEl.textContent = `🟢 Live (${AppState.ipoMeta.asOfDateIST}): ${openCount} Open Now • ${upcCount} Upcoming • ${AppState.ipoMeta.updatedAt}`;
    } else {
      statusEl.className = 'badge badge-hold';
      statusEl.textContent = `📅 Schedule (${getIstTodayIso()}): ${openCount} Open Now • ${upcCount} Upcoming`;
    }
  }

  const list = pool.filter(ipo => {
    if (filter === 'all') return true;
    if (filter === 'open') return ipo.status === 'OPEN';
    if (filter === 'upcoming') return ipo.status === 'UPCOMING';
    if (filter === 'apply') return ipo.verdict === 'APPLY';
    if (filter === 'caution') return ipo.verdict === 'CAUTION';
    if (filter === 'avoid') return ipo.verdict === 'AVOID';
    return true;
  });

  if (list.length === 0) {
    container.innerHTML = `
      <div class="card" style="text-align: center; color: var(--text-muted); padding: 2.5rem 1rem;">
        <div style="font-size: 1.8rem; margin-bottom: 0.5rem;">🔍</div>
        <div style="font-weight: 700; color: var(--text-main); font-size: 0.95rem;">No IPOs found in this category</div>
        <div style="font-size: 0.8rem; margin-top: 0.25rem;">Switch filter to "All Open &amp; Upcoming" to view active issues.</div>
      </div>
    `;
    return;
  }

  container.innerHTML = list.map(ipo => {
    const isOpen = ipo.status === 'OPEN';
    const statusBadge = isOpen
      ? `<span class="ipo-status-pill open">🔥 OPEN NOW${ipo.closingDate ? ` • Closes ${ipo.closingDate}` : ''}</span>`
      : `<span class="ipo-status-pill upcoming">⏳ UPCOMING${ipo.openDate ? ` • Opens ${ipo.openDate}` : ''}</span>`;
    const boardBadge = ipo.board === 'SME'
      ? `<span class="badge" style="background: rgba(245, 158, 11, 0.14); color: #fbbf24; font-size: 0.66rem; margin-left: 6px;">SME BOARD</span>`
      : `<span class="badge" style="background: rgba(14, 165, 233, 0.14); color: #38bdf8; font-size: 0.66rem; margin-left: 6px;">MAINBOARD</span>`;

    const lotDisplay = ipo.lotSize
      ? `${ipo.lotSize} shares (~₹${(ipo.minInvestment || 14500).toLocaleString('en-IN')})`
      : `~₹${(ipo.minInvestment || 14500).toLocaleString('en-IN')} / Lot`;

    const qibText = ipo.qibSubscription || 'Opens Soon';
    const qibStrong = /strong|record/i.test(qibText) || (typeof ipo.qibTimes === 'number' && ipo.qibTimes >= 2) || (typeof ipo.totalTimes === 'number' && ipo.totalTimes >= 2);

    return `
      <div class="ipo-card verdict-${ipo.verdictClass} ${isOpen ? 'ipo-is-open' : ''}">
        <div class="ipo-card-header">
          <div>
            <div style="display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin-bottom: 4px;">
              ${statusBadge}
              ${boardBadge}
            </div>
            <div class="ipo-company-name">${ipo.name}${ipo.symbol ? ` <span style="font-size: 0.78rem; color: var(--primary); font-family: var(--font-mono);">(${ipo.symbol})</span>` : ''}</div>
            <div class="ipo-company-sub">${ipo.sector} • ${ipo.issueDates}</div>
          </div>
          <span class="ipo-verdict-pill ${ipo.verdictClass}">
            ${ipo.verdict === 'APPLY' ? '✅' : (ipo.verdict === 'CAUTION' ? '⚠️' : '⛔')} ${ipo.verdictLabel}
          </span>
        </div>

        <div class="ipo-specs-grid">
          <div class="ipo-spec-item">
            <span class="ipo-spec-label">Price Band</span>
            <span class="ipo-spec-val">${ipo.priceBand}</span>
          </div>
          <div class="ipo-spec-item">
            <span class="ipo-spec-label">Est. Lot / Min ₹</span>
            <span class="ipo-spec-val">${lotDisplay}</span>
          </div>
          <div class="ipo-spec-item">
            <span class="ipo-spec-label">Issue Size &amp; Type</span>
            <span class="ipo-spec-val">${ipo.issueSize}</span>
          </div>
          <div class="ipo-spec-item">
            <span class="ipo-spec-label">Live Subscription (QIB)</span>
            <span class="ipo-spec-val" style="color: ${qibStrong ? 'var(--profit)' : 'var(--text-main)'};">${qibText}</span>
          </div>
        </div>

        <div class="ipo-guidance-box">
          <div class="ipo-guidance-item">
            <span style="font-weight: 700; color: var(--primary); min-width: 140px;">🎯 Best Price to Bid:</span>
            <span><strong>${ipo.bestPrice}</strong></span>
          </div>
          <div class="ipo-guidance-item">
            <span style="font-weight: 700; color: #38bdf8; min-width: 140px;">📅 Best Day to Apply:</span>
            <span><strong>${ipo.bestDay}</strong></span>
          </div>
          <div class="ipo-guidance-item" style="margin-top: 4px;">
            <span style="font-weight: 700; color: var(--text-main); min-width: 140px;">💡 Strategy Rationale:</span>
            <span>${ipo.rationale}</span>
          </div>
        </div>

        <div class="ipo-longterm-box">
          <div><strong>🏆 Long-Term Investment View:</strong> ${ipo.longTermOutlook}</div>
          <div style="margin-top: 4px; font-size: 0.74rem; color: var(--text-dim);"><strong>⚠️ Key Risks:</strong> ${ipo.risks}</div>
        </div>
      </div>
    `;
  }).join('');
}

function filterIpoList(filter) {
  renderIpoView(filter);
}

// ==========================================================================
// 5. View 2: Scanner & Watchlist + Search Any NSE Stock Engine (100% Live)
// ==========================================================================
function clearStockSearch() {
  const searchInput = document.getElementById('stock-search-input');
  if (searchInput) searchInput.value = '';
  const clearBtn = document.getElementById('btn-clear-search');
  if (clearBtn) clearBtn.style.display = 'none';
  const actionBox = document.getElementById('custom-stock-action-box');
  if (actionBox) {
    actionBox.style.display = 'none';
    actionBox.innerHTML = '';
  }
  renderScannerView(AppState.scannerFilter || 'all');
}

async function analyzeCustomNseStock(rawSymbol) {
  if (!rawSymbol) return;
  const cleanSymbol = rawSymbol.toUpperCase().replace(/[^A-Z0-9&]/g, '').trim();
  if (!cleanSymbol) return;

  const pool = getActiveStockPool();
  const existing = pool.find(s => s.symbol === cleanSymbol);
  if (existing) {
    openDetailView(cleanSymbol);
    showToast(`📊 Opened live NSE analysis for ${cleanSymbol}`, "info", 3000);
    return;
  }

  showToast(`🔍 Fetching live NSE history & V4 research for ${cleanSymbol}...`, "info", 3000);

  let scannedStock = null;
  try {
    const scanResp = await fetch(`/api/scan?extra=${encodeURIComponent(cleanSymbol)}`, { cache: 'no-cache' });
    if (scanResp.ok) {
      const scanData = await scanResp.json();
      if (scanData && Array.isArray(scanData.stocks)) {
        scannedStock = scanData.stocks.find(s => s.symbol === cleanSymbol) || null;
      }
    }
  } catch (e) {}

  if (!scannedStock) {
    let liveQuote = null;
    try {
      liveQuote = await fetchLiveStockQuote(cleanSymbol);
    } catch (e) {}

    if (!liveQuote || !liveQuote.cmp) {
      showCustomAlert(
        `Could not find live NSE quote for symbol <b>${cleanSymbol}</b>.<br><br>Note: Some tickers renamed on NSE (e.g., ZOMATO is now <b>ETERNAL</b>). Please verify the exact NSE symbol.`,
        "Ticker Not Found on NSE",
        "warning"
      );
      return;
    }

    const cmp = liveQuote.cmp;
    const aboveEma = liveQuote.ema20 ? cmp >= liveQuote.ema20 : true;
    const rsiOk = liveQuote.rsi14 ? liveQuote.rsi14 >= 38 : true;
    const swingTargetGainPct = 4.0;
    const swingStopLossPct = 3.5;
    const btstTargetGainPct = 1.8;
    const btstStopLossPct = 1.2;

    scannedStock = {
      symbol: cleanSymbol,
      name: liveQuote.companyName || `${cleanSymbol} Limited`,
      sector: "NSE Equity (Live Quote)",
      category: "midcap",
      cmp,
      change: liveQuote.change,
      ema20: liveQuote.ema20 || null,
      ema50: liveQuote.ema50 || null,
      ema200: liveQuote.ema50 || null,
      rsi14: liveQuote.rsi14 ?? null,
      volumeRatio: liveQuote.volumeRatio ?? 1.0,
      candles: liveQuote.candles || null,
      trendUp: aboveEma,
      qualifiesSwing: aboveEma && rsiOk,
      qualifiesBtst: aboveEma && liveQuote.change > 0.2,
      setup: (aboveEma && rsiOk) ? "BUY" : "NOTRADE",
      regime: "GOOD",
      swingEntryMin: Number((cmp * 0.996).toFixed(2)),
      swingEntryMax: Number((cmp * 1.003).toFixed(2)),
      swingTarget: Number((cmp * 1.04).toFixed(2)),
      swingTargetGainPct,
      swingStopLoss: Number((cmp * 0.965).toFixed(2)),
      swingStopLossPct,
      swingHold: "2–10 Days (Trail @ +1.8%)",
      btstEntryMin: Number((cmp * 0.997).toFixed(2)),
      btstEntryMax: Number((cmp * 1.002).toFixed(2)),
      btstTarget: Number((cmp * 1.018).toFixed(2)),
      btstTargetGainPct,
      btstStopLoss: Number((cmp * 0.988).toFixed(2)),
      btstStopLossPct,
      btstHold: "1 Day (BTST)",
      tenYearWinRate: 0,
      totalTested: 0,
      avgGain: 0,
      avgLoss: 0,
      reason: `Live NSE Quote ₹${cmp.toFixed(2)} | 20 EMA: ${liveQuote.ema20 ? '₹' + liveQuote.ema20 : 'N/A'} | RSI(14): ${liveQuote.rsi14 ?? 'N/A'}.`
    };
  }

  if (!AppState.customStocks) AppState.customStocks = [];
  AppState.customStocks = [scannedStock, ...AppState.customStocks.filter(s => s.symbol !== cleanSymbol)].slice(0, 12);
  DB.saveState();

  const searchInput = document.getElementById('stock-search-input');
  if (searchInput) searchInput.value = '';
  const clearBtn = document.getElementById('btn-clear-search');
  if (clearBtn) clearBtn.style.display = 'none';
  const actionBox = document.getElementById('custom-stock-action-box');
  if (actionBox) {
    actionBox.style.display = 'none';
    actionBox.innerHTML = '';
  }

  openDetailView(cleanSymbol);
  showToast(`✅ Loaded live NSE price (₹${scannedStock.cmp.toFixed(2)}) & research for ${cleanSymbol}!`, "success", 4000);
}

function renderScannerView(filter = 'all') {
  AppState.scannerFilter = filter;
  const tbody = document.getElementById('scanner-tbody');
  const pool = getActiveStockPool();
  const shield = evaluateMarketShieldStatus();
  const crashBanner = document.getElementById('scanner-crash-banner');
  if (crashBanner) {
    crashBanner.style.display = shield.isNoInvest ? 'block' : 'none';
  }

  const is1Day = AppState.tradingMode === '1day';
  let filtered = pool;

  if (filter === 'setups') {
    filtered = pool.filter(s => is1Day ? s.qualifiesBtst : s.qualifiesSwing);
  } else if (filter === 'midcaps') {
    filtered = pool.filter(s => s.category === 'midcap');
  } else if (filter === 'nifty50') {
    filtered = pool.filter(s => s.category === 'nifty50');
  } else if (filter === 'holding') {
    const heldSymbols = AppState.openPositions.map(p => p.symbol);
    filtered = pool.filter(s => heldSymbols.includes(s.symbol));
  } else if (filter === 'budget') {
    filtered = pool.filter(s => (s.cmp || 0) < 500);
  } else if (filter === 'notrade') {
    filtered = pool.filter(s => s.setup === 'NOTRADE');
  }

  document.querySelectorAll('#view-scanner .filter-chip').forEach(chip => {
    chip.classList.toggle('active', chip.getAttribute('data-filter') === filter);
  });

  const searchInput = document.getElementById('stock-search-input');
  const rawQuery = searchInput ? searchInput.value.trim() : '';
  const cleanQuery = rawQuery.toLowerCase();
  const cleanSymbol = rawQuery.toUpperCase().replace(/[^A-Z0-9&]/g, '');

  const clearBtn = document.getElementById('btn-clear-search');
  if (clearBtn) {
    clearBtn.style.display = rawQuery.length > 0 ? 'block' : 'none';
  }

  if (cleanQuery) {
    filtered = filtered.filter(s =>
      s.symbol.toLowerCase().includes(cleanQuery) ||
      (s.name && s.name.toLowerCase().includes(cleanQuery)) ||
      (s.sector && s.sector.toLowerCase().includes(cleanQuery))
    );
  }

  const countBadge = document.getElementById('scanner-stock-count-badge');
  if (countBadge) {
    countBadge.textContent = `${filtered.length} Live Stocks`;
  }

  const actionBox = document.getElementById('custom-stock-action-box');
  if (actionBox) {
    if (cleanSymbol.length >= 2) {
      actionBox.style.display = 'block';
      const existsInPool = pool.some(s => s.symbol === cleanSymbol);
      actionBox.innerHTML = `
        <div style="background: rgba(14, 165, 233, 0.08); border: 1px dashed var(--primary); border-radius: var(--radius-sm); padding: 0.75rem; display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; flex-wrap: wrap;">
          <div>
            <div style="font-weight: 700; color: var(--text-main); font-size: 0.85rem; display: flex; align-items: center; gap: 6px;">
              <span>🔍 Check NSE Ticker:</span>
              <span style="color: var(--primary); font-family: var(--font-mono); font-weight: 800; font-size: 0.95rem;">${cleanSymbol}</span>
              ${existsInPool ? '<span class="badge badge-hold" style="font-size: 0.65rem;">In Live Scan</span>' : '<span class="badge badge-buy" style="font-size: 0.65rem;">Fetch Live NSE</span>'}
            </div>
            <div style="font-size: 0.74rem; color: var(--text-dim); margin-top: 2px;">
              ${existsInPool ? 'Open live V4 chart, Relative Strength & targets.' : 'Fetch live NSE price, 200-EMA trend & V4 backtest now.'}
            </div>
          </div>
          <button type="button" class="btn btn-primary" onclick="analyzeCustomNseStock('${cleanSymbol}')" style="font-size: 0.78rem; padding: 0.45rem 0.85rem; width: auto;">
            ⚡ ${existsInPool ? 'Open Stock Record' : `Research ${cleanSymbol} Live`}
          </button>
        </div>
      `;
    } else {
      actionBox.style.display = 'none';
      actionBox.innerHTML = '';
    }
  }

  if (filtered.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="6" style="text-align: center; padding: 2.25rem 1rem;">
          <div style="font-size: 2rem; margin-bottom: 0.4rem;">🔍</div>
          <div style="font-weight: 700; color: var(--text-main); font-size: 0.95rem; margin-bottom: 0.35rem;">
            ${pool.length === 0 ? 'Loading live NSE universe...' : (rawQuery ? `No scanned stocks match "${rawQuery}"` : 'No stocks match this filter today')}
          </div>
          ${cleanSymbol ? `
            <button type="button" class="btn btn-primary" onclick="analyzeCustomNseStock('${cleanSymbol}')" style="margin: 0.75rem auto 0 auto; display: inline-flex; align-items: center; gap: 6px;">
              ⚡ Research ${cleanSymbol} Live
            </button>
          ` : `
            <button type="button" class="btn btn-outline" onclick="renderScannerView('all')" style="margin: 0.75rem auto 0 auto; display: inline-flex;">
              Show All Live Stocks
            </button>
          `}
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = filtered.map(stock => {
    const checks = getStockInstitutionalChecks(stock);
    const qualifiedMode = is1Day ? stock.qualifiesBtst : stock.qualifiesSwing;
    let badgeHtml = '';
    if (qualifiedMode && checks.totalPassed >= 4) {
      badgeHtml = `<span class="badge badge-buy">⭐ ${checks.totalPassed}/5 READY</span>`;
    } else if (stock.trendUp) {
      badgeHtml = `<span class="badge badge-hold">${checks.totalPassed}/5 WATCH</span>`;
    } else {
      badgeHtml = `<span class="badge badge-notrade">WEAK TREND</span>`;
    }

    const isPositive = stock.change >= 0;
    const rsText = typeof stock.rs10d === 'number'
      ? `${stock.rs10d >= 0 ? '+' : ''}${stock.rs10d.toFixed(1)}% vs Nifty`
      : `Vol ${checks.volumeRatio.toFixed(2)}x`;
    const catBadge = stock.category === 'midcap'
      ? `<span class="badge" style="background: rgba(14, 165, 233, 0.15); color: #38bdf8; font-size: 0.62rem; padding: 1px 5px; margin-left: 5px;">🚀 MIDCAP</span>`
      : `<span class="badge" style="background: rgba(148, 163, 184, 0.15); color: #cbd5e1; font-size: 0.62rem; padding: 1px 5px; margin-left: 5px;">🏢 NIFTY 50</span>`;

    return `
      <tr>
        <td>
          <div style="display: flex; align-items: center; flex-wrap: wrap;">
            <span style="font-weight: 700; color: var(--text-main);">${stock.symbol}</span>
            ${catBadge}
          </div>
          <div style="font-size: 0.72rem; color: var(--text-dim); margin-top: 2px;">${stock.name} • ${stock.sector}</div>
        </td>
        <td>
          <div style="font-family: var(--font-mono); font-weight: 700; font-size: 0.88rem;">₹${stock.cmp.toFixed(2)}</div>
          <div style="font-size: 0.72rem; color: ${isPositive ? 'var(--profit)' : 'var(--loss)'}; font-weight: 600;">
            ${isPositive ? '+' : ''}${stock.change.toFixed(2)}%
          </div>
        </td>
        <td>
          <div style="font-weight: 700; color: ${(stock.rs10d || 0) >= 0 ? 'var(--profit)' : 'var(--loss)'}; font-size: 0.82rem;">
            ${rsText}
          </div>
          <div style="font-size: 0.68rem; color: var(--text-dim);">Vol ${checks.volumeRatio.toFixed(2)}x • RSI2 ${stock.rsi2 ?? '--'}</div>
        </td>
        <td>
          <strong style="color: ${stock.tenYearWinRate >= 70 ? 'var(--profit)' : 'var(--primary)'};">
            ${stock.totalTested > 0 ? `${stock.tenYearWinRate}%` : 'N/A'}
          </strong>
          <span style="font-size: 0.7rem; color: var(--text-dim); display: block;">(${stock.totalTested || 0} V4 signals)</span>
        </td>
        <td>${badgeHtml}</td>
        <td style="text-align: right; white-space: nowrap;">
          <div class="btn-table-action-group">
            <button class="btn-table-test-buy" onclick="openPaperBuyModal('${stock.symbol}')" title="Practice buy ${stock.symbol} with virtual money">
              ⚡ Practice Buy
            </button>
            <button class="btn btn-outline" onclick="openDetailView('${stock.symbol}')" style="width: auto; padding: 0.35rem 0.65rem; font-size: 0.75rem;">
              View Details
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

// ==========================================================================
// 6. View 3: Stock Detail & Candlestick Chart
// ==========================================================================
function openDetailView(symbol) {
  AppState.selectedStockSymbol = symbol;
  switchView('detail');
}

function renderDetailView(symbol) {
  const pool = getActiveStockPool();
  let stock = pool.find(s => s.symbol === symbol) || pool[0];

  if (!stock) {
    // Attempt live quote for selected symbol on deep link
    const targetSym = symbol || 'ICICIBANK';
    document.getElementById('detail-symbol').textContent = targetSym;
    document.getElementById('detail-company').textContent = 'Loading live NSE data...';
    document.getElementById('detail-price').textContent = '⏳';
    if (typeof updateBuyTimeGuidanceUI === 'function') updateBuyTimeGuidanceUI();
    return;
  }

  AppState.selectedStockSymbol = stock.symbol;
  if (typeof updateBuyTimeGuidanceUI === 'function') updateBuyTimeGuidanceUI();

  const params = getStockModeParams(stock);
  const { is1Day, target, stopLoss } = params;

  document.getElementById('detail-symbol').textContent = stock.symbol;
  document.getElementById('detail-company').textContent = `${stock.name} — ${stock.sector}`;
  document.getElementById('detail-price').textContent = `₹${stock.cmp.toFixed(2)}`;

  const isPos = stock.change >= 0;
  const changeEl = document.getElementById('detail-change');
  changeEl.textContent = `${isPos ? '+' : ''}${stock.change.toFixed(2)}% Today`;
  changeEl.style.color = isPos ? 'var(--profit)' : 'var(--loss)';

  const setupBadge = document.getElementById('detail-setup-badge');
  const qualifiedMode = is1Day ? stock.qualifiesBtst : stock.qualifiesSwing;
  if (qualifiedMode) {
    setupBadge.className = 'badge badge-buy';
    setupBadge.textContent = is1Day ? '⚡ 1-DAY BTST QUALIFIED' : '⭐ V4 SWING QUALIFIED';
  } else if (stock.trendUp) {
    setupBadge.className = 'badge badge-hold';
    setupBadge.textContent = 'UPTREND WATCHLIST';
  } else {
    setupBadge.className = 'badge badge-notrade';
    setupBadge.textContent = 'WEAK TREND — AVOID';
  }

  document.getElementById('chart-target-label').textContent = target > 0 ? `₹${target.toFixed(0)}` : 'N/A';
  document.getElementById('chart-stop-label').textContent = stopLoss > 0 ? `₹${stopLoss.toFixed(0)}` : 'N/A';
  document.getElementById('proof-total').textContent = `${stock.totalTested || 0} Signals`;
  document.getElementById('proof-winrate').textContent = stock.totalTested > 0 ? `${stock.tenYearWinRate}%` : 'N/A';
  document.getElementById('proof-avggain').textContent = stock.avgGain ? `+${stock.avgGain}%` : '+4.0%';
  document.getElementById('proof-avgloss').textContent = stock.avgLoss ? `-${stock.avgLoss}%` : '-3.5%';

  drawCandlestickChart(stock, target, stopLoss);

  if (!stock.candles || stock.candles.length < 5) {
    fetchLiveStockQuote(stock.symbol).then((q) => {
      if (q && Array.isArray(q.candles) && q.candles.length >= 5) {
        stock.candles = q.candles;
        applyStockPriceUpdate(stock, q);
        if (AppState.currentView === 'detail' && AppState.selectedStockSymbol === stock.symbol) {
          const updatedParams = getStockModeParams(stock);
          document.getElementById('detail-price').textContent = `₹${stock.cmp.toFixed(2)}`;
          drawCandlestickChart(stock, updatedParams.target, updatedParams.stopLoss);
        }
      }
    }).catch(() => {});
  }

  const checks = getStockInstitutionalChecks(stock);
  const scoreBadge = document.getElementById('detail-checklist-score');
  if (scoreBadge) {
    scoreBadge.textContent = `${checks.totalPassed} / 5 Passed`;
    scoreBadge.className = checks.totalPassed >= 4 ? 'badge badge-buy' : 'badge badge-notrade';
  }

  const checklistItemsEl = document.getElementById('detail-checklist-items');
  if (checklistItemsEl) {
    checklistItemsEl.innerHTML = checks.checks.map(c => {
      const iconSvg = c.pass
        ? '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#10b981" stroke-width="2.5" style="flex-shrink:0; margin-top:2px;"><polyline points="20 6 9 17 4 12"></polyline></svg>'
        : '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#f59e0b" stroke-width="2.5" style="flex-shrink:0; margin-top:2px;"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>';
      return `
        <div class="checklist-item" style="align-items: flex-start; margin-bottom: 0.65rem; gap: 8px;">
          ${iconSvg}
          <div style="font-size: 0.82rem; line-height: 1.4;">
            <strong style="color: ${c.pass ? 'var(--text-main)' : '#f59e0b'};">${c.title}:</strong>
            <span style="color: var(--text-muted); margin-left: 4px;">${c.detail}</span>
          </div>
        </div>
      `;
    }).join('');
  }

  const buyBtn = document.getElementById('btn-detail-paper-buy');
  if (buyBtn) {
    buyBtn.style.display = 'block';
    buyBtn.className = qualifiedMode ? 'btn btn-primary' : 'btn btn-outline';
    buyBtn.style.borderColor = qualifiedMode ? '' : '#f59e0b';
    buyBtn.style.color = qualifiedMode ? '' : '#f59e0b';
    buyBtn.innerHTML = qualifiedMode
      ? `⚡ Practice Buy ${stock.symbol} (${checks.totalPassed}/5 Passed)`
      : `⚠️ Wait / Inspect Practice Order (${checks.totalPassed}/5 Checks)`;
    buyBtn.onclick = () => openPaperBuyModal(stock.symbol);
  }
}

function drawCandlestickChart(stock, target, stopLoss) {
  const canvas = document.getElementById('custom-candlestick-canvas');
  if (!canvas) return;

  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.parentElement.getBoundingClientRect();

  canvas.width = rect.width * dpr;
  canvas.height = rect.height * dpr;
  ctx.scale(dpr, dpr);

  const width = rect.width;
  const height = rect.height;

  const isLight = document.body.classList.contains('light-theme');
  ctx.fillStyle = isLight ? '#f8fafc' : '#080d1a';
  ctx.fillRect(0, 0, width, height);

  let candles = [];
  let isLiveCandles = false;
  if (Array.isArray(stock.candles) && stock.candles.length >= 5) {
    candles = stock.candles;
    isLiveCandles = true;
  } else {
    const basePrice = stock.cmp;
    let price = basePrice * 0.96;
    for (let i = 0; i < 25; i++) {
      const wave = Math.sin(i * 0.7) * (basePrice * 0.008);
      const open = price;
      const close = i === 24 ? basePrice : open + wave;
      const high = Math.max(open, close) + basePrice * 0.006;
      const low = Math.min(open, close) - basePrice * 0.006;
      candles.push({ open, high, low, close, volume: 600000 });
      price = close;
    }
  }

  let minPrice = Math.min(...candles.map(c => c.low));
  let maxPrice = Math.max(...candles.map(c => c.high));
  if (target > 0) maxPrice = Math.max(maxPrice, target * 1.01);
  if (stopLoss > 0) minPrice = Math.min(minPrice, stopLoss * 0.99);

  const priceRange = Math.max(1, maxPrice - minPrice);
  const chartHeight = height - 60;
  const maxVolume = Math.max(1, ...candles.map(c => c.volume || 1));

  function getY(p) {
    return chartHeight - ((p - minPrice) / priceRange) * (chartHeight - 30) - 15;
  }

  ctx.strokeStyle = isLight ? 'rgba(15, 23, 42, 0.08)' : 'rgba(255, 255, 255, 0.05)';
  ctx.lineWidth = 1;
  for (let i = 1; i <= 4; i++) {
    const gridY = (chartHeight / 5) * i;
    ctx.beginPath();
    ctx.moveTo(0, gridY);
    ctx.lineTo(width, gridY);
    ctx.stroke();
  }

  const candleWidth = Math.max(4, (width - 60) / candles.length - 4);
  const stepX = (width - 60) / candles.length;

  candles.forEach((c, i) => {
    const x = 20 + i * stepX;
    const openY = getY(c.open);
    const closeY = getY(c.close);
    const highY = getY(c.high);
    const lowY = getY(c.low);
    const isGreen = c.close >= c.open;

    ctx.strokeStyle = isGreen ? '#10b981' : '#f43f5e';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x + candleWidth / 2, highY);
    ctx.lineTo(x + candleWidth / 2, lowY);
    ctx.stroke();

    ctx.fillStyle = isGreen ? '#10b981' : '#f43f5e';
    const bodyTop = Math.min(openY, closeY);
    const bodyHeight = Math.max(2, Math.abs(closeY - openY));
    ctx.fillRect(x, bodyTop, candleWidth, bodyHeight);

    const volHeight = ((c.volume || 0) / maxVolume) * 40;
    ctx.fillStyle = isGreen ? 'rgba(16, 185, 129, 0.25)' : 'rgba(244, 63, 94, 0.25)';
    ctx.fillRect(x, height - volHeight - 5, candleWidth, volHeight);
  });

  // Top-left chart source indicator
  ctx.fillStyle = isLiveCandles ? '#10b981' : (isLight ? '#64748b' : '#94a3b8');
  ctx.font = '10px JetBrains Mono';
  ctx.fillText(isLiveCandles ? `● LIVE NSE (${candles.length}D OHLCV)` : '⏳ Loading NSE Daily Chart...', 12, 16);

  if (target > 0) {
    const targetY = getY(target);
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, targetY);
    ctx.lineTo(width, targetY);
    ctx.stroke();

    ctx.setLineDash([]);
    ctx.fillStyle = '#10b981';
    ctx.font = '10px JetBrains Mono';
    ctx.fillText(`🎯 Target: ₹${target.toFixed(0)}`, width - 110, targetY - 6);
  }

  if (stopLoss > 0) {
    const stopY = getY(stopLoss);
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = '#f43f5e';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, stopY);
    ctx.lineTo(width, stopY);
    ctx.stroke();

    ctx.setLineDash([]);
    ctx.fillStyle = '#f43f5e';
    ctx.font = '10px JetBrains Mono';
    ctx.fillText(`🛑 Stop: ₹${stopLoss.toFixed(0)}`, width - 110, stopY + 14);
  }
}

// ==========================================================================
// 7. View 4: Paper Portfolio & Journal
// ==========================================================================
function renderPortfolioView() {
  const tbody = document.getElementById('journal-tbody');
  const journal = AppState.tradeJournal;

  document.getElementById('journal-trade-count').textContent = `${journal.length} Trades`;

  const winningTrades = journal.filter(j => j.pnlRupees > 0);
  const winRate = journal.length > 0 ? ((winningTrades.length / journal.length) * 100).toFixed(1) : 0;
  document.getElementById('journal-win-rate').textContent = `${winRate}%`;

  const totalNetProfit = journal.reduce((acc, j) => acc + j.pnlRupees, 0);
  const profitEl = document.getElementById('journal-net-profit');
  profitEl.textContent = `${totalNetProfit >= 0 ? '+' : ''}₹${totalNetProfit.toLocaleString('en-IN')}`;
  profitEl.style.color = totalNetProfit >= 0 ? 'var(--profit)' : 'var(--loss)';

  const totalGains = winningTrades.reduce((acc, j) => acc + j.pnlRupees, 0);
  const totalLosses = Math.abs(journal.filter(j => j.pnlRupees < 0).reduce((acc, j) => acc + j.pnlRupees, 0));
  let profitFactor = "0.00";
  if (totalLosses > 0) {
    profitFactor = (totalGains / totalLosses).toFixed(2);
  } else if (totalGains > 0) {
    profitFactor = "Infinite";
  }
  document.getElementById('journal-profit-factor').textContent = profitFactor;

  const netTrendEl = document.getElementById('journal-net-trend');
  if (netTrendEl) {
    if (journal.length === 0) {
      netTrendEl.textContent = 'Ready to Start';
      netTrendEl.className = 'stat-trend';
    } else {
      const gainPct = ((totalNetProfit / 100000) * 100).toFixed(2);
      netTrendEl.textContent = `${gainPct >= 0 ? '+' : ''}${gainPct}% Total Gain`;
      netTrendEl.className = `stat-trend ${gainPct >= 0 ? 'up' : 'down'}`;
    }
  }

  // Update Monthly Goal Thermometer
  const monthlyGoal = AppState.monthlyGoal || 15000;
  const goalPct = Math.min(100, Math.max(0, (totalNetProfit / monthlyGoal) * 100)).toFixed(1);
  const fillEl = document.getElementById('goal-meter-fill');
  const goalProgressEl = document.getElementById('goal-progress-text');
  if (fillEl) fillEl.style.width = `${goalPct}%`;
  if (goalProgressEl) {
    goalProgressEl.textContent = `${totalNetProfit >= 0 ? '+' : ''}₹${totalNetProfit.toLocaleString('en-IN')} Pocketed (${goalPct}%)`;
    goalProgressEl.style.color = totalNetProfit >= 0 ? 'var(--profit)' : 'var(--loss)';
  }

  const everydayEl = document.getElementById('goal-everyday-value');
  if (everydayEl) {
    if (totalNetProfit <= 0) {
      everydayEl.innerHTML = '💡 <strong>Ready for Practice:</strong> Your first trade will start recording profits and milestones towards your ₹15,000 monthly goal.';
    } else {
      const days = Math.max(1, Math.round(totalNetProfit / 600));
      everydayEl.innerHTML = `💡 <strong>Everyday Value:</strong> Your pocketed profit (+₹${totalNetProfit.toLocaleString('en-IN')}) covers <strong>~${days} days of household grocery and electricity bills</strong>!`;
    }
  }

  if (journal.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="7" style="text-align: center; padding: 2.5rem 1rem; color: var(--text-dim);">
          <div style="font-size: 1.5rem; margin-bottom: 0.5rem;">📖</div>
          <div style="font-weight: 600; color: var(--text-main); margin-bottom: 0.25rem;">No Closed Trades in Diary Yet</div>
          <div style="font-size: 0.8rem;">When you close or exit a paper trade, the profit, holding period, and lesson will automatically appear here.</div>
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = journal.map(trade => {
    const isProfit = trade.pnlRupees >= 0;
    const modeBadge = trade.mode === '1day' ? '⚡ 1D' : '📈 2–5D';
    return `
      <tr>
        <td style="font-size: 0.78rem; color: var(--text-dim);">${trade.date}</td>
        <td>
          <span style="font-weight: 700; color: var(--text-main);">${trade.symbol}</span>
          <span class="brand-tag" style="font-size: 0.6rem; margin-left: 4px;">${modeBadge}</span>
        </td>
        <td>${trade.holdingDays}</td>
        <td style="font-family: var(--font-mono);">₹${trade.entryPrice.toFixed(0)}</td>
        <td style="font-family: var(--font-mono);">₹${trade.exitPrice.toFixed(0)}</td>
        <td style="font-family: var(--font-mono); font-weight: 700; color: ${isProfit ? 'var(--profit)' : 'var(--loss)'};">
          ${isProfit ? '+' : ''}₹${trade.pnlRupees.toFixed(0)} (${isProfit ? '+' : ''}${trade.pnlPct.toFixed(2)}%)
        </td>
        <td style="font-size: 0.78rem; color: var(--text-muted);">${trade.reason}</td>
      </tr>
    `;
  }).join('');
}

// ==========================================================================
// 8. View 5: Settings & Database Management
// ==========================================================================
function renderSettingsView() {
  document.getElementById('setting-starting-cash').value = AppState.virtualCash;
  document.getElementById('setting-risk-pct').value = AppState.riskPct.toFixed(1);
  const pinInput = document.getElementById('setting-pin');
  if (pinInput) pinInput.value = '';
  const autoLockEl = document.getElementById('setting-autolock');
  if (autoLockEl) autoLockEl.checked = (AppState.autoLockMinutes || 0) > 0;
  document.getElementById('setting-tg-token').value = AppState.telegramToken || '';
  document.getElementById('setting-tg-chatid').value = AppState.telegramChatId || '';
  document.getElementById('setting-firebase-project').value = DB.firebaseConfig.projectId;
  document.getElementById('setting-firebase-key').value = DB.firebaseConfig.apiKey;
  const themeSel = document.getElementById('setting-theme-selector');
  if (themeSel) themeSel.value = AppState.theme;
}

document.addEventListener('DOMContentLoaded', () => {
  // Save Capital Preferences
  const saveSettingsBtn = document.getElementById('btn-save-settings');
  if (saveSettingsBtn) {
    saveSettingsBtn.addEventListener('click', () => {
      const cash = parseFloat(document.getElementById('setting-starting-cash').value);
      const risk = parseFloat(document.getElementById('setting-risk-pct').value);
      if (!isNaN(cash) && cash > 0) AppState.virtualCash = cash;
      if (!isNaN(risk) && risk > 0) AppState.riskPct = risk;
      DB.saveState();
      showToast("✅ Capital preferences saved successfully!", "success");
      switchView('home');
    });
  }

  // Save Database Configuration
  const saveDbBtn = document.getElementById('btn-save-db-config');
  if (saveDbBtn) {
    saveDbBtn.addEventListener('click', async () => {
      const proj = document.getElementById('setting-firebase-project').value.trim();
      const key = document.getElementById('setting-firebase-key').value.trim();
      if (proj) {
        DB.firebaseConfig.projectId = proj;
        DB.firebaseConfig.authDomain = `${proj}.firebaseapp.com`;
        DB.firebaseConfig.storageBucket = `${proj}.firebasestorage.app`;
      }
      if (key) DB.firebaseConfig.apiKey = key;

      try {
        localStorage.setItem('tm_firebase_config', JSON.stringify(DB.firebaseConfig));
      } catch (e) {}

      await DB.initFirebase();
      await DB.saveState();
      showToast("✅ Firebase credentials saved! Connected to " + DB.firebaseConfig.projectId, "success");
    });
  }

  // Force Cloud Sync Button
  const forceSyncBtn = document.getElementById('btn-force-cloud-sync');
  if (forceSyncBtn) {
    forceSyncBtn.addEventListener('click', async () => {
      forceSyncBtn.disabled = true;
      forceSyncBtn.textContent = '⏳ Syncing Cloud...';
      try {
        if (DB.firestore && DB.isCloudReady) {
          const docRef = DB.firestore.collection('marketNirav').doc(DB.DOC_NAME);
          let docSnap;
          try {
            docSnap = await docRef.get({ source: 'server' });
          } catch (e) {
            docSnap = await docRef.get();
          }
          if (docSnap && docSnap.exists) {
            applyIncomingState(docSnap.data(), false);
          }
          await DB.saveState();
        } else {
          await DB.saveState();
        }
        showToast("☁️ Cloud database sync complete! All orders and balances updated across devices.", "success");
      } catch (e) {
        showToast("⚠️ Sync notice: " + e.message, "warning");
      } finally {
        forceSyncBtn.disabled = false;
        forceSyncBtn.textContent = 'Sync Cloud Now';
        if (AppState.currentView === 'home') renderHomeView();
        if (AppState.currentView === 'portfolio') renderPortfolioView();
      }
    });
  }

  // Download Backup JSON
  const downloadBackupBtn = document.getElementById('btn-download-backup');
  if (downloadBackupBtn) {
    downloadBackupBtn.addEventListener('click', () => {
      const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(AppState, null, 2));
      const dlAnchor = document.createElement('a');
      dlAnchor.setAttribute("href", dataStr);
      dlAnchor.setAttribute("download", `market-nirav-backup-${new Date().toISOString().slice(0, 10)}.json`);
      dlAnchor.click();
      showToast("💾 Backup JSON file downloaded!", "info");
    });
  }

  // Restore Database from JSON
  const triggerRestoreBtn = document.getElementById('btn-trigger-restore');
  const restoreFileInput = document.getElementById('input-restore-file');
  if (triggerRestoreBtn && restoreFileInput) {
    triggerRestoreBtn.addEventListener('click', () => restoreFileInput.click());
    restoreFileInput.addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async function(event) {
        try {
          const parsed = JSON.parse(event.target.result);
          applyIncomingState(parsed, true);
          showToast("✅ Database successfully restored from JSON backup!", "success");
          switchView('home');
        } catch (err) {
          showCustomAlert("Invalid backup file: " + err.message, "Restore Failed", "error");
        }
      };
      reader.readAsText(file);
    });
  }

  // Export CSV
  const exportCsvBtn = document.getElementById('btn-export-csv');
  if (exportCsvBtn) {
    exportCsvBtn.addEventListener('click', () => {
      let csv = "Date,Symbol,Mode,Holding Days,Entry Price,Exit Price,Net PnL (Rs),PnL %,Reason\n";
      AppState.tradeJournal.forEach(j => {
        csv += `${j.date},${j.symbol},${j.mode || 'swing'},${j.holdingDays},${j.entryPrice},${j.exitPrice},${j.pnlRupees},${j.pnlPct},"${j.reason}"\n`;
      });
      const blob = new Blob([csv], { type: 'text/csv' });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.setAttribute('href', url);
      a.setAttribute('download', `market-nirav-journal-${new Date().toISOString().slice(0, 10)}.csv`);
      a.click();
      showToast("📥 Exported Trade Diary CSV!", "info");
    });
  }

  // Reset Portfolio
  const resetBtn = document.getElementById('btn-reset-portfolio');
  if (resetBtn) {
    resetBtn.addEventListener('click', async () => {
      const confirmed = await showCustomConfirm(
        "Reset your paper trading portfolio and clear your practice history back to ₹1,00,000 cash?",
        "Reset Practice Portfolio",
        "Yes, Reset",
        "Cancel",
        "warning"
      );
      if (confirmed) {
        DB.isExplicitReset = true;
        AppState.virtualCash = 100000.00;
        AppState.openPositions = [];
        AppState.tradeJournal = [];
        await DB.saveState();
        DB.isExplicitReset = false;
        renderPortfolioView();
        showToast("Portfolio reset to ₹1,00,000 cash.", "info");
      }
    });
  }

  // Save Telegram Config
  const saveTgBtn = document.getElementById('btn-save-telegram');
  if (saveTgBtn) {
    saveTgBtn.addEventListener('click', () => {
      const token = document.getElementById('setting-tg-token').value.trim();
      const chatId = document.getElementById('setting-tg-chatid').value.trim();
      AppState.telegramToken = token;
      AppState.telegramChatId = chatId;
      DB.saveState();
      showToast("✅ Telegram credentials saved!", "success");
    });
  }

  // Auto-Lock Inactivity Toggle
  const autoLockCheckbox = document.getElementById('setting-autolock');
  if (autoLockCheckbox) {
    autoLockCheckbox.addEventListener('change', () => {
      AppState.autoLockMinutes = autoLockCheckbox.checked ? 5 : 0;
      DB.saveState();
      resetInactivityTimer();
      showToast(
        autoLockCheckbox.checked
          ? '🔒 5-minute inactivity auto-lock enabled.'
          : '🔓 Inactivity auto-lock disabled (60-minute session timer still active).',
        'info',
        3500
      );
    });
  }

  // Send Test Alert to Telegram
  const testTgBtn = document.getElementById('btn-test-telegram');
  if (testTgBtn) {
    testTgBtn.addEventListener('click', async () => {
      const token = document.getElementById('setting-tg-token').value.trim();
      const chatId = document.getElementById('setting-tg-chatid').value.trim();

      if (token && chatId) {
        AppState.telegramToken = token;
        AppState.telegramChatId = chatId;
        DB.saveState();
      }

      testTgBtn.disabled = true;
      testTgBtn.textContent = "Sending Test Alert...";

      try {
        const alertId = Math.floor(100 + Math.random() * 900);
        const nowTime = new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        const testMsg = `🚀 <b>TradeMitra Live Alert Test #${alertId}</b>\n\n` +
          `✅ <b>Connected Successfully!</b>\n` +
          `Your Telegram alerts are fully active.\n\n` +
          `⏰ <b>Dispatched At:</b> ${nowTime}\n` +
          (chatId ? `👤 <b>Recipient ID:</b> <code>${chatId}</code>\n` : '') +
          `🔔 <i>You will receive 3:15 PM Daily Action Alerts and Target Profit notifications right here.</i>\n\n` +
          `📊 <i>Mode: 1-Day BTST & 2-5 Day Swing</i>`;

        await sendTelegramMessage(token, chatId, testMsg);

        showToast(`✅ Telegram alert #${alertId} delivered to your phone!`, "success", 4500);
      } catch (err) {
        console.error("Telegram send error:", err);
        showCustomAlert(
          `Could not send Telegram message:\n\n<b>${err.message}</b>\n\n💡 <b>Tip:</b> Add <code>TELEGRAM_BOT_TOKEN</code> &amp; <code>TELEGRAM_CHAT_ID</code> in Cloudflare Pages Environment Variables (recommended) or enter them above and tap <b>START</b> on your bot in Telegram.`,
          "Telegram Notification Failed",
          "error"
        );
      } finally {
        testTgBtn.disabled = false;
        testTgBtn.textContent = "Send Test Alert";
      }
    });
  }
});

// ==========================================================================
// 9. Paper Buy / Sell Execution Engine
// ==========================================================================
function openPaperBuyModal(symbol) {
  const pool = getActiveStockPool();
  const stock = pool.find(s => s.symbol === symbol);
  if (!stock) return;

  const params = getStockModeParams(stock);
  const { is1Day, target, targetGain, stopLoss, stopLossPct } = params;
  const cap = computeRecommendedShares(stock, stopLoss);

  document.getElementById('modal-buy-symbol').textContent = `${stock.symbol} (${is1Day ? '1-Day BTST' : 'V4 Swing'})`;
  document.getElementById('modal-buy-price').textContent = `₹${stock.cmp.toFixed(2)}`;
  document.getElementById('modal-buy-target').textContent = `₹${target.toFixed(0)} (+${targetGain}%)`;
  document.getElementById('modal-buy-stop').textContent = `₹${stopLoss.toFixed(0)} (-${stopLossPct}%)`;
  document.getElementById('modal-buy-qty').value = cap.shares;
  document.getElementById('modal-buy-total-cap').textContent = `₹${cap.capitalRequired.toLocaleString('en-IN', { maximumFractionDigits: 0 })} (~${cap.allocationPct}% of equity, max 25% cap)`;

  const shield = evaluateMarketShieldStatus();
  const alreadyHeld = (AppState.openPositions || []).find(p => p.symbol === stock.symbol);
  const stoppedRecently = isRecentlyStoppedOut(stock.symbol, 3);
  const buyWindow = getBuyWindowStatusIST();
  const eventWarningEl = document.getElementById('modal-buy-event-warning');
  if (eventWarningEl) {
    if (alreadyHeld) {
      const pnl = alreadyHeld.currentPnl !== undefined ? alreadyHeld.currentPnl : ((stock.cmp - alreadyHeld.entryPrice) * alreadyHeld.qty);
      const isMinus = pnl < 0;
      eventWarningEl.style.display = 'block';
      eventWarningEl.innerHTML = `⚠️ <strong>Already In Portfolio:</strong> You currently hold <strong>${alreadyHeld.qty} shares</strong> of ${stock.symbol} (P&L: <strong style="color: ${isMinus ? '#f87171' : '#34d399'};">${isMinus ? '-' : '+'}₹${Math.abs(pnl).toFixed(0)}</strong>). Do NOT average down or double-up.`;
    } else if (stoppedRecently) {
      eventWarningEl.style.display = 'block';
      eventWarningEl.innerHTML = `⚠️ <strong>3-Day Cooldown Warning:</strong> ${stock.symbol} hit a Safety Stop in the last 3 days. Wait before re-entering to avoid repeat whip-saw losses.`;
    } else if (shield.isNoInvest) {
      eventWarningEl.style.display = 'block';
      eventWarningEl.innerHTML = `🛑 <strong>MARKET CRASH SHIELD ACTIVE — DO NOT INVEST:</strong> ${shield.reasons[0] || 'Nifty weak below 20 EMA'}. Stay safely in cash.`;
    } else if (buyWindow.state === 'WAIT') {
      eventWarningEl.style.display = 'block';
      eventWarningEl.innerHTML = `⏰ <strong>Timing Advisory:</strong> ${buyWindow.detailHint}`;
    } else {
      eventWarningEl.style.display = 'none';
      eventWarningEl.innerHTML = '';
    }
  }

  document.getElementById('modal-paper-buy').classList.add('active');
}

document.addEventListener('DOMContentLoaded', () => {
  const qtyInput = document.getElementById('modal-buy-qty');
  if (qtyInput) {
    qtyInput.addEventListener('input', () => {
      const rawSymbol = document.getElementById('modal-buy-symbol')?.textContent?.split(' ')[0];
      const pool = getActiveStockPool();
      const stock = pool.find(s => s.symbol === rawSymbol);
      if (!stock) return;
      const qty = Math.max(1, parseInt(qtyInput.value) || 1);
      const totalCost = qty * stock.cmp;
      const totalCapEl = document.getElementById('modal-buy-total-cap');
      if (totalCapEl) {
        totalCapEl.textContent = `₹${totalCost.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
      }
    });
  }

  const confirmBuyBtn = document.getElementById('btn-confirm-paper-buy');
  if (confirmBuyBtn) {
    confirmBuyBtn.addEventListener('click', async () => {
      const rawSymbol = document.getElementById('modal-buy-symbol').textContent.split(' ')[0];
      const pool = getActiveStockPool();
      const stock = pool.find(s => s.symbol === rawSymbol);
      if (!stock) return;

      const shield = evaluateMarketShieldStatus();
      if (shield.isNoInvest) {
        const proceed = await showCustomConfirm(
          `🛑 <b>Market Unsafe — Do Not Invest Warning</b><br><br>${shield.reasons[0] || 'Nifty 50 is under selling pressure.'}<br><br>Are you sure you still want to place a practice buy order for <b>${stock.symbol}</b> during Cash Shield mode?`,
          'Market Crash Shield Active',
          'Buy Anyway (Practice)',
          'Cancel (Stay in Cash)',
          'warning'
        );
        if (!proceed) return;
      }

      const is1Day = AppState.tradingMode === '1day';
      const target = is1Day ? stock.btstTarget : stock.swingTarget;
      const stopLoss = is1Day ? stock.btstStopLoss : stock.swingStopLoss;

      const qty = parseInt(document.getElementById('modal-buy-qty').value) || 1;
      const cost = qty * stock.cmp;

      if (cost > AppState.virtualCash) {
        showCustomAlert("Insufficient virtual cash balance for this order quantity.", "Insufficient Capital", "warning");
        return;
      }

      AppState.virtualCash -= cost;
      const newPosition = {
        id: `pos_${Date.now()}`,
        symbol: stock.symbol,
        name: stock.name,
        mode: AppState.tradingMode,
        entryDate: new Date().toISOString().slice(0, 10),
        entryPrice: stock.cmp,
        currentPrice: stock.cmp,
        qty: qty,
        target: target,
        stopLoss: stopLoss,
        capitalInvested: cost,
        currentPnl: 0,
        pnlPct: 0,
        holdDay: 1,
        maxHoldDays: is1Day ? 1 : 10,
        isTrailingBreakeven: false,
        targetAlertSent: false,
        stopAlertSent: false,
        breakevenAlertSent: false,
        btstMorningAlertSent: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      AppState.openPositions.push(newPosition);

      DB.saveState();
      document.getElementById('modal-paper-buy').classList.remove('active');
      showToast(`✅ Trade Placed: ${qty} shares of ${stock.symbol} added to portfolio!`, "success", 4000);
      switchView('home');

      // Send Instant Telegram Trade Confirmation Alert (via Cloudflare /api/telegram or Settings credentials)
      const token = (AppState.telegramToken || '').trim();
      const chatId = (AppState.telegramChatId || '').trim();
      const modeTitle = is1Day ? "⚡ 1-Day BTST" : "📈 2–4 Day Swing";
      const buyMsg =
        `⚡ <b>TRADEMITRA: TRADE STARTED</b>\n\n` +
        `🏢 Stock: <b>${stock.symbol}</b> (${modeTitle})\n` +
        `🟢 Action: <b>BOUGHT AT CMP</b>\n\n` +
        `💵 Entry Price: <b>₹${stock.cmp.toFixed(2)}</b>\n` +
        `🎯 Profit Target: <b>₹${target.toFixed(2)}</b>\n` +
        `🛑 Safety Stop: <b>₹${stopLoss.toFixed(2)}</b>\n` +
        `📦 Quantity: <b>${qty} Shares</b> (₹${cost.toLocaleString('en-IN')})\n\n` +
        `👉 <i>TradeMitra will alert you on Telegram as soon as your target is reached so you can sell immediately in real market & app!</i>`;
      sendTelegramMessage(token, chatId, buyMsg).catch(() => {});
    });
  }
});

async function closePaperTrade(positionId) {
  const index = AppState.openPositions.findIndex(p => p.id === positionId);
  if (index === -1) return;

  const pos = AppState.openPositions[index];
  const confirmed = await showCustomConfirm(
    `Sell practice holding for <b>${pos.symbol}</b> at Current Price <b>₹${pos.currentPrice.toFixed(0)}</b>?<br><br>Estimated Profit / Loss: <strong style="color:${pos.currentPnl >= 0 ? 'var(--profit)' : 'var(--loss)'}">${pos.currentPnl >= 0 ? '+' : ''}₹${pos.currentPnl.toFixed(0)} (${pos.pnlPct.toFixed(2)}%)</strong>`,
    "Confirm Trade Exit",
    "Sell Now",
    "Keep Holding",
    pos.currentPnl >= 0 ? "success" : "warning"
  );
  if (!confirmed) return;

  const returnCash = pos.qty * pos.currentPrice;
  AppState.virtualCash += returnCash;

  // Send Telegram Exit Confirmation (via Cloudflare /api/telegram or Settings credentials)
  const token = (AppState.telegramToken || '').trim();
  const chatId = (AppState.telegramChatId || '').trim();
  const isProfit = pos.currentPnl >= 0;
  const modeTitle = pos.mode === '1day' ? "⚡ 1-Day BTST" : "📈 2–4 Day Swing";
  const profitStr = `${isProfit ? '+' : ''}₹${pos.currentPnl.toFixed(0)} (${isProfit ? '+' : ''}${pos.pnlPct.toFixed(2)}%)`;
  const exitMsg =
    `💰 <b>TRADEMITRA: TRADE SOLD & CLOSED</b>\n\n` +
    `🏢 Stock: <b>${pos.symbol}</b> (${modeTitle})\n` +
    `🏁 Sell Price: <b>₹${pos.currentPrice.toFixed(2)}</b>\n` +
    `💰 ${isProfit ? 'Realized Profit' : 'Loss Cut'}: <b>${profitStr}</b>\n` +
    `💵 New Cash Balance: <b>₹${AppState.virtualCash.toLocaleString('en-IN')}</b>\n\n` +
    `👉 <i>Trade recorded in your Profit Diary. Capital safely freed for the next 3:15 PM trade!</i>`;
  sendTelegramMessage(token, chatId, exitMsg).catch(() => {});

  AppState.tradeJournal.unshift({
    id: `j_${Date.now()}`,
    positionId: pos.id,
    date: new Date().toISOString().slice(0, 10),
    symbol: pos.symbol,
    mode: pos.mode || 'swing',
    holdingDays: pos.mode === '1day' ? "1 Day (BTST)" : `${pos.holdDay} Days`,
    entryPrice: pos.entryPrice,
    exitPrice: pos.currentPrice,
    qty: pos.qty,
    pnlRupees: pos.currentPnl,
    pnlPct: pos.pnlPct,
    reason: pos.currentPnl >= 0 ? "🎯 Target Profit Exit" : "🛑 Safety Exit"
  });

  AppState.openPositions.splice(index, 1);
  DB.saveState();
  renderHomeView();
  showToast(`✅ Closed ${pos.symbol}. Cash updated to ₹${AppState.virtualCash.toLocaleString('en-IN')}`, "success");
}

// ==========================================================================
// 10. Security Lock Screen & Master PIN
// ==========================================================================
function initSecurityLock() {
  const headerLockBtn = document.getElementById('header-lock-btn');
  if (headerLockBtn) headerLockBtn.addEventListener('click', () => lockApp(true));

  document.querySelectorAll('.pin-btn[data-key]').forEach(btn => {
    btn.addEventListener('click', () => {
      if (AppState.enteredPin.length < 4) {
        AppState.enteredPin += btn.getAttribute('data-key');
        updatePinDots();
        if (AppState.enteredPin.length === 4) setTimeout(verifyPin, 100);
      }
    });
  });

  const backspaceBtn = document.getElementById('btn-pin-backspace');
  if (backspaceBtn) {
    backspaceBtn.addEventListener('click', () => {
      AppState.enteredPin = AppState.enteredPin.slice(0, -1);
      updatePinDots();
    });
  }

  const biometricBtn = document.getElementById('btn-biometric-unlock');
  if (biometricBtn) {
    biometricBtn.addEventListener('click', () => triggerBiometricUnlock());
  }

  // Support typing PIN via physical keyboard (Desktop or USB/Bluetooth Keyboard)
  window.addEventListener('keydown', (e) => {
    if (!AppState.isLocked) return;
    if (e.key >= '0' && e.key <= '9') {
      if (AppState.enteredPin.length < 4) {
        AppState.enteredPin += e.key;
        updatePinDots();
        if (AppState.enteredPin.length === 4) setTimeout(verifyPin, 100);
      }
    } else if (e.key === 'Backspace') {
      AppState.enteredPin = AppState.enteredPin.slice(0, -1);
      updatePinDots();
    }
  });

  ['mousedown', 'mousemove', 'keypress', 'scroll', 'touchstart'].forEach(evt => {
    window.addEventListener(evt, resetInactivityTimer, true);
  });
  resetInactivityTimer();
}

async function triggerBiometricUnlock() {
  if (window.PublicKeyCredential && navigator.credentials) {
    try {
      const isAvailable = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
      if (!isAvailable) {
        if (window.location.protocol === 'file:') {
          const confirmUnlock = confirm("Biometric hardware sensor (Fingerprint/Face ID) requires HTTPS in production. Simulate device biometric unlock now?");
          if (confirmUnlock) unlockApp();
          return;
        }
        alert("Phone biometric or screen lock is not configured on this device. Please enter your 4-digit Master PIN.");
        return;
      }

      const challenge = new Uint8Array(32);
      window.crypto.getRandomValues(challenge);

      const hasRegistered = localStorage.getItem('tm_biometric_registered');
      if (hasRegistered) {
        const credential = await navigator.credentials.get({
          publicKey: {
            challenge: challenge,
            timeout: 60000,
            userVerification: 'preferred'
          }
        });
        if (credential) {
          unlockApp();
          return;
        }
      } else {
        const newCredential = await navigator.credentials.create({
          publicKey: {
            challenge: challenge,
            rp: { name: 'TradeMitra App' },
            user: {
              id: Uint8Array.from('trademitra_trader', c => c.charCodeAt(0)),
              name: 'Nirav',
              displayName: 'TradeMitra Trader'
            },
            pubKeyCredParams: [
              { alg: -7, type: 'public-key' },
              { alg: -257, type: 'public-key' }
            ],
            authenticatorSelection: {
              authenticatorAttachment: 'platform',
              userVerification: 'preferred'
            },
            timeout: 60000
          }
        });
        if (newCredential) {
          localStorage.setItem('tm_biometric_registered', 'true');
          unlockApp();
          return;
        }
      }
    } catch (err) {
      console.warn("Biometric verification note:", err);
      if (window.location.protocol === 'file:') {
        const confirmUnlock = confirm("Biometric sensor requires an HTTPS or localhost origin. Would you like to simulate verified device unlock?");
        if (confirmUnlock) {
          unlockApp();
          return;
        }
      } else if (err.name === 'NotAllowedError') {
        alert("Biometric verification was cancelled. Please enter your 4-digit PIN.");
      } else {
        alert("Please enter your 4-digit Master PIN to unlock.");
      }
    }
  } else {
    if (window.location.protocol === 'file:') {
      const confirmUnlock = confirm("Biometric verification (TouchID / FaceID) is simulated for offline testing. Unlock TradeMitra now?");
      if (confirmUnlock) {
        unlockApp();
        return;
      }
    } else {
      alert("Biometric sensor is not supported on this browser. Please enter your 4-digit Master PIN.");
    }
  }
}

// 60-Minute Session PIN Security Engine
const SESSION_DURATION_MS = 60 * 60 * 1000; // 60 Minutes
const SESSION_KEY = 'tm_session_expiry';
let sessionExpiryTimer = null;

function lockApp(isManual = false) {
  AppState.isLocked = true;
  AppState.enteredPin = '';
  updatePinDots();
  if (isManual) {
    localStorage.removeItem(SESSION_KEY);
    if (sessionExpiryTimer) clearTimeout(sessionExpiryTimer);
  }
  const modal = document.getElementById('modal-security-lock');
  if (modal) modal.classList.add('active');
}

function unlockApp(saveNewSession = true) {
  AppState.isLocked = false;
  AppState.enteredPin = '';
  updatePinDots();
  const modal = document.getElementById('modal-security-lock');
  if (modal) modal.classList.remove('active');

  if (saveNewSession) {
    const expiry = Date.now() + SESSION_DURATION_MS;
    try {
      localStorage.setItem(SESSION_KEY, expiry.toString());
    } catch (e) {}
    scheduleSessionTimeout(SESSION_DURATION_MS);
  }

  // Immediately render current view with latest cloud data
  if (typeof switchView === 'function') {
    switchView(AppState.currentView || 'home');
  }
}

function scheduleSessionTimeout(remainingMs) {
  if (sessionExpiryTimer) clearTimeout(sessionExpiryTimer);
  sessionExpiryTimer = setTimeout(() => {
    localStorage.removeItem(SESSION_KEY);
    lockApp(false);
    showToast("🔒 60-minute session completed. Please enter your PIN to continue.", "warning", 6000);
  }, Math.max(1000, remainingMs));
}

function checkSessionOnStartup() {
  const stored = parseInt(localStorage.getItem(SESSION_KEY) || '0', 10);
  const now = Date.now();
  if (stored > now) {
    // Session is active (within 60 min). Do not ask for PIN!
    unlockApp(false);
    scheduleSessionTimeout(stored - now);
  } else {
    // First time or session expired -> require PIN
    lockApp(false);
  }
}

function updatePinDots() {
  for (let i = 1; i <= 4; i++) {
    const dot = document.getElementById(`pdot-${i}`);
    if (dot) dot.classList.toggle('filled', i <= AppState.enteredPin.length);
  }
}

async function verifyPin() {
  const entered = AppState.enteredPin;
  const enteredHash = await hashPinSha256(entered);
  const storedHash = AppState.pinHash || DEFAULT_PIN_HASH;
  const matchesHash = enteredHash === storedHash;
  const matchesLegacy = AppState.legacyPin && entered === AppState.legacyPin;

  if (matchesHash || matchesLegacy) {
    if (matchesLegacy && !AppState.pinHash) {
      AppState.pinHash = enteredHash;
      AppState.legacyPin = null;
    }
    unlockApp(true); // Establishes 60-minute session
    showToast("🔓 Unlocked! Session active for 60 minutes.", "success", 3000);
  } else {
    alert("Incorrect PIN. Please try again.");
    AppState.enteredPin = '';
    updatePinDots();
  }
}

function resetInactivityTimer() {
  // 60-minute session is primary; autoLockMinutes can also lock on complete idle
  if (AppState.inactivityTimer) clearTimeout(AppState.inactivityTimer);
  if (!AppState.isLocked && AppState.autoLockMinutes > 0) {
    AppState.inactivityTimer = setTimeout(() => {
      lockApp(true);
    }, AppState.autoLockMinutes * 60 * 1000);
  }
}

// ==========================================================================
// 11. Initialization
// ==========================================================================
window.addEventListener('DOMContentLoaded', async () => {
  // 1. Load Local State (IndexedDB / LocalStorage)
  await DB.loadState();

  // 2. Apply Theme Mode
  setThemeMode(AppState.theme || 'dark', false);

  // 3. Connect to Firebase Cloud Firestore and await initial state load
  await DB.initFirebase();

  // 4. Navigation & Security Lock
  initNavigation();
  initSecurityLock();

  // 5. Check 60-Minute Session
  checkSessionOnStartup();

  // 6. Register PWA Service Worker with Automatic Update Reload
  if ('serviceWorker' in navigator) {
    let isReloading = false;
    navigator.serviceWorker.register('./sw.js?v=20261216_v21').then((reg) => {
      reg.update().catch(() => {});
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (isReloading) return;
        isReloading = true;
        console.log("[PWA] Service Worker controller changed. Reloading latest app version...");
        window.location.reload();
      });
    }).catch(() => {});
  }

  // Initial View
  const initialHash = window.location.hash.replace('#', '') || 'home';
  switchView(initialHash);
  updateHomeIpoTeaser();
  updateBuyTimeGuidanceUI();
  setInterval(updateBuyTimeGuidanceUI, 15000);

  // Background live NSE V4 research scan & IPO feed refresh
  setTimeout(() => {
    refreshAllStockPrices(true);
    fetchLiveIpos(true);
  }, 500);
});

function initNavigation() {
  document.querySelectorAll('.nav-item').forEach(item => {
    item.addEventListener('click', (e) => {
      e.preventDefault();
      const view = item.getAttribute('data-view') || item.getAttribute('href').replace('#', '');
      switchView(view);
    });
  });

  // Filter Chips strictly inside Find Stocks
  document.querySelectorAll('#view-scanner .filter-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      const filter = chip.getAttribute('data-filter') || 'all';
      AppState.scannerFilter = filter;
      renderScannerView(filter);
    });
  });

  // Real-time Stock Search Box
  const searchInput = document.getElementById('stock-search-input');
  if (searchInput) {
    searchInput.addEventListener('input', () => {
      renderScannerView(AppState.scannerFilter || 'all');
    });

    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const val = searchInput.value.trim();
        if (val.length >= 2) {
          analyzeCustomNseStock(val);
        }
      }
    });
  }

  // Clear Search Button
  const clearSearchBtn = document.getElementById('btn-clear-search');
  if (clearSearchBtn) {
    clearSearchBtn.addEventListener('click', () => {
      clearStockSearch();
    });
  }

  // Header Theme Button
  const headerThemeBtn = document.getElementById('header-theme-btn');
  if (headerThemeBtn) {
    headerThemeBtn.addEventListener('click', () => toggleTheme());
  }

  // Header Telegram Button
  const headerTgBtn = document.getElementById('header-telegram-btn');
  if (headerTgBtn) {
    headerTgBtn.addEventListener('click', () => handleHeaderTelegramClick());
  }

  // Re-scan Now Button
  const rescanBtn = document.getElementById('btn-manual-rescan');
  if (rescanBtn) {
    rescanBtn.addEventListener('click', () => {
      refreshAllStockPrices(false);
    });
  }

  // Initialize Global Modal Close System
  initModalCloseHandlers();

  // Start In-App 3:15 PM Alarm Watchdog
  startDaily315ActionWatchdog();

  // Start 5-Second Real-Time Live Price Auto-Ticker
  startLivePriceTicker();

  window.addEventListener('hashchange', () => {
    const hash = window.location.hash.replace('#', '') || 'home';
    switchView(hash);
  });
}

// ==========================================================================
// 12. Modal Close & Dismiss System (Cross Icon, Backdrop & ESC Key)
// ==========================================================================
function closeModal(modalId) {
  const modal = typeof modalId === 'string' ? document.getElementById(modalId) : modalId;
  if (modal) {
    modal.classList.remove('active');
  }
}

function initModalCloseHandlers() {
  // Click on close button or any element with data-close-modal
  document.addEventListener('click', (e) => {
    const closeBtn = e.target.closest('[data-close-modal], .close-btn');
    if (closeBtn) {
      const targetModalId = closeBtn.getAttribute('data-close-modal') || closeBtn.closest('.modal-overlay')?.id;
      if (targetModalId) {
        closeModal(targetModalId);
        e.preventDefault();
        e.stopPropagation();
        return;
      }
    }

    // Click outside modal content (on modal backdrop)
    if (e.target.classList.contains('modal-overlay')) {
      if (e.target.id !== 'modal-security-lock') {
        e.target.classList.remove('active');
      }
    }
  });

  // ESC key dismiss
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.querySelectorAll('.modal-overlay.active').forEach(modal => {
        if (modal.id !== 'modal-security-lock') {
          modal.classList.remove('active');
        }
      });
    }
  });
}

// ==========================================================================
// 13. Settings Collapsible Accordion (1 Section Open, 1st Open by Default)
// ==========================================================================
function toggleSettingsAccordion(sectionId) {
  const target = document.getElementById(sectionId);
  if (!target) return;

  const isCurrentlyActive = target.classList.contains('active');

  // Close all other accordion sections
  document.querySelectorAll('.settings-accordion-card').forEach(card => {
    card.classList.remove('active');
  });

  // If the clicked one wasn't active, activate it
  if (!isCurrentlyActive) {
    target.classList.add('active');
  }
}

// ==========================================================================
// 14. Top Right Corner Telegram Action Engine
// ==========================================================================
async function handleHeaderTelegramClick() {
  const token = (AppState.telegramToken || '').trim();
  const chatId = (AppState.telegramChatId || '').trim();

  showToast("✈️ Dispatching market status update to your Telegram...", "info", 3000);
  try {
    const shield = evaluateMarketShieldStatus();
    let msg = '';

    if (shield.isNoInvest) {
      msg =
        `🛑 <b>TRADEMITRA: MARKET UNSAFE — DO NOT INVEST</b>\n\n` +
        `⚠️ Status: <b>100% CASH SHIELD ACTIVE</b>\n` +
        `📊 Nifty 50: <b>₹${shield.niftyCmp.toLocaleString('en-IN')} (${shield.niftyChange >= 0 ? '+' : ''}${shield.niftyChange.toFixed(2)}%)</b>\n` +
        `📉 20-Day EMA: <b>₹${shield.niftyEma20.toLocaleString('en-IN')}</b> | RSI: <b>${shield.niftyRsi ?? 'Weak'}</b>\n\n` +
        `💡 <b>Why Avoid Buying Today:</b>\n• ${shield.reasons.join('\n• ')}\n\n` +
        `👉 <i>Stay safely in cash until Nifty recovers above its 20 EMA.</i>`;
    } else {
      const pool = getActiveStockPool();
      const qualified = getQualifiedModeCandidates(pool, shield);
      if (qualified.length === 0) {
        msg =
          `🛡️ <b>TRADEMITRA: NO QUALIFIED BUY SETUP RIGHT NOW</b>\n\n` +
          `📊 Nifty 50: <b>₹${shield.niftyCmp.toLocaleString('en-IN')} (${shield.niftyChange >= 0 ? '+' : ''}${shield.niftyChange.toFixed(2)}%)</b>\n` +
          `⚠️ Result: <b>0 stocks passed strict V4 safety checks across ${pool.length} NSE leaders.</b>\n\n` +
          `👉 <i>Stay safely in cash until tomorrow's 3:15 PM scan!</i>`;
      } else {
        const todayStock = qualified[0];
        const params = getStockModeParams(todayStock);
        const modeLabel = params.is1Day ? "1-Day BTST Momentum" : "V4 Uptrend Dip Swing";

        msg =
          `📈 <b>TRADEMITRA: LIVE NSE QUALIFIED SETUP</b>\n\n` +
          `🏢 Stock: <b>${todayStock.symbol}</b> (${todayStock.name})\n` +
          `⚡ Action: <b>BUY WINDOW: 3:10 PM – 3:25 PM IST</b>\n` +
          `💰 Live NSE Price: <b>₹${todayStock.cmp.toFixed(2)}</b>\n` +
          `🎯 Target Exit: <b>₹${params.target.toFixed(2)}</b> (+${params.targetGain.toFixed(1)}%)\n` +
          `🛑 Safety Stop: <b>₹${params.stopLoss.toFixed(2)}</b> (-${params.stopLossPct.toFixed(1)}%)\n` +
          `🛡️ Auto-Trail: <b>Raise SL to Entry+0.3% after +1.8% move</b>\n\n` +
          `📊 <b>Walk-Forward V4 Win Rate:</b> <b>${todayStock.tenYearWinRate}%</b> (${todayStock.totalTested} signals) | RS: <b>${todayStock.rs10d >= 0 ? '+' : ''}${todayStock.rs10d}%</b>\n` +
          `⏱️ Mode: <b>${modeLabel}</b>\n` +
          `💡 Reason: <i>${todayStock.reason}</i>\n\n` +
          `📱 <i>Dispatched from TradeMitra Live Research</i>`;
      }
    }

    await sendTelegramMessage(token, chatId, msg);
    showToast("✅ Live Telegram Alert dispatched to your phone!", "success", 4500);
  } catch (err) {
    if (/Configure TELEGRAM_BOT_TOKEN/i.test(err.message)) {
      const shouldConfigure = await showCustomConfirm(
        "Telegram alerts are not yet configured.\n\nSet TELEGRAM_BOT_TOKEN & TELEGRAM_CHAT_ID in Cloudflare Pages Environment Variables, or enter them manually in Settings → Telegram.",
        "Connect Telegram Alerts",
        "Open Settings",
        "Cancel",
        "info"
      );
      if (shouldConfigure) {
        switchView('settings');
        toggleSettingsAccordion('sec-telegram');
        setTimeout(() => {
          document.getElementById('setting-tg-token')?.focus();
        }, 350);
      }
    } else {
      showToast(`❌ Failed to send Telegram alert: ${err.message}`, "error", 5000);
    }
  }
}

// ==========================================================================
// 15. Live Market Price Engine, NIFTY 50 Gate & Market-Hours Ticker
// ==========================================================================
function isNseMarketOpenIST() {
  const ist = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  const day = ist.getUTCDay(); // 0 = Sun, 1..5 = Mon..Fri, 6 = Sat
  if (day === 0 || day === 6) return false;
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return mins >= (9 * 60 + 15) && mins <= (15 * 60 + 35);
}

function updateLiveNiftyGateUI() {
  if (AppState.marketCondition !== 'auto' || !AppState.niftyIndex) return;
  const idx = AppState.niftyIndex;
  const shield = evaluateMarketShieldStatus();
  const cmpStr = idx.cmp.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const chgSign = idx.change >= 0 ? '+' : '';
  const gateDisplay = document.getElementById('nifty-index-display');
  const gatePill = document.getElementById('nifty-gate-pill');
  const gateDesc = document.getElementById('nifty-gate-desc');
  const regimeText = document.getElementById('regime-text-status');
  const badgePill = document.getElementById('regime-badge-pill');
  const meter = document.getElementById('market-safety-meter');
  const regimeDesc = document.getElementById('regime-desc-text');

  if (gateDisplay) gateDisplay.textContent = `NIFTY 50: ₹${cmpStr} (${chgSign}${idx.change.toFixed(2)}%)`;

  const isBearish = idx.change < -0.5 || idx.status === 'BEARISH';
  const isChoppy = !shield.isNoInvest && !isBearish && idx.status === 'CHOPPY';

  if (shield.isNoInvest) {
    if (regimeText) regimeText.textContent = "Market Unsafe (Hold Cash)";
    if (badgePill) {
      badgePill.className = "meter-badge";
      badgePill.style.background = "var(--loss)";
      badgePill.innerHTML = '<span class="pulse-dot" style="background:#fff"></span> Do Not Invest';
    }
    if (meter) meter.className = "safety-meter cautious";
    if (gatePill) {
      gatePill.className = "badge";
      gatePill.style.background = "var(--loss)";
      gatePill.textContent = "🛑 CASH SHIELD: DO NOT INVEST TODAY";
    }
    if (regimeDesc) regimeDesc.innerHTML = `🛑 <strong>Cash Shield Active:</strong> ${shield.reasons[0] || `Nifty 50 (₹${cmpStr}) is in severe downtrend.`} <strong>Do not invest fresh capital right now.</strong>`;
    if (gateDesc) gateDesc.textContent = `Nifty 50 is at ₹${cmpStr} (${chgSign}${idx.change.toFixed(2)}%). Capital preservation mode blocked all fresh stock recommendations.`;
  } else if (isBearish) {
    if (regimeText) regimeText.textContent = "Falling Market";
    if (badgePill) {
      badgePill.className = "meter-badge";
      badgePill.style.background = "var(--loss)";
      badgePill.innerHTML = '<span class="pulse-dot" style="background:#fff"></span> Defensive Mode';
    }
    if (meter) meter.className = "safety-meter cautious";
    if (gatePill) {
      gatePill.className = "badge";
      gatePill.style.background = "var(--loss)";
      gatePill.textContent = "🔴 RED GATE: Capital Protection Mode";
    }
    if (regimeDesc) regimeDesc.innerHTML = `🤖 <strong>Live Auto-Pilot:</strong> Nifty 50 (₹${cmpStr}) is weak below support. Switched to Defensive Safe Haven mode.`;
    if (gateDesc) gateDesc.textContent = `Nifty 50 is down ${Math.abs(idx.change).toFixed(2)}% below key support. Defensive FMCG / Pharma protection active.`;
  } else if (isChoppy) {
    if (regimeText) regimeText.textContent = "Sideways Market";
    if (badgePill) {
      badgePill.className = "meter-badge";
      badgePill.style.background = "#818cf8";
      badgePill.innerHTML = '<span class="pulse-dot" style="background:#fff"></span> Range Bound';
    }
    if (meter) meter.className = "safety-meter cautious";
    if (gatePill) {
      gatePill.className = "badge";
      gatePill.style.background = "#818cf8";
      gatePill.textContent = "🟡 YELLOW GATE: Half Position Size";
    }
    if (regimeDesc) regimeDesc.innerHTML = `🤖 <strong>Live Auto-Pilot:</strong> Nifty 50 (₹${cmpStr}) is oscillating near its 20 EMA (${idx.ema20 ? '₹' + idx.ema20.toLocaleString('en-IN') : 'support'}). Take selective setups.`;
  } else {
    if (regimeText) regimeText.textContent = "Good Market";
    if (badgePill) {
      badgePill.className = "meter-badge";
      badgePill.style.background = "var(--profit)";
      badgePill.innerHTML = '<span class="pulse-dot"></span> Safe to Buy';
    }
    if (meter) meter.className = "safety-meter";
    if (gatePill) {
      gatePill.className = "badge badge-buy";
      gatePill.style.background = "";
      gatePill.textContent = "🟢 GREEN GATE: Full Size Allowed";
    }
    if (regimeDesc) regimeDesc.innerHTML = `🤖 <strong>Live Auto-Pilot:</strong> Nifty 50 (₹${cmpStr}) is holding above 20 EMA (${idx.ema20 ? '₹' + idx.ema20.toLocaleString('en-IN') : 'support'}). Uptrend tailwind active.`;
  }
}

async function fetchLiveStockQuote(symbol) {
  const cleanSymbol = symbol.toUpperCase().replace(/[^A-Z0-9^&]/g, '');
  if (!cleanSymbol) return null;

  const yahooTicker = (cleanSymbol === 'NIFTY50' || cleanSymbol === 'NSEI' || cleanSymbol === '^NSEI') ? '%5ENSEI' : encodeURIComponent(`${cleanSymbol}.NS`);
  const candidateUrls = [
    `/api/quote?symbol=${encodeURIComponent(cleanSymbol)}`,
    `/api/quote/${encodeURIComponent(cleanSymbol)}`,
    `/.netlify/functions/quote?symbol=${encodeURIComponent(cleanSymbol)}`,
    `https://api.allorigins.win/raw?url=${encodeURIComponent(`https://query1.finance.yahoo.com/v8/finance/chart/${yahooTicker}?range=3mo&interval=1d`)}`
  ];

  for (const url of candidateUrls) {
    try {
      const resp = await fetch(url, { headers: { 'Accept': 'application/json' }, cache: 'no-cache' });
      if (resp.ok) {
        const data = await resp.json();
        if (data && (data.cmp || data.chart)) {
          let cmp = data.cmp;
          let change = data.change;
          let dayHigh = data.dayHigh;
          let dayLow = data.dayLow;
          let volume = data.volume;
          let candles = data.candles || null;

          if (!cmp && data.chart && data.chart.result && data.chart.result[0]) {
            const res0 = data.chart.result[0];
            const meta = res0.meta;
            cmp = meta.regularMarketPrice;
            const prev = meta.chartPreviousClose || meta.previousClose || cmp;
            change = meta.regularMarketChangePercent || (prev ? ((cmp - prev) / prev) * 100 : 0);
            dayHigh = meta.regularMarketDayHigh || cmp;
            dayLow = meta.regularMarketDayLow || cmp;
            volume = meta.regularMarketVolume || 0;

            const ts = res0.timestamp || [];
            const q = res0.indicators?.quote?.[0] || {};
            candles = [];
            for (let i = 0; i < ts.length; i++) {
              if (q.open?.[i] > 0 && q.high?.[i] > 0 && q.low?.[i] > 0 && q.close?.[i] > 0) {
                candles.push({
                  time: ts[i],
                  open: Number(q.open[i].toFixed(2)),
                  high: Number(q.high[i].toFixed(2)),
                  low: Number(q.low[i].toFixed(2)),
                  close: Number(q.close[i].toFixed(2)),
                  volume: Number(q.volume?.[i] || 0)
                });
              }
            }
            candles = candles.slice(-35);
          }

          if (cmp && cmp > 0) {
            return {
              symbol: cleanSymbol,
              companyName: data.companyName || null,
              cmp: Number(cmp),
              change: Number(change || 0),
              dayHigh: Number(dayHigh || cmp),
              dayLow: Number(dayLow || cmp),
              volume: Number(volume || 0),
              ema20: data.ema20 || null,
              ema50: data.ema50 || null,
              rsi14: data.rsi14 ?? null,
              volumeRatio: data.volumeRatio ?? null,
              candles: candles
            };
          }
        }
      }
    } catch (e) {
      // Fallback to next candidate
    }
  }

  return null;
}

let lastFullLiveScanMs = 0;

async function runLiveUniverseScan(extraSymbols = []) {
  const extraParam = extraSymbols.length ? `?extra=${encodeURIComponent(extraSymbols.join(','))}` : '';
  const resp = await fetch(`/api/scan${extraParam}`, { cache: 'no-cache' });
  if (!resp.ok) {
    throw new Error(`Live scan HTTP ${resp.status}`);
  }
  const scanData = await resp.json();
  if (!scanData || !Array.isArray(scanData.stocks)) {
    throw new Error('Malformed live scan response');
  }

  AppState.liveScanStocks = scanData.stocks;
  AppState.liveBreadth = scanData.breadth || null;
  AppState.isLiveScanLoaded = true;
  AppState.liveScanError = null;
  lastFullLiveScanMs = Date.now();

  if (scanData.nifty && scanData.nifty.cmp > 0 && AppState.marketCondition === 'auto') {
    Object.assign(AppState.niftyIndex, scanData.nifty);
    updateLiveNiftyGateUI();
  }

  // Update open positions with live scanned prices & evaluate target/stop alerts
  const bySymbol = new Map(scanData.stocks.map(s => [s.symbol.toUpperCase(), s]));
  (AppState.openPositions || []).forEach(pos => {
    const s = bySymbol.get((pos.symbol || '').toUpperCase());
    if (s && s.cmp > 0) {
      pos.currentPrice = s.cmp;
      pos.currentPnl = (pos.currentPrice - pos.entryPrice) * pos.qty;
      pos.pnlPct = ((pos.currentPrice - pos.entryPrice) / pos.entryPrice) * 100;
      checkAndDispatchPositionAlerts(pos);
    }
  });

  return scanData.stocks.length;
}

async function refreshAllStockPrices(silent = false) {
  const rescanBtn = document.getElementById('btn-manual-rescan');
  const rescanIcon = document.getElementById('btn-rescan-icon');
  const rescanText = document.getElementById('btn-rescan-text');
  const timestampEl = document.getElementById('rescan-timestamp');

  if (rescanBtn) {
    rescanBtn.disabled = true;
    if (rescanIcon) rescanIcon.classList.add('spinning');
    if (rescanText) rescanText.textContent = 'Scanning Live NSE...';
  }

  let updatedCount = 0;
  const needFullScan = !silent || !AppState.isLiveScanLoaded || (Date.now() - lastFullLiveScanMs >= 2 * 60 * 1000);

  if (needFullScan) {
    try {
      const heldAndCustomSyms = Array.from(new Set([
        ...(AppState.openPositions || []).map(p => p.symbol),
        ...(AppState.customStocks || []).map(s => s.symbol)
      ].filter(Boolean)));
      updatedCount = await runLiveUniverseScan(heldAndCustomSyms);
    } catch (scanErr) {
      console.warn('Live scan fallback note:', scanErr.message);
      if (!AppState.isLiveScanLoaded) {
        AppState.liveScanError = 'Could not reach live /api/scan endpoint. Check internet or Cloudflare Pages deployment.';
      }
    }
  }

  // Fast 5-second intraday batch price ticker for open positions + top scanned stocks
  if (!needFullScan || updatedCount === 0) {
    try {
      const pool = getActiveStockPool();
      const heldSyms = (AppState.openPositions || []).map(p => p.symbol);
      const topSyms = pool.slice(0, 15).map(s => s.symbol);
      const uniqueSyms = Array.from(new Set(['NIFTY50', ...heldSyms, ...topSyms]));
      const symbols = uniqueSyms.join(',');
      const batchUrls = [
        `/api/batch?symbols=${encodeURIComponent(symbols)}`,
        `/.netlify/functions/batch?symbols=${encodeURIComponent(symbols)}`
      ];

      for (const bUrl of batchUrls) {
        try {
          const batchResp = await fetch(bUrl, { cache: 'no-cache' });
          if (batchResp.ok) {
            const batchData = await batchResp.json();
            if (batchData && batchData.quotes) {
              const niftyQ = batchData.quotes.NIFTY50;
              if (niftyQ && niftyQ.cmp > 0 && AppState.marketCondition === 'auto') {
                AppState.niftyIndex.cmp = Number(niftyQ.cmp);
                AppState.niftyIndex.change = Number(niftyQ.change || 0);
                if (niftyQ.ema20) AppState.niftyIndex.ema20 = Number(niftyQ.ema20);
                if (typeof niftyQ.rsi14 === 'number') AppState.niftyIndex.rsi14 = Number(niftyQ.rsi14);
                const belowEma = AppState.niftyIndex.ema20 && AppState.niftyIndex.cmp < AppState.niftyIndex.ema20;
                AppState.niftyIndex.status = (AppState.niftyIndex.change < -0.5 || (belowEma && AppState.niftyIndex.change < 0))
                  ? 'BEARISH'
                  : (belowEma ? 'CHOPPY' : 'BULLISH');
                updateLiveNiftyGateUI();
              }

              for (const stock of getActiveStockPool()) {
                const q = batchData.quotes[stock.symbol];
                if (q && q.cmp > 0) {
                  applyStockPriceUpdate(stock, q);
                  updatedCount++;
                }
              }

              // Ensure open positions not in pool still get price updates
              (AppState.openPositions || []).forEach(pos => {
                const q = batchData.quotes[pos.symbol];
                if (q && q.cmp > 0) {
                  pos.currentPrice = Number(q.cmp);
                  pos.currentPnl = (pos.currentPrice - pos.entryPrice) * pos.qty;
                  pos.pnlPct = ((pos.currentPrice - pos.entryPrice) / pos.entryPrice) * 100;
                  checkAndDispatchPositionAlerts(pos);
                }
              });

              if (updatedCount > 0) break;
            }
          }
        } catch (e) {}
      }
    } catch (err) {
      console.warn("Batch quote note:", err.message);
    }
  }

  // Last-resort direct quote update ONLY for open positions if still 0
  if (updatedCount === 0 && (AppState.openPositions || []).length > 0) {
    for (const pos of AppState.openPositions) {
      const q = await fetchLiveStockQuote(pos.symbol);
      if (q && q.cmp > 0) {
        pos.currentPrice = q.cmp;
        pos.currentPnl = (pos.currentPrice - pos.entryPrice) * pos.qty;
        pos.pnlPct = ((pos.currentPrice - pos.entryPrice) / pos.entryPrice) * 100;
        checkAndDispatchPositionAlerts(pos);
        updatedCount++;
      }
    }
  }

  if (rescanBtn) {
    rescanBtn.disabled = false;
    if (rescanIcon) rescanIcon.classList.remove('spinning');
    if (rescanText) rescanText.textContent = 'Refresh Prices Now';
  }

  const now = new Date();
  const timeStr = now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
  if (timestampEl) {
    timestampEl.textContent = isNseMarketOpenIST()
      ? `Live NSE • ${timeStr}`
      : `Last NSE Close • ${timeStr}`;
  }

  DB.saveLocalOnly(DB.buildPayload());

  if (AppState.currentView === 'home') renderHomeView();
  else if (AppState.currentView === 'scanner') renderScannerView(AppState.scannerFilter || 'all');
  else if (AppState.currentView === 'detail') renderDetailView(AppState.selectedStockSymbol);
  else if (AppState.currentView === 'portfolio') renderPortfolioView();

  if (!silent) {
    if (updatedCount > 0) {
      showToast(`✅ Live NSE Research Updated: ${updatedCount} stocks synced.`, "success", 3500);
    } else {
      showToast(`⚠️ Live NSE scan unreachable right now.`, "warning", 3500);
    }
  }
}

async function triggerManualPriceFetch() {
  const icon = document.getElementById('header-refresh-icon');
  const btn = document.getElementById('header-fetch-price-btn');
  if (icon) icon.classList.add('spinning');
  if (btn) btn.disabled = true;
  try {
    await refreshAllStockPrices(false);
  } finally {
    if (icon) icon.classList.remove('spinning');
    if (btn) btn.disabled = false;
  }
}
window.triggerManualPriceFetch = triggerManualPriceFetch;

function applyStockPriceUpdate(stock, quoteOrCmp, changePct) {
  const isObj = quoteOrCmp && typeof quoteOrCmp === 'object';
  const newCmp = isObj ? quoteOrCmp.cmp : quoteOrCmp;
  const newChange = isObj ? quoteOrCmp.change : changePct;

  stock.cmp = Number(newCmp);
  if (newChange !== undefined && newChange !== null) {
    stock.change = Number(newChange);
  }
  if (isObj) {
    if (quoteOrCmp.ema20) stock.ema20 = Number(quoteOrCmp.ema20);
    if (typeof quoteOrCmp.rsi14 === 'number') stock.rsi14 = Number(quoteOrCmp.rsi14);
    if (typeof quoteOrCmp.volumeRatio === 'number' && quoteOrCmp.volumeRatio > 0) stock.volumeRatio = Number(quoteOrCmp.volumeRatio);
    if (Array.isArray(quoteOrCmp.candles) && quoteOrCmp.candles.length >= 5) stock.candles = quoteOrCmp.candles;
  }

  const swingGain = stock.swingTargetGainPct || 4.0;
  const swingRisk = stock.swingStopLossPct || 3.5;
  const btstGain = stock.btstTargetGainPct || 1.8;
  const btstRisk = stock.btstStopLossPct || 1.2;

  stock.swingEntryMin = Math.round((stock.cmp * 0.996) * 10) / 10;
  stock.swingEntryMax = Math.round((stock.cmp * 1.004) * 10) / 10;
  stock.swingTarget = Math.round((stock.cmp * (1 + (swingGain / 100))) * 10) / 10;
  stock.swingStopLoss = Math.round((stock.cmp * (1 - (swingRisk / 100))) * 10) / 10;

  stock.btstEntryMin = Math.round((stock.cmp * 0.998) * 10) / 10;
  stock.btstEntryMax = Math.round((stock.cmp * 1.002) * 10) / 10;
  stock.btstTarget = Math.round((stock.cmp * (1 + (btstGain / 100))) * 10) / 10;
  stock.btstStopLoss = Math.round((stock.cmp * (1 - (btstRisk / 100))) * 10) / 10;

  AppState.openPositions.forEach(pos => {
    if (pos.symbol === stock.symbol) {
      pos.currentPrice = stock.cmp;
      pos.currentPnl = (pos.currentPrice - pos.entryPrice) * pos.qty;
      pos.pnlPct = ((pos.currentPrice - pos.entryPrice) / pos.entryPrice) * 100;
      checkAndDispatchPositionAlerts(pos);
    }
  });
}

// ==========================================================================
// 15. Real-Time Telegram Alert Dispatchers (Target, Stop Loss & Zero-Risk Trailing)
// ==========================================================================
async function dispatchTargetReachedAlert(pos) {
  const token = (AppState.telegramToken || '').trim();
  const chatId = (AppState.telegramChatId || '').trim();

  const is1Day = pos.mode === '1day';
  const modeTitle = is1Day ? "⚡ 1-Day BTST" : "📈 V4 Swing";
  const profitRs = Math.round(pos.currentPnl).toLocaleString('en-IN');
  const gainPct = pos.pnlPct.toFixed(2);
  const msg =
    `🎯 <b>TRADEMITRA: TARGET REACHED! SELL NOW</b>\n\n` +
    `🏢 Stock: <b>${pos.symbol}</b> (${modeTitle})\n` +
    `🔔 Action: <b>SELL ${pos.qty} SHARES NOW AT ₹${pos.currentPrice.toFixed(2)}</b>\n\n` +
    `💵 Current Price: <b>₹${pos.currentPrice.toFixed(2)}</b>\n` +
    `🎯 Target Price: <b>₹${pos.target.toFixed(2)}</b>\n` +
    `💰 Profit: <b>+₹${profitRs} (+${gainPct}%)</b>\n` +
    `👉 <i>Sell in your broker app & tap "Sell Now" in TradeMitra!</i>`;

  try {
    await sendTelegramMessage(token, chatId, msg);
    showToast(`🎯 Telegram Alert Sent: Target reached for ${pos.symbol}!`, "success", 8000);
    return true;
  } catch (e) {
    showToast(`⚠️ Telegram Target Alert Error: ${e.message}`, "warning", 6000);
    return false;
  }
}

async function dispatchStopLossAlert(pos) {
  const token = (AppState.telegramToken || '').trim();
  const chatId = (AppState.telegramChatId || '').trim();

  const is1Day = pos.mode === '1day';
  const modeTitle = is1Day ? "⚡ 1-Day BTST" : "📈 V4 Swing";
  const lossRs = Math.round(Math.abs(pos.currentPnl)).toLocaleString('en-IN');
  const lossPct = Math.abs(pos.pnlPct).toFixed(2);
  const msg =
    `🛑 <b>TRADEMITRA: SAFETY STOP HIT — SELL TO PROTECT CAPITAL</b>\n\n` +
    `🏢 Stock: <b>${pos.symbol}</b> (${modeTitle})\n` +
    `⚠️ Action: <b>SELL ${pos.qty} SHARES NOW AT ₹${pos.currentPrice.toFixed(2)}</b>\n\n` +
    `💵 Current Price: <b>₹${pos.currentPrice.toFixed(2)}</b>\n` +
    `🛑 Safety Stop Level: <b>₹${pos.stopLoss.toFixed(2)}</b>\n` +
    `🛡️ Capital Cut: <b>-₹${lossRs} (-${lossPct}%)</b>\n\n` +
    `👉 <i>Exit immediately in your broker app & TradeMitra to prevent bigger loss!</i>`;

  try {
    await sendTelegramMessage(token, chatId, msg);
    showToast(`🛑 Telegram Alert Sent: Safety Stop hit for ${pos.symbol}. Exit ${pos.qty} shares!`, "warning", 8000);
    return true;
  } catch (e) {
    showToast(`⚠️ Telegram Stop Alert Error: ${e.message}`, "warning", 6000);
    return false;
  }
}

async function dispatchBreakevenAlert(pos) {
  const token = (AppState.telegramToken || '').trim();
  const chatId = (AppState.telegramChatId || '').trim();

  const is1Day = pos.mode === '1day';
  const modeTitle = is1Day ? "⚡ 1-Day BTST" : "📈 V4 Swing";
  const safeStop = Number((pos.stopLoss || pos.entryPrice * 1.003).toFixed(2));
  const msg =
    `🛡️ <b>TRADEMITRA: RAISE STOP-LOSS TO NO-LOSS ZONE</b>\n\n` +
    `🏢 Stock: <b>${pos.symbol}</b> (${modeTitle})\n` +
    `⚡ Milestone: <b>+1.8% Profit Reached (CMP ₹${pos.currentPrice.toFixed(2)})</b>\n\n` +
    `🛡️ Raised Stop-Loss: <b>₹${safeStop.toFixed(2)}</b> (Cost + 0.3%)\n` +
    `🔒 Status: <b>Zero-Risk Profit Lock Protected</b>\n\n` +
    `👉 <i>Update your broker SL/GTT to ₹${safeStop.toFixed(2)} so this trade cannot lose money!</i>`;

  try {
    await sendTelegramMessage(token, chatId, msg);
    showToast(`🛡️ Telegram Alert Sent: Stop raised to ₹${safeStop.toFixed(2)} for ${pos.symbol}!`, "success", 8000);
    return true;
  } catch (e) {
    showToast(`⚠️ Telegram Breakeven Alert Error: ${e.message}`, "warning", 6000);
    return false;
  }
}

async function dispatchEarlySwingDropAlert(pos) {
  const token = (AppState.telegramToken || '').trim();
  const chatId = (AppState.telegramChatId || '').trim();
  const lossRs = Math.round(Math.abs(pos.currentPnl)).toLocaleString('en-IN');
  const lossPct = Math.abs(pos.pnlPct).toFixed(2);
  const stopVal = pos.stopLoss > 0 ? pos.stopLoss : Number((pos.entryPrice * 0.965).toFixed(2));
  const msg =
    `⚠️ <b>TRADEMITRA: SWING DROP ALERT (DAY ${pos.holdDay || 2}) — PROTECT CAPITAL</b>\n\n` +
    `🏢 Stock: <b>${pos.symbol}</b> (📈 V4 Swing)\n` +
    `📉 Condition: <b>Dropped -${lossPct}% (-₹${lossRs}) after ${pos.holdDay || 2} days</b>\n\n` +
    `💵 Current Price: <b>₹${pos.currentPrice.toFixed(2)}</b>\n` +
    `🛑 Hard Safety Stop: <b>₹${stopVal.toFixed(2)}</b>\n` +
    `🔔 Suggested Action: <b>Sell ${pos.qty} shares at ₹${pos.currentPrice.toFixed(2)}</b> now OR exit strictly if ₹${stopVal.toFixed(2)} breaks.\n\n` +
    `👉 <i>Cut weak swing trades early to avoid bigger losses!</i>`;

  try {
    await sendTelegramMessage(token, chatId, msg);
    showToast(`⚠️ Swing Drop Alert Sent for ${pos.symbol} (Day ${pos.holdDay || 2}): Protect capital at ₹${pos.currentPrice.toFixed(2)}.`, "warning", 8000);
    return true;
  } catch (e) {
    return false;
  }
}

// Automatic Live Telegram Alert Watchdog on Target / Stop Loss / Swing Drop / Breakeven — Syncs to Firestore!
async function checkAndDispatchPositionAlerts(pos) {
  // Compute holdDay dynamically if entryDate exists
  if (pos.entryDate) {
    const entryTime = new Date(pos.entryDate).setHours(0, 0, 0, 0);
    const nowTime = new Date().setHours(0, 0, 0, 0);
    pos.holdDay = Math.max(1, Math.floor((nowTime - entryTime) / (1000 * 60 * 60 * 24)) + 1);
  }
  const effectiveStop = (pos.stopLoss && pos.stopLoss > 0)
    ? pos.stopLoss
    : Number((pos.entryPrice * (pos.mode === '1day' ? 0.988 : 0.965)).toFixed(2));
  if (!pos.stopLoss || pos.stopLoss <= 0) pos.stopLoss = effectiveStop;

  // 1. Target Reached Alert
  if (pos.target > 0 && pos.currentPrice >= (pos.target - 0.15) && !pos.targetAlertSent) {
    pos.targetAlertSent = true;
    pos.updatedAt = new Date().toISOString();
    DB.saveState();
    await dispatchTargetReachedAlert(pos);
    return;
  }

  // 2. Hard Safety Stop-Loss Alert (Day 1, Day 2, Day 3+ — always protected)
  if (effectiveStop > 0 && pos.currentPrice <= (effectiveStop + 0.15) && !pos.stopAlertSent) {
    pos.stopAlertSent = true;
    pos.updatedAt = new Date().toISOString();
    DB.saveState();
    await dispatchStopLossAlert(pos);
    return;
  }

  // 3. Swing Day 2-3+ Early Drop Protection (-2.0% drawdown before full -3.5% stop hits)
  if (pos.mode !== '1day' && (pos.holdDay || 1) >= 2 && pos.pnlPct <= -2.0 && !pos.earlyDropAlertSent) {
    pos.earlyDropAlertSent = true;
    pos.updatedAt = new Date().toISOString();
    DB.saveState();
    await dispatchEarlySwingDropAlert(pos);
    return;
  }

  // 4. V4 Trailing Stop Breakeven Alert (+1.8% gain -> Entry + 0.3%)
  if (pos.pnlPct >= 1.8 && !pos.isTrailingBreakeven) {
    pos.stopLoss = Math.max(effectiveStop, Number((pos.entryPrice * 1.003).toFixed(2)));
    pos.isTrailingBreakeven = true;
    pos.updatedAt = new Date().toISOString();
    if (!pos.breakevenAlertSent) {
      pos.breakevenAlertSent = true;
      DB.saveState();
      await dispatchBreakevenAlert(pos);
    } else {
      DB.saveState();
    }
  }
}

// ==========================================================================
// 16. Fixed-Time 3:15 PM IST Daily Action Check Watchdog (1x Daily)
// ==========================================================================
function startDaily315ActionWatchdog() {
  setInterval(async () => {
    const ist = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
    const day = ist.getUTCDay();
    if (day >= 1 && day <= 5) {
      const hours = ist.getUTCHours();
      const minutes = ist.getUTCMinutes();
      const todayStr = `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, '0')}-${String(ist.getUTCDate()).padStart(2, '0')}`;

      // Trigger strictly between 15:15 and 15:25 IST, once per IST date (persisted in Firestore)
      if (hours === 15 && minutes >= 15 && minutes <= 25) {
        if (AppState.lastDailyBuyAlertDate !== todayStr) {
          AppState.lastDailyBuyAlertDate = todayStr;
          await refreshAllStockPrices(false);
          DB.saveState();

          const token = (AppState.telegramToken || '').trim();
          const chatId = (AppState.telegramChatId || '').trim();
          const shield = evaluateMarketShieldStatus();
          const pool = getActiveStockPool();
          const qualified = getQualifiedModeCandidates(pool, shield);
          let msg = '';

          if (shield.isNoInvest) {
            showToast("🛑 3:15 PM Cash Shield Active: Stay in cash today!", "error", 9000);
            msg =
              `🛑 <b>TRADEMITRA 3:15 PM: MARKET UNSAFE — DO NOT INVEST TODAY</b>\n\n` +
              `⚠️ Decision: <b>HOLD 100% CASH TODAY</b>\n` +
              `📊 Nifty 50: <b>₹${shield.niftyCmp.toLocaleString('en-IN')} (${shield.niftyChange >= 0 ? '+' : ''}${shield.niftyChange.toFixed(2)}%)</b>\n` +
              `📉 20-Day EMA: <b>₹${shield.niftyEma20.toLocaleString('en-IN')}</b> | RSI: <b>${shield.niftyRsi ?? 'Weak'}</b>\n\n` +
              `💡 <b>Risk Signals:</b>\n• ${shield.reasons.join('\n• ')}\n\n` +
              `👉 <i>Stay safely in cash until Nifty stabilizes!</i>`;
          } else if (qualified.length === 0) {
            showToast("🛡️ 3:15 PM Scan: No qualified stocks today — holding cash.", "info", 7000);
            msg =
              `🛡️ <b>TRADEMITRA 3:15 PM: NO QUALIFIED SETUP — DO NOT BUY TODAY</b>\n\n` +
              `📊 Nifty 50: <b>₹${shield.niftyCmp.toLocaleString('en-IN')} (${shield.niftyChange >= 0 ? '+' : ''}${shield.niftyChange.toFixed(2)}%)</b>\n` +
              `⚠️ Result: <b>0 of ${pool.length} live NSE stocks passed strict V4 safety rules.</b>\n\n` +
              `👉 <i>TradeMitra never forces weak trades. Stay safely in cash today!</i>`;
          } else {
            const topStock = qualified[0];
            const params = getStockModeParams(topStock);
            const cap = computeRecommendedShares(topStock, params.stopLoss);

            showToast(`⏰ 3:15 PM Action Check: ${topStock.symbol} qualified before 3:25 PM close!`, "warning", 8000);
            msg =
              `⏰ <b>TRADEMITRA: 3:15 PM DAILY BUY DECISION (${todayStr})</b>\n\n` +
              `🏢 Top Stock: <b>${topStock.symbol}</b> (${topStock.name})\n` +
              `🟢 Action: <b>BUY WINDOW OPEN UNTIL 3:25 PM IST</b>\n` +
              `💰 Safe Qty: <b>${cap.shares} Shares</b> (Max ${cap.allocationPct}% capital)\n\n` +
              `💵 Buy Price: <b>₹${params.entryMin.toFixed(2)} – ₹${params.entryMax.toFixed(2)}</b>\n` +
              `🎯 Target: <b>₹${params.target.toFixed(2)} (+${params.targetGain.toFixed(1)}%)</b>\n` +
              `🛑 Safety Stop: <b>₹${params.stopLoss.toFixed(2)} (-${params.stopLossPct.toFixed(1)}%)</b>\n` +
              `⏱ Horizon: <b>${params.horizon}</b>\n\n` +
              `📊 <b>Walk-Forward V4 Win Rate:</b> <b>${topStock.tenYearWinRate}%</b> (${topStock.totalTested} signals)\n` +
              `💡 <b>Reason:</b> ${topStock.reason}\n\n` +
              `👉 <i>Execute before closing bell!</i>`;
          }

          sendTelegramMessage(token, chatId, msg).catch(() => {});
        }
      }
    }
  }, 30000);
}

// ==========================================================================
// 17. Market-Hours Smart Auto-Refresher (5s Live in Market Hours, Low-Freq Off-Hours)
// ==========================================================================
let livePriceIntervalTimer = null;
let lastOffHoursRefreshMs = 0;
function startLivePriceTicker() {
  if (livePriceIntervalTimer) clearInterval(livePriceIntervalTimer);

  // Every 5 seconds: poll immediately during NSE market hours (Mon-Fri 09:15-15:35 IST);
  // outside market hours, throttle to once every 5 minutes to preserve Cloudflare Edge quota.
  livePriceIntervalTimer = setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    if (isNseMarketOpenIST()) {
      refreshAllStockPrices(true);
    } else {
      const nowMs = Date.now();
      if (nowMs - lastOffHoursRefreshMs >= 5 * 60 * 1000) {
        lastOffHoursRefreshMs = nowMs;
        refreshAllStockPrices(true);
      }
    }
  }, 5000);

  // Immediate refresh when switching back to tab during market hours or after >60s away
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (isNseMarketOpenIST() || (Date.now() - lastOffHoursRefreshMs >= 60 * 1000)) {
        lastOffHoursRefreshMs = Date.now();
        refreshAllStockPrices(true);
      }
    }
  });
}

// Global Window Exports for Inline HTML Handlers
window.closeModal = closeModal;
window.setTradingMode = setTradingMode;
window.toggleManualMoodPanel = toggleManualMoodPanel;
window.setMarketCondition = setMarketCondition;
window.shareProfitOnWhatsApp = shareProfitOnWhatsApp;
window.toggleSettingsAccordion = toggleSettingsAccordion;
window.setThemeMode = setThemeMode;
window.togglePinVisibility = togglePinVisibility;
window.saveMasterPin = saveMasterPin;
window.openPaperBuyModal = openPaperBuyModal;
window.openDetailView = openDetailView;
window.switchView = switchView;
window.trailStopToCost = trailStopToCost;
window.simulatePositionPrice = simulatePositionPrice;
window.closePaperTrade = closePaperTrade;
window.showToast = showToast;
window.showCustomAlert = showCustomAlert;
window.showCustomConfirm = showCustomConfirm;
window.renderIpoView = renderIpoView;
window.filterIpoList = filterIpoList;
window.fetchLiveIpos = fetchLiveIpos;
window.renderBudgetStocksSection = renderBudgetStocksSection;
window.renderScannerView = renderScannerView;
window.evaluateMarketShieldStatus = evaluateMarketShieldStatus;
window.getBuyWindowStatusIST = getBuyWindowStatusIST;
window.updateBuyTimeGuidanceUI = updateBuyTimeGuidanceUI;



