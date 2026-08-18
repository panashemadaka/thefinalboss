// ==========================================
// SUPABASE CONFIG
// ==========================================
const SUPABASE_URL = 'https://tthnjmhjzpmlekgyiopo.supabase.co';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InR0aG5qbWhqenBtbGVrZ3lpb3BvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODcwNDcyMDIsImV4cCI6MjEwMjYyMzIwMn0.H1vadWWHS6fckPH2USMzA8dPQenuQ-JLEeKCOZ_3aWE';
let supabase = null;
try { if (window.supabase) supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY); } catch (e) {}

// ==========================================
// MARKET DATA ABSTRACTION & INSTRUMENT CONFIG
// ==========================================
const ASSETS = {
  'PAXG/USDT': { binanceSymbol: 'PAXGUSDT', name: 'Gold Proxy (PaxG)', contractSize: 100, pipSize: 0.01, baseSpread: 0.0002, currency: 'USD' },
  'EUR/USDT': { binanceSymbol: 'EURUSDT', name: 'Euro Proxy', contractSize: 100000, pipSize: 0.0001, baseSpread: 0.0001, currency: 'EUR' },
  'GBP/USDT': { binanceSymbol: 'GBPUSDT', name: 'Pound Proxy', contractSize: 100000, pipSize: 0.0001, baseSpread: 0.00015, currency: 'GBP' },
  'BTC/USDT': { binanceSymbol: 'BTCUSDT', name: 'Bitcoin', contractSize: 1, pipSize: 0.01, baseSpread: 0.0003, currency: 'USD' }
};
let currentAsset = 'PAXG/USDT';
let globalMarketData = {};
let dataStatus = 'STALE DATA';
let economicEvents = []; // populated from static data

function updateDataStatus(status) {
  dataStatus = status;
  const el = document.getElementById('data-status');
  if (!el) return;
  let color = 'bg-slate-500', text = 'STALE DATA';
  if (status === 'LIVE DATA') { color = 'bg-emerald-500'; text = 'LIVE DATA'; }
  if (status === 'DATA ERROR') { color = 'bg-red-500'; text = 'DATA ERROR'; }
  if (status === 'MOCK DATA') { color = 'bg-amber-500'; text = 'MOCK DATA'; }
  el.innerHTML = `<span class="h-2 w-2 rounded-full ${color} animate-pulse"></span> ${text}`;
}

// ==========================================
// 1. DATA FETCHING (with retry)
// ==========================================
async function fetchRealData(binanceSymbol, retries = 2) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);
      const url = `https://api.binance.com/api/v3/klines?symbol=${binanceSymbol}&interval=1h&limit=1000`;
      const response = await fetch(url, { signal: controller.signal });
      clearTimeout(timeoutId);
      if (!response.ok) throw new Error("Network response not ok");
      const data = await response.json();
      updateDataStatus('LIVE DATA');
      return data.map(d => ({
        time: Math.floor(d[0] / 1000), open: parseFloat(d[1]), high: parseFloat(d[2]),
        low: parseFloat(d[3]), close: parseFloat(d[4]), volume: parseFloat(d[5])
      }));
    } catch (error) {
      if (attempt === retries) {
        updateDataStatus('DATA ERROR');
        return null;
      }
      await new Promise(res => setTimeout(res, 1000 * (attempt + 1)));
    }
  }
}

function groupCandles(candles, groupSize = 4) {
  if (candles.length === 0) return [];
  const periodSec = groupSize * 3600;
  let startIdx = 0;
  for (let i = 0; i < candles.length; i++) {
    if (candles[i].time % periodSec === 0) { startIdx = i; break; }
  }
  const grouped = [];
  for (let i = startIdx; i < candles.length; i += groupSize) {
    const chunk = candles.slice(i, i + groupSize);
    if (chunk.length === groupSize) {
      grouped.push({
        time: chunk[0].time, open: chunk[0].open, high: Math.max(...chunk.map(c => c.high)),
        low: Math.min(...chunk.map(c => c.low)), close: chunk[chunk.length - 1].close, volume: chunk.reduce((s, c) => s + c.volume, 0)
      });
    }
  }
  return grouped;
}

// ==========================================
// 2. DETERMINISTIC ANALYSIS ENGINE
// ==========================================
function calculateEMA(candles, period) {
  if (candles.length < period) return null;
  const k = 2 / (period + 1);
  let ema = candles.slice(0, period).reduce((sum, c) => sum + c.close, 0) / period;
  for (let i = period; i < candles.length; i++) { ema = (candles[i].close - ema) * k + ema; }
  return parseFloat(ema.toFixed(4));
}

function calculateRSI(candles, period = 14) {
  if (candles.length <= period) return null;
  let gains = 0, losses = 0;
  for (let i = 1; i <= period; i++) { const diff = candles[i].close - candles[i - 1].close; if (diff >= 0) gains += diff; else losses -= diff; }
  let avgGain = gains / period, avgLoss = losses / period;
  for (let i = period + 1; i < candles.length; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    avgGain = (avgGain * (period - 1) + (diff >= 0 ? diff : 0)) / period;
    avgLoss = (avgLoss * (period - 1) + (diff < 0 ? -diff : 0)) / period;
  }
  if (avgLoss === 0) return 100;
  return parseFloat((100 - (100 / (1 + (avgGain / avgLoss)))).toFixed(2));
}

function calculateATR(candles, period = 14) {
  if (candles.length <= period) return null;
  let atrSum = 0;
  for (let i = 1; i <= period; i++) {
    const high = candles[i].high, low = candles[i].low, prevClose = candles[i - 1].close;
    const tr = Math.max(high - low, Math.abs(high - prevClose), Math.abs(low - prevClose));
    atrSum += tr;
  }
  let atr = atrSum / period;
  for (let i = period + 1; i < candles.length; i++) {
    const high = candles[i].high, low = candles[i].low, prevClose = candles[i - 1].close;
    const tr = Math.max(high - low, Math.abs(high - prevClose), Math.abs(low - prevClose));
    atr = (atr * (period - 1) + tr) / period;
  }
  return atr;
}

function detectSwings(candles, lookback = 3) {
  const highs = [], lows = [];
  for (let i = lookback; i < candles.length - lookback; i++) {
    let isHigh = true, isLow = true;
    for (let j = 1; j <= lookback; j++) {
      if (candles[i].high <= candles[i - j].high || candles[i].high <= candles[i + j].high) isHigh = false;
      if (candles[i].low >= candles[i - j].low || candles[i].low >= candles[i + j].low) isLow = false;
    }
    if (isHigh) highs.push({ index: i, price: candles[i].high });
    if (isLow) lows.push({ index: i, price: candles[i].low });
  }
  return { highs, lows };
}

function analyzeMarket(candles, macroRisk, htfTrend, edgeMap = {}) {
  const indicators = { ema20: calculateEMA(candles, 20), ema50: calculateEMA(candles, 50), ema200: calculateEMA(candles, 200), rsi: calculateRSI(candles, 14) };
  const swings = detectSwings(candles, 3);
  let trend = 'RANGE';
  let lastSwingLow = swings.lows.length > 0 ? swings.lows[swings.lows.length - 1].price : null;
  let lastSwingHigh = swings.highs.length > 0 ? swings.highs[swings.highs.length - 1].price : null;
  let bos = null;

  if (swings.highs.length >= 2 && swings.lows.length >= 2) {
    if (swings.highs[swings.highs.length - 1].price > swings.highs[swings.highs.length - 2].price && swings.lows[swings.lows.length - 1].price > swings.lows[swings.lows.length - 2].price) trend = 'BULLISH';
    else if (swings.highs[swings.highs.length - 1].price < swings.highs[swings.highs.length - 2].price && swings.lows[swings.lows.length - 1].price < swings.lows[swings.lows.length - 2].price) trend = 'BEARISH';
    const currentClose = candles[candles.length - 1].close;
    if (currentClose > swings.highs[swings.highs.length - 2].price) bos = 'BULLISH_BOS';
    else if (currentClose < swings.lows[swings.lows.length - 2].price) bos = 'BEARISH_BOS';
  }

  let score = 0, bias = 'NEUTRAL';
  const reasons = [];
  let tradeDecision = 'WAIT';
  let currentSetupType = null;

  if (trend === 'BULLISH') { score += 25; bias = 'BULLISH'; reasons.push('✓ Market Structure: Bullish HH/HL'); currentSetupType = indicators.rsi > 50 ? 'Bullish Continuation' : 'Bullish Pullback'; }
  else if (trend === 'BEARISH') { score += 25; bias = 'BEARISH'; reasons.push('✓ Market Structure: Bearish LH/LL'); currentSetupType = indicators.rsi < 50 ? 'Bearish Continuation' : 'Bearish Pullback'; }

  if (indicators.ema20 && indicators.ema50 && indicators.ema200) {
    const lastClose = candles[candles.length - 1].close;
    if (bias === 'BULLISH' && indicators.ema20 > indicators.ema50 && lastClose > indicators.ema200) {
      score += 15; reasons.push('✓ Trend: EMA alignment bullish');
    } else if (bias === 'BEARISH' && indicators.ema20 < indicators.ema50 && lastClose < indicators.ema200) {
      score += 15; reasons.push('✓ Trend: EMA alignment bearish');
    } else if (bias === 'NEUTRAL') {
    } else {
      score -= 5; reasons.push('⚠ Trend: EMA misaligned with bias');
    }
  }

  if (indicators.rsi !== null) {
    if (bias === 'BULLISH' && indicators.rsi > 50 && indicators.rsi < 70) {
      score += 10; reasons.push(`✓ Momentum: RSI bullish confirmation (${indicators.rsi})`);
    } else if (bias === 'BEARISH' && indicators.rsi < 50 && indicators.rsi > 30) {
      score += 10; reasons.push(`✓ Momentum: RSI bearish confirmation (${indicators.rsi})`);
    } else if (bias === 'NEUTRAL') {
    } else {
      score -= 5; reasons.push(`⚠ Momentum: RSI conflicts with bias (${indicators.rsi})`);
    }
  }

  if (bias === htfTrend && bias !== 'NEUTRAL') {
    score += 20; reasons.push(`✓ MTF: 4H Trend Aligned (${htfTrend})`);
  } else if (bias !== 'NEUTRAL' && htfTrend !== 'NEUTRAL') {
    score -= 10; reasons.push(`⚠ MTF: 4H Trend Conflicts (${htfTrend})`);
  }

  if (bos === 'BULLISH_BOS' && bias === 'BULLISH') reasons.push('✓ Price Action: Bullish BOS');
  if (bos === 'BEARISH_BOS' && bias === 'BEARISH') reasons.push('✓ Price Action: Bearish BOS');

  if (currentSetupType && edgeMap[currentSetupType] !== undefined) {
    const histWR = edgeMap[currentSetupType];
    if (histWR < 50) {
      score = 0; tradeDecision = 'WAIT (EDGE FILTER)';
      reasons.unshift(`⚠ EDGE FILTER: ${currentSetupType} historical WR is only ${histWR.toFixed(0)}%`);
    } else if (histWR > 65) {
      score += 10; reasons.unshift(`✓ EDGE FILTER: ${currentSetupType} historical edge is ${histWR.toFixed(0)}%`);
    }
  }

  if (macroRisk.isLocked) { score = 0; tradeDecision = 'WAIT (NEWS LOCK)'; }
  else if (macroRisk.status === 'UNAVAILABLE') { reasons.unshift('• NEWS: Economic data unavailable for historical sync'); }
  
  if (score >= 65 && bias === htfTrend && tradeDecision !== 'WAIT (EDGE FILTER)') { tradeDecision = 'TRADE'; }

  score = Math.max(0, Math.min(100, score));
  return { indicators, structure: { trend, bos, lastSwingLow, lastSwingHigh }, score, bias, reasons, tradeDecision, htfTrend, currentSetupType };
}

// ==========================================
// 3. TRAIN/OOS BACKTESTER
// ==========================================
function runTrainOosBacktest(candles, config) {
  const minStart = 200;
  if (candles.length < minStart + 100) return { train: null, oos: null };
  const trainEnd = Math.floor(candles.length * 0.6);
  const oosStart = Math.floor(candles.length * 0.8);
  const actualTrainEnd = Math.max(trainEnd, minStart);
  const actualOosStart = Math.max(oosStart, minStart + 1);

  const trainStats = runBacktestChunk(candles, minStart, actualTrainEnd, config, {});
  const oosStats = runBacktestChunk(candles, actualOosStart, candles.length, config, trainStats.edgeMap);
  
  return { train: trainStats, oos: oosStats };
}

function runBacktestChunk(candles, start, end, config, edgeMap) {
  let stats = { LONG: 0, SHORT: 0, WINS_LONG: 0, WINS_SHORT: 0, AMBIGUOUS: 0 };
  let grossProfit = 0, grossLoss = 0;
  let equity = 0, peakEquity = 0, maxDrawdown = 0;
  let currentTrade = null;
  const setupStats = {};
  const TX_COST = 0.0005; // realistic: includes spread + commission approximation

  for (let i = start; i < end; i++) {
    const c = candles[i];
    if (currentTrade) {
      let exit = false, result = 'LOSS', slHit = false, tpHit = false;
      
      if (currentTrade.dir === 'LONG') {
        if (c.low <= currentTrade.sl) slHit = true;
        if (c.high >= currentTrade.tp) tpHit = true;
      } else {
        if (c.high >= currentTrade.sl) slHit = true;
        if (c.low <= currentTrade.tp) tpHit = true;
      }

      if (slHit && tpHit) {
        result = 'AMBIGUOUS'; exit = true; stats.AMBIGUOUS++;
      } else if (slHit) { result = 'LOSS'; exit = true; }
      else if (tpHit) { result = 'WIN'; exit = true; }

      if (exit) {
        if (result === 'WIN') {
          if (currentTrade.dir === 'LONG') stats.WINS_LONG++; else stats.WINS_SHORT++;
          let rr = config.rr - TX_COST; grossProfit += rr; equity += rr;
        } else if (result === 'LOSS') {
          let rr = -1 - TX_COST; grossLoss += (1 + TX_COST); equity += rr;
        }
        if (equity > peakEquity) peakEquity = equity;
        const dd = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0;
        if (dd > maxDrawdown) maxDrawdown = dd;

        if (currentTrade.setupType) {
          if (!setupStats[currentTrade.setupType]) setupStats[currentTrade.setupType] = { trades: 0, wins: 0 };
          setupStats[currentTrade.setupType].trades++;
          if (result === 'WIN') setupStats[currentTrade.setupType].wins++;
        }
        currentTrade = null;
      }
    }

    if (!currentTrade && i < end - 1) {
      const slice1H = candles.slice(0, i + 1);
      const slice4H = groupCandles(slice1H);
      const analysis4H = analyzeMarket(slice4H, { isLocked: false, status: 'UNAVAILABLE' }, 'RANGE', {});
      const htfTrend = analysis4H.bias;
      
      const analysis = analyzeMarket(slice1H, { isLocked: false, status: 'UNAVAILABLE' }, htfTrend, edgeMap);
      
      if (analysis.score >= config.threshold) {
        const entry = c.close;
        if (analysis.bias === 'BULLISH' && analysis.structure.lastSwingLow) {
          const sl = analysis.structure.lastSwingLow;
          const tp = entry + ((entry - sl) * config.rr);
          stats.LONG++;
          currentTrade = { dir: 'LONG', entry, sl, tp, setupType: analysis.currentSetupType };
        } else if (analysis.bias === 'BEARISH' && analysis.structure.lastSwingHigh) {
          const sl = analysis.structure.lastSwingHigh;
          const tp = entry - ((sl - entry) * config.rr);
          stats.SHORT++;
          currentTrade = { dir: 'SHORT', entry, sl, tp, setupType: analysis.currentSetupType };
        }
      }
    }
  }
  
  const edgeMapResult = {};
  Object.keys(setupStats).forEach(name => { edgeMapResult[name] = (setupStats[name].wins / setupStats[name].trades) * 100; });
  
  const totalTrades = stats.LONG + stats.SHORT + stats.AMBIGUOUS;
  const totalWins = stats.WINS_LONG + stats.WINS_SHORT;
  const winRate = totalTrades > 0 ? (totalWins / totalTrades) * 100 : 0;
  const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? Infinity : 0;
  
  return { totalTrades, winRate, profitFactor, edgeMap: edgeMapResult, stats, maxDrawdown, totalWins };
}

// ==========================================
// 4. SUPABASE & UI
// ==========================================
async function saveSignalToCloud(symbol, analysis) {
  if (!supabase) return;
  try {
    await supabase.from('signals').insert([{ symbol, bias: analysis.bias, score: analysis.score, decision: analysis.tradeDecision, reasons: analysis.reasons.join(' | ') }]);
  } catch (e) {
    console.error('Supabase save error:', e);
  }
}

async function fetchCloudHistory(symbol) {
  if (!supabase) return [];
  try {
    const { data, error } = await supabase.from('signals').select('*').eq('symbol', symbol).order('created_at', { ascending: false }).limit(3);
    if (error) throw error;
    return data || [];
  } catch (e) {
    console.error('Supabase fetch error:', e);
    return [];
  }
}

function renderRealChart(candles) {
  try {
    const chartDiv = document.getElementById('chart-container');
    chartDiv.innerHTML = '<div id="tv-chart" style="width:100%;height:450px"></div>';
    const chart = LightweightCharts.createChart(document.getElementById('tv-chart'), {
      layout: { background: { color: '#0f172a' }, textColor: '#94a3b8' },
      grid: { vertLines: { color: '#1e293b' }, horzLines: { color: '#1e293b' } },
      timeScale: { timeVisible: true, secondsVisible: false }
    });
    const candleSeries = chart.addCandlestickSeries({ upColor: '#34d399', downColor: '#f87171', borderVisible: false, wickUpColor: '#34d399', wickDownColor: '#f87171' });
    candleSeries.setData(candles);
    chart.timeScale().fitContent();
  } catch (e) {
    console.error('Chart rendering error:', e);
  }
}

// ==========================================
// 5. ML CLASSIFICATION MODULE (walk‑forward)
// ==========================================
class StandardScaler {
  constructor() { this.mean = []; this.std = []; }
  fit(data) {
    const n = data[0].length;
    this.mean = new Array(n).fill(0);
    this.std = new Array(n).fill(0);
    for (let row of data) for (let i = 0; i < n; i++) this.mean[i] += row[i];
    for (let i = 0; i < n; i++) this.mean[i] /= data.length;
    for (let row of data) for (let i = 0; i < n; i++) this.std[i] += (row[i] - this.mean[i]) ** 2;
    for (let i = 0; i < n; i++) { this.std[i] = Math.sqrt(this.std[i] / data.length) || 1e-8; }
  }
  transform(data) { return data.map(row => row.map((v, i) => (v - this.mean[i]) / this.std[i])); }
  fitTransform(data) { this.fit(data); return this.transform(data); }
}

class LogisticRegression {
  constructor(lr = 0.1, epochs = 200) { this.lr = lr; this.epochs = epochs; this.weights = null; this.bias = 0; }
  sigmoid(z) { return 1 / (1 + Math.exp(-z)); }
  fit(X, y) {
    const n = X.length, d = X[0].length;
    this.weights = new Array(d).fill(0);
    for (let epoch = 0; epoch < this.epochs; epoch++) {
      let dw = new Array(d).fill(0), db = 0;
      for (let i = 0; i < n; i++) {
        const z = this.weights.reduce((s, w, j) => s + w * X[i][j], 0) + this.bias;
        const pred = this.sigmoid(z);
        const err = pred - y[i];
        for (let j = 0; j < d; j++) dw[j] += err * X[i][j];
        db += err;
      }
      for (let j = 0; j < d; j++) this.weights[j] -= this.lr * dw[j] / n;
      this.bias -= this.lr * db / n;
    }
  }
  predictProba(X) { return X.map(row => this.sigmoid(this.weights.reduce((s, w, j) => s + w * row[j], 0) + this.bias)); }
}

function extractMLFeatures(candles, htfTrend = 'NEUTRAL') {
  const closes = candles.map(c => c.close);
  const ema20 = calculateEMA(candles, 20) || closes[closes.length - 1];
  const ema50 = calculateEMA(candles, 50) || ema20;
  const ema200 = calculateEMA(candles, 200) || ema50;
  const rsi = calculateRSI(candles, 14) || 50;
  const current = closes[closes.length - 1];
  const prev = closes[Math.max(0, closes.length - 6)];
  const atr = calculateATR(candles, 14) || current * 0.01;
  const swings = detectSwings(candles, 3);
  let structureTrend = 0;
  if (swings.highs.length >= 2 && swings.lows.length >= 2) {
    if (swings.highs[swings.highs.length - 1].price > swings.highs[swings.highs.length - 2].price && swings.lows[swings.lows.length - 1].price > swings.lows[swings.lows.length - 2].price) structureTrend = 1;
    else if (swings.highs[swings.highs.length - 1].price < swings.highs[swings.highs.length - 2].price && swings.lows[swings.lows.length - 1].price < swings.lows[swings.lows.length - 2].price) structureTrend = -1;
  }
  const htfNum = htfTrend === 'BULLISH' ? 1 : htfTrend === 'BEARISH' ? -1 : 0;
  return [
    ema20 > ema50 ? 1 : -1,
    current > ema200 ? 1 : -1,
    rsi / 100,
    (current - prev) / current,
    atr / current,
    structureTrend,
    htfNum
  ];
}

function generateMLDataset(candles, horizon = 12, threshold = 0.01) {
  const X = [], y = [];
  for (let i = 200; i < candles.length - horizon; i++) {
    const slice = candles.slice(0, i + 1);
    const slice4H = groupCandles(slice);
    const analysis4H = analyzeMarket(slice4H, { isLocked: false, status: 'UNAVAILABLE' }, 'RANGE', {});
    const htfTrend = analysis4H.bias;
    const feats = extractMLFeatures(slice, htfTrend);
    const entry = slice[slice.length - 1].close;
    let label = null;
    for (let j = i + 1; j <= i + horizon; j++) {
      const high = candles[j].high, low = candles[j].low;
      if (low <= entry * (1 - threshold)) { label = 0; break; }
      if (high >= entry * (1 + threshold)) { label = 1; break; }
    }
    if (label !== null) { X.push(feats); y.push(label); }
  }
  return { X, y };
}

function walkForwardML(candles, trainSize = 300, testSize = 100) {
  if (candles.length < trainSize + testSize) return null;
  let correct = 0, total = 0;
  const scaler = new StandardScaler();
  const model = new LogisticRegression();
  let start = 0;
  while (start + trainSize + testSize <= candles.length) {
    const trainCandles = candles.slice(start, start + trainSize);
    const testCandles = candles.slice(start + trainSize, start + trainSize + testSize);
    const trainData = generateMLDataset(trainCandles);
    const testData = generateMLDataset(testCandles);
    if (trainData.X.length < 50 || testData.X.length < 10) { start += testSize; continue; }
    const X_train = scaler.fitTransform(trainData.X);
    const X_test = scaler.transform(testData.X);
    model.fit(X_train, trainData.y);
    const preds = model.predictProba(X_test);
    for (let i = 0; i < preds.length; i++) {
      const predClass = preds[i] >= 0.5 ? 1 : 0;
      if (predClass === testData.y[i]) correct++;
      total++;
    }
    start += testSize;
  }
  const accuracy = total > 0 ? (correct / total) * 100 : 0;
  return { accuracy, total };
}

// ==========================================
// 6. ECONOMIC CALENDAR (STATIC ONLY)
// ==========================================
const STATIC_ECONOMIC_EVENTS = [
  { title: 'US Non-Farm Payrolls', currency: 'USD', impact: 'High', offsetMs: 5 * 3600 * 1000, forecast: '180K', previous: '175K' },
  { title: 'US CPI (YoY)', currency: 'USD', impact: 'High', offsetMs: 9 * 3600 * 1000, forecast: '3.2%', previous: '3.3%' },
  { title: 'FOMC Interest Rate Decision', currency: 'USD', impact: 'High', offsetMs: 24 * 3600 * 1000, forecast: '5.50%', previous: '5.50%' },
  { title: 'Eurozone GDP (QoQ)', currency: 'EUR', impact: 'Medium', offsetMs: 30 * 3600 * 1000, forecast: '0.2%', previous: '0.1%' },
  { title: 'UK Retail Sales (MoM)', currency: 'GBP', impact: 'Medium', offsetMs: 48 * 3600 * 1000, forecast: '0.4%', previous: '-0.2%' }
];

function fetchEconomicCalendar() {
  const now = Date.now();
  economicEvents = STATIC_ECONOMIC_EVENTS.map(ev => ({
    title: ev.title,
    currency: ev.currency,
    impact: ev.impact,
    date: new Date(now + ev.offsetMs),
    forecast: ev.forecast,
    previous: ev.previous
  })).sort((a, b) => a.date - b.date);
}

function renderEconomicCalendar(assetCurrency) {
  const filtered = economicEvents.filter(ev => ev.currency === assetCurrency || ev.impact === 'High');
  return filtered.map(ev => {
    const hoursLeft = Math.max(0, (ev.date - Date.now()) / (3600 * 1000));
    const impactColor = ev.impact === 'High' ? 'text-red-400' : ev.impact === 'Medium' ? 'text-amber-400' : 'text-emerald-400';
    return `
      <div class="flex items-center justify-between border-b border-slate-800 pb-2 mb-2 text-xs">
        <div>
          <span class="font-semibold text-slate-200">${ev.title}</span>
          <span class="ml-2 text-slate-500">${ev.currency}</span>
        </div>
        <div class="flex items-center gap-3">
          <span class="text-slate-400">${ev.forecast} / ${ev.previous}</span>
          <span class="${impactColor} font-bold">${ev.impact}</span>
          <span class="text-slate-500">${hoursLeft.toFixed(1)}h</span>
        </div>
      </div>
    `;
  }).join('');
}

// ==========================================
// 7. PAPER TRADING ENGINE
// ==========================================
function loadPaperAccount() {
  try {
    const stored = localStorage.getItem('paperAccount');
    if (stored) {
      const parsed = JSON.parse(stored);
      if (parsed && typeof parsed.balance === 'number' && Array.isArray(parsed.positions) && Array.isArray(parsed.closedTrades)) {
        return parsed;
      }
    }
  } catch (e) {
    console.error('Invalid paper account data, resetting');
  }
  return { balance: 10000, positions: [], closedTrades: [] };
}

let paperAccount = loadPaperAccount();

function savePaperAccount() { localStorage.setItem('paperAccount', JSON.stringify(paperAccount)); }

function getVolatility(candles) {
  const atr = calculateATR(candles, 14);
  if (!atr) return 0.01;
  return atr / candles[candles.length - 1].close;
}

function getDynamicSpread(assetKey, volatility) {
  const base = ASSETS[assetKey].baseSpread || 0.0002;
  return base + volatility * 0.2;
}

function getSlippage(assetKey, orderSize, volatility) {
  const base = 0.00005;
  return base + orderSize * 0.000001 + volatility * 0.1;
}

function executeMarketOrder(assetKey, direction, size, sl, tp) {
  const config = ASSETS[assetKey];
  const candles = globalMarketData[assetKey];
  if (!candles || candles.length === 0) {
    console.error('No market data for order execution');
    return;
  }
  const currentPrice = candles[candles.length - 1].close;
  const volatility = getVolatility(candles);
  const spread = getDynamicSpread(assetKey, volatility);
  const slippage = getSlippage(assetKey, size, volatility);
  const execPrice = direction === 'BUY'
    ? currentPrice * (1 + spread / 2 + slippage)
    : currentPrice * (1 - spread / 2 - slippage);
  
  const position = {
    asset: assetKey,
    direction,
    size,
    entry: execPrice,
    sl,
    tp,
    openTime: Date.now()
  };
  paperAccount.positions.push(position);
  savePaperAccount();
  updatePaperPositions(currentPrice);
  if (currentAsset === assetKey) initApp(assetKey);
}

function closePosition(index, exitPrice) {
  const pos = paperAccount.positions[index];
  if (!pos) return;
  const config = ASSETS[pos.asset];
  const dir = pos.direction === 'BUY' ? 1 : -1;
  const pnl = dir * (exitPrice - pos.entry) * pos.size * config.contractSize;
  paperAccount.balance += pnl;
  paperAccount.closedTrades.push({
    ...pos,
    closePrice: exitPrice,
    pnl,
    closeTime: Date.now()
  });
  paperAccount.positions.splice(index, 1);
  savePaperAccount();
}

function updatePaperPositions(currentPrice) {
  for (let i = paperAccount.positions.length - 1; i >= 0; i--) {
    const pos = paperAccount.positions[i];
    if (pos.asset !== currentAsset) continue;
    const config = ASSETS[pos.asset];
    const dir = pos.direction === 'BUY' ? 1 : -1;
    const pnl = dir * (currentPrice - pos.entry) * pos.size * config.contractSize;
    if (pos.direction === 'BUY' && currentPrice <= pos.sl) {
      closePosition(i, pos.sl);
    } else if (pos.direction === 'SELL' && currentPrice >= pos.sl) {
      closePosition(i, pos.sl);
    } else if (pos.direction === 'BUY' && currentPrice >= pos.tp) {
      closePosition(i, pos.tp);
    } else if (pos.direction === 'SELL' && currentPrice <= pos.tp) {
      closePosition(i, pos.tp);
    }
  }
  savePaperAccount();
}

function renderPaperTradingPanel(assetKey, analysis) {
  const candles = globalMarketData[assetKey];
  if (!candles) return '';
  const currentPrice = candles[candles.length - 1].close;
  const config = ASSETS[assetKey];
  const positions = paperAccount.positions.filter(p => p.asset === assetKey);
  const closed = paperAccount.closedTrades.filter(t => t.asset === assetKey).slice(-5).reverse();
  
  const positionsHtml = positions.length > 0 ? positions.map((p, idx) => {
    const dir = p.direction === 'BUY' ? 'text-emerald-400' : 'text-red-400';
    const pnl = (p.direction === 'BUY' ? 1 : -1) * (currentPrice - p.entry) * p.size * config.contractSize;
    const pnlClass = pnl >= 0 ? 'text-emerald-400' : 'text-red-400';
    return `
      <div class="bg-slate-900/50 rounded p-2 mb-2 text-xs">
        <div class="flex justify-between">
          <span class="${dir} font-bold">${p.direction} ${p.size} lots</span>
          <span class="text-slate-400">Entry: ${p.entry.toFixed(4)}</span>
        </div>
        <div class="flex justify-between mt-1">
          <span class="text-slate-500">SL: ${p.sl.toFixed(4)}</span>
          <span class="text-slate-500">TP: ${p.tp.toFixed(4)}</span>
        </div>
        <div class="flex justify-between mt-1">
          <span class="text-slate-500">Current: ${currentPrice.toFixed(4)}</span>
          <span class="${pnlClass} font-semibold">${pnl.toFixed(2)} USD</span>
        </div>
      </div>
    `;
  }).join('') : '<p class="text-slate-500 text-xs">No open positions</p>';

  const closedHtml = closed.length > 0 ? closed.map(t => {
    const pnlClass = t.pnl >= 0 ? 'text-emerald-400' : 'text-red-400';
    return `
      <div class="flex justify-between text-xs border-b border-slate-800 py-1">
        <span class="text-slate-300">${t.direction} ${t.size} @ ${t.entry.toFixed(4)} → ${t.closePrice.toFixed(4)}</span>
        <span class="${pnlClass}">${t.pnl.toFixed(2)}</span>
      </div>
    `;
  }).join('') : '<p class="text-slate-500 text-xs">No closed trades yet</p>';

  return `
    <div class="bg-slate-800/50 border border-slate-700 rounded-lg p-4 flex flex-col h-full min-h-[350px]">
      <h2 class="text-sm font-semibold text-slate-300 mb-3">PAPER TRADING TERMINAL</h2>
      <div class="text-xs text-slate-400 mb-2">Balance: <span class="text-white font-bold">$${paperAccount.balance.toFixed(2)}</span></div>
      
      <div class="bg-slate-900/50 rounded p-3 mb-4">
        <div class="flex gap-2 mb-2">
          <button onclick="window.executePaperOrder('${assetKey}','BUY')" class="flex-1 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold py-1 rounded">BUY</button>
          <button onclick="window.executePaperOrder('${assetKey}','SELL')" class="flex-1 bg-red-600 hover:bg-red-500 text-white text-sm font-bold py-1 rounded">SELL</button>
        </div>
        <div class="flex items-center gap-2 text-xs">
          <label class="text-slate-400">Size (lots):</label>
          <input id="order-size" type="number" step="0.01" value="0.1" class="bg-slate-800 border border-slate-600 rounded px-2 py-1 w-20 text-white">
        </div>
        <div class="text-xs text-slate-500 mt-1">SL/TP auto-filled from analysis</div>
      </div>

      <div class="mb-2">
        <h3 class="text-xs font-semibold text-slate-400 mb-1">OPEN POSITIONS</h3>
        ${positionsHtml}
      </div>

      <div>
        <h3 class="text-xs font-semibold text-slate-400 mb-1">RECENT CLOSED</h3>
        ${closedHtml}
      </div>
    </div>
  `;
}

window.executePaperOrder = function(assetKey, direction) {
  const sizeInput = document.getElementById('order-size');
  const size = sizeInput ? parseFloat(sizeInput.value) || 0.1 : 0.1;
  const analysis = window._currentAnalysis;
  if (!analysis) {
    console.error('No analysis available for order');
    return;
  }
  const candles = globalMarketData[assetKey];
  if (!candles || candles.length === 0) return;
  const entryPrice = candles[candles.length - 1].close;
  let sl, tp;
  if (direction === 'BUY') {
    sl = analysis.structure.lastSwingLow;
    if (!sl) sl = entryPrice * 0.99;
    tp = entryPrice + (entryPrice - sl) * 2;
  } else {
    sl = analysis.structure.lastSwingHigh;
    if (!sl) sl = entryPrice * 1.01;
    tp = entryPrice - (sl - entryPrice) * 2;
  }
  executeMarketOrder(assetKey, direction, size, sl, tp);
};

// ==========================================
// 8. MAIN APP RENDER
// ==========================================
async function loadAllAssets() {
  const appContainer = document.getElementById('app-container');
  appContainer.innerHTML = `<div class="col-span-4 text-center py-20 text-slate-500">Initializing Matrix... Fetching live data for all assets...</div>`;
  
  // Static economic calendar (no API call)
  fetchEconomicCalendar();
  
  for (const [key, val] of Object.entries(ASSETS)) {
    const data = await fetchRealData(val.binanceSymbol);
    if (data) globalMarketData[key] = data;
    else globalMarketData[key] = null;
  }
  
  await renderMatrix();
  await initApp(currentAsset);
}

async function renderMatrix() {
  let matrixHTML = '';
  for (const [key, val] of Object.entries(ASSETS)) {
    const candles1H = globalMarketData[key];
    if (!candles1H) {
      matrixHTML += `<div class="bg-slate-800/50 border border-red-700 rounded-lg p-3 flex flex-col items-center w-full"><span class="text-sm font-bold text-red-400">${key}</span><span class="text-xs text-red-500">DATA ERROR</span></div>`;
      continue;
    }
    const candles4H = groupCandles(candles1H);
    const analysis4H = analyzeMarket(candles4H, { isLocked: false, status: 'UNAVAILABLE' }, 'RANGE', {});
    const quickAnalysis = analyzeMarket(candles1H, { isLocked: false, status: 'UNAVAILABLE' }, analysis4H.bias, {});
    
    const biasColor = quickAnalysis.bias === 'BULLISH' ? 'text-emerald-400' : quickAnalysis.bias === 'BEARISH' ? 'text-red-400' : 'text-slate-400';
    matrixHTML += `
      <button onclick="initApp('${key}')" class="bg-slate-800/50 border border-slate-700 rounded-lg p-3 flex flex-col items-center hover:border-blue-500 transition-colors w-full ${currentAsset === key ? 'border-blue-500' : ''}">
        <span class="text-sm font-bold text-slate-300">${key}</span>
        <span class="text-xl font-bold ${biasColor}">${quickAnalysis.bias}</span>
        <span class="text-lg font-bold text-white">${quickAnalysis.score}<span class="text-xs text-slate-500">/100</span></span>
      </button>
    `;
  }
  document.getElementById('asset-matrix').innerHTML = matrixHTML;
}

async function initApp(assetKey) {
  currentAsset = assetKey;
  const appContainer = document.getElementById('app-container');
  appContainer.innerHTML = `<div class="col-span-4 text-center py-20 text-slate-500">Loading detailed analysis for ${assetKey}...</div>`;
  await renderMatrix();

  const candles1H = globalMarketData[assetKey];
  
  if (!candles1H) {
    appContainer.innerHTML = `<div class="col-span-4 bg-red-900/20 border border-red-700 rounded-lg p-6 text-center text-red-400">DATA UNAVAILABLE FOR ${assetKey}. Cannot run analysis or backtest.</div>`;
    return;
  }

  const candles4H = groupCandles(candles1H);
  const analysis4H = analyzeMarket(candles4H, { isLocked: false, status: 'UNAVAILABLE' }, 'RANGE', {});
  const htfTrend = analysis4H.bias;

  // Run Train/OOS Backtest
  const backtestResults = runTrainOosBacktest(candles1H, { threshold: 65, rr: 2 });
  const oosStats = backtestResults.oos;
  
  // Train ML model with walk‑forward validation
  const mlResult = walkForwardML(candles1H);
  let mlScore = null;
  let mlAccuracy = 0;
  if (mlResult) {
    mlAccuracy = mlResult.accuracy;
    // Train final model on all available data for current prediction
    const allData = generateMLDataset(candles1H);
    if (allData.X.length > 50) {
      const scaler = new StandardScaler();
      const X = scaler.fitTransform(allData.X);
      const model = new LogisticRegression();
      model.fit(X, allData.y);
      const feat = extractMLFeatures(candles1H, htfTrend);
      const scaled = scaler.transform([feat]);
      const mlProb = model.predictProba(scaled)[0];
      mlScore = Math.round(mlProb * 100);
    }
  }

  // Static analysis for reasons and structure
  const macroRisk = { isLocked: false, status: 'UNAVAILABLE' };
  const analysis = analyzeMarket(candles1H, macroRisk, htfTrend, backtestResults.train?.edgeMap || {});

  // Integrate ML score as primary decision driver
  if (mlScore !== null) {
    analysis.mlScore = mlScore;
    analysis.mlAccuracy = mlAccuracy;
    analysis.score = mlScore;
    if (mlScore >= 65 && analysis.bias === htfTrend && analysis.tradeDecision !== 'WAIT (EDGE FILTER)') {
      analysis.tradeDecision = 'TRADE';
    } else if (mlScore < 50) {
      analysis.tradeDecision = 'WAIT';
    }
  }

  window._currentAnalysis = analysis; // store for paper trading
  await saveSignalToCloud(assetKey, analysis);
  const cloudHistory = await fetchCloudHistory(assetKey);

  const currentPrice = candles1H[candles1H.length-1].close;
  const instConfig = ASSETS[assetKey];
  
  // Position Sizing (correct stop loss for bias)
  const accountBalance = 10000;
  const riskPercent = 1;
  const riskAmount = accountBalance * (riskPercent / 100);
  const entryPrice = currentPrice;
  let stopLoss;
  if (analysis.bias === 'BULLISH') {
    stopLoss = analysis.structure.lastSwingLow || (entryPrice * 0.99);
  } else if (analysis.bias === 'BEARISH') {
    stopLoss = analysis.structure.lastSwingHigh || (entryPrice * 1.01);
  } else {
    stopLoss = entryPrice * 0.99;
  }
  const slDistance = Math.abs(entryPrice - stopLoss);
  const positionSizeLots = slDistance > 0 ? (riskAmount / (slDistance * instConfig.contractSize)) : 'N/A';

  // Update paper positions based on latest price
  updatePaperPositions(currentPrice);

  appContainer.innerHTML = `
    <div class="col-span-1 lg:col-span-4 grid grid-cols-1 md:grid-cols-4 gap-4">
      <div class="bg-slate-800/50 border border-slate-700 rounded-lg p-4">
        <span class="text-sm font-semibold text-slate-300">${assetKey}</span>
        <div class="text-2xl font-bold text-white">${currentPrice.toFixed(instConfig.pipSize === 0.01 ? 2 : 4)}</div>
        <div class="text-xs text-emerald-400">● ${dataStatus}</div>
      </div>
      <div class="bg-slate-800/50 border border-slate-700 rounded-lg p-4 flex flex-col justify-center">
         <span class="text-xs text-slate-500 mb-1">ML SETUP SCORE</span>
         <div class="text-3xl font-bold text-white">${analysis.score}<span class="text-sm text-slate-500">/100</span></div>
         ${mlScore !== null ? `<span class="text-xs text-slate-400">Accuracy: ${mlAccuracy.toFixed(1)}%</span>` : ''}
      </div>
      <div class="bg-slate-800/50 border border-slate-700 rounded-lg p-4 flex flex-col justify-center">
         <span class="text-xs text-slate-500 mb-1">RISK ENGINE</span>
         <div class="text-xl font-bold ${analysis.tradeDecision === 'TRADE' ? 'text-emerald-400' : 'text-amber-400'}">${analysis.tradeDecision}</div>
      </div>
      <div class="bg-slate-800/50 border border-slate-700 rounded-lg p-4 flex flex-col justify-center">
         <span class="text-xs text-slate-500 mb-1">OOS WIN RATE</span>
         <div class="text-xl font-bold text-emerald-400">${oosStats ? oosStats.winRate.toFixed(1) + '%' : 'N/A'} <span class="text-xs text-slate-400">(${oosStats ? oosStats.totalTrades : 0})</span></div>
      </div>
    </div>

    <div class="col-span-1 lg:col-span-3 row-span-2 bg-slate-800/50 border border-slate-700 rounded-lg p-2 min-h-[450px]">
      <div id="chart-container" class="w-full h-full"></div>
    </div>
    
    <div class="col-span-1 lg:col-span-1 row-span-2 bg-slate-800/50 border border-slate-700 rounded-lg p-4 flex flex-col h-full min-h-[450px] overflow-y-auto">
      <h2 class="text-sm font-semibold text-slate-300 mb-4">STATISTICAL EXPLANATION LAYER</h2>
      <div class="text-lg font-bold ${analysis.bias === 'BULLISH' ? 'text-emerald-400' : analysis.bias === 'BEARISH' ? 'text-red-400' : 'text-slate-400'} mb-4">${analysis.bias} (${analysis.score}/100)</div>
      
      <div class="bg-slate-900/50 rounded p-3 text-xs space-y-2 mb-4">
        ${analysis.reasons.map(r => `<p class="text-slate-300">${r}</p>`).join('')}
      </div>
      
      <div class="mt-4 pt-4 border-t border-slate-700">
        <h3 class="text-xs font-semibold text-slate-300 mb-2">RISK / POSITION CALCULATOR</h3>
        <div class="text-xs space-y-1 text-slate-400">
          <div>Account: $${accountBalance.toFixed(2)}</div>
          <div>Risk (1%): $${riskAmount.toFixed(2)}</div>
          <div>Entry: ${entryPrice.toFixed(4)}</div>
          <div>Stop Loss: ${stopLoss.toFixed(4)}</div>
          <div>Contract Size: ${instConfig.contractSize}</div>
          <div class="font-bold text-white text-sm mt-2">Theoretical Position Size: ${positionSizeLots} Lots</div>
        </div>
      </div>
    </div>

    <div class="col-span-1 lg:col-span-2 bg-slate-800/50 border border-slate-700 rounded-lg p-4 flex flex-col h-full min-h-[300px]">
      <h2 class="text-sm font-semibold text-slate-300 mb-4">TRAIN/OOS BACKTEST RESULTS</h2>
      ${backtestResults.train && backtestResults.oos ? `
      <div class="grid grid-cols-2 gap-4 text-xs">
        <div class="bg-slate-900/50 p-3 rounded">
          <h3 class="text-slate-400 mb-2">TRAINING (In-Sample)</h3>
          <div class="flex justify-between mb-1"><span class="text-slate-400">Total Trades:</span> <span class="text-white">${backtestResults.train.totalTrades}</span></div>
          <div class="flex justify-between mb-1"><span class="text-slate-400">Win Rate:</span> <span class="text-emerald-400">${backtestResults.train.winRate.toFixed(1)}%</span></div>
          <div class="flex justify-between mb-1"><span class="text-slate-400">Profit Factor:</span> <span class="text-white">${backtestResults.train.profitFactor.toFixed(2)}</span></div>
          <div class="flex justify-between"><span class="text-slate-400">Max DD:</span> <span class="text-red-400">${backtestResults.train.maxDrawdown.toFixed(1)}%</span></div>
        </div>
        <div class="bg-slate-900/50 p-3 rounded">
          <h3 class="text-slate-400 mb-2">OUT-OF-SAMPLE</h3>
          <div class="flex justify-between mb-1"><span class="text-slate-400">Total Trades:</span> <span class="text-white">${backtestResults.oos.totalTrades}</span></div>
          <div class="flex justify-between mb-1"><span class="text-slate-400">Win Rate:</span> <span class="text-emerald-400">${backtestResults.oos.winRate.toFixed(1)}%</span></div>
          <div class="flex justify-between mb-1"><span class="text-slate-400">Profit Factor:</span> <span class="text-white">${backtestResults.oos.profitFactor.toFixed(2)}</span></div>
          <div class="flex justify-between"><span class="text-slate-400">Max DD:</span> <span class="text-red-400">${backtestResults.oos.maxDrawdown.toFixed(1)}%</span></div>
        </div>
      </div>
      <div class="mt-4 text-xs text-slate-400">
        <div class="flex justify-between"><span>Long Trades:</span> <span>${backtestResults.oos.stats.LONG} (Wins: ${backtestResults.oos.stats.WINS_LONG})</span></div>
        <div class="flex justify-between"><span>Short Trades:</span> <span>${backtestResults.oos.stats.SHORT} (Wins: ${backtestResults.oos.stats.WINS_SHORT})</span></div>
        <div class="flex justify-between"><span>Ambiguous (SL+TP):</span> <span>${backtestResults.oos.stats.AMBIGUOUS}</span></div>
      </div>
      ` : '<p class="text-slate-400">Not enough data for reliable backtest.</p>'}
    </div>

    <div class="col-span-1 lg:col-span-2 bg-slate-800/50 border border-slate-700 rounded-lg p-4 flex flex-col h-full min-h-[300px]">
      <h2 class="text-sm font-semibold text-slate-300 mb-4">${assetKey} Cloud History</h2>
      <div class="space-y-2">
        ${cloudHistory.length > 0 ? cloudHistory.map(sig => `
          <div class="text-xs border-b border-slate-800 pb-2">
            <span class="text-slate-400">${new Date(sig.created_at).toLocaleTimeString()}</span> | 
            <span class="font-bold ${sig.bias === 'BULLISH' ? 'text-emerald-400' : 'text-red-400'}">${sig.bias}</span> | 
            Score: ${sig.score} | 
            <span class="text-amber-400">${sig.decision}</span>
          </div>
        `).join('') : '<span class="text-slate-500 text-xs">No history yet.</span>'}
      </div>
    </div>

    <div class="col-span-1 lg:col-span-2 bg-slate-800/50 border border-slate-700 rounded-lg p-4 flex flex-col h-full min-h-[300px]">
      <h2 class="text-sm font-semibold text-slate-300 mb-4">Market News (STATIC / DEMO)</h2>
      <div class="flex flex-col gap-4">${marketNews.map(news => `<a href="${news.url}" target="_blank" class="block border-b border-slate-800 pb-3 last:border-0 last:pb-0 hover:bg-slate-800/50 p-2 rounded"><p class="text-sm text-slate-200 hover:text-white">${news.title}</p><div class="flex gap-3 mt-1 text-xs text-slate-500"><span>${news.source}</span><span>•</span><span>${news.time}</span></div></a>`).join('')}</div>
    </div>

    <!-- Economic Calendar Panel -->
    <div class="col-span-1 lg:col-span-2 bg-slate-800/50 border border-slate-700 rounded-lg p-4 flex flex-col h-full min-h-[300px]">
      <h2 class="text-sm font-semibold text-slate-300 mb-4">ECONOMIC CALENDAR (STATIC DEMO)</h2>
      <div class="flex-1 overflow-y-auto">${renderEconomicCalendar(instConfig.currency)}</div>
    </div>

    <!-- Paper Trading Terminal Panel -->
    <div class="col-span-1 lg:col-span-2 bg-slate-800/50 border border-slate-700 rounded-lg p-4 flex flex-col h-full min-h-[300px]">
      ${renderPaperTradingPanel(assetKey, analysis)}
    </div>
  `;
  setTimeout(() => renderRealChart(candles1H), 100);
}

// Static market news (demo)
const marketNews = [
  { title: 'Gold prices firm as dollar softens ahead of Fed meeting', source: 'Reuters', time: '2h ago', url: 'https://www.reuters.com/markets/commodities/' },
  { title: 'Bitcoin breaks key resistance as ETF inflows surge', source: 'Bloomberg', time: '1h ago', url: 'https://www.bloomberg.com/markets/crypto' },
  { title: 'Euro stalls against dollar amid growth concerns', source: 'FXStreet', time: '3h ago', url: 'https://www.fxstreet.com/markets/currencies' }
];

// Clock
function updateClock() {
  const now = new Date();
  document.getElementById('clock').innerHTML = `${now.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })} <span class="ml-2 font-mono text-white">${now.toLocaleTimeString('en-US', { hour12: false })}</span>`;
}
setInterval(updateClock, 1000);
updateClock();

// Boot
loadAllAssets();