// ============================================
// server.js - Backend (Node.js + Express)
// ============================================
import express from "express";
import mongoose from "mongoose";
import cors from "cors";
import dotenv from "dotenv";
import { fileURLToPath } from 'url'
import multer from "multer";
import path from 'path'
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import bordyparser from 'body-parser'
import { S3Client, PutObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
 const __filename = fileURLToPath(import.meta.url)
 const __dirname = path.dirname(__filename)

dotenv.config();
const app = express();
app.use(cors());
app.use(express.json());
app.use(bordyparser.json());

app.use(express.static(path.join(__dirname, 'frontend')))

   app.use((req, res, next) => { 
    console.log(` ${req.method} ${req.url}`); 
    next(); 
  })

   app.get('/', (req, res) => {
     res.sendFile(path.join(__dirname, 'frontend', 'school.html')); 
  })


//mongoose.connect(process.env.MONGO_URI);


let isDBConnected = false;
let cached = { conn: null, promise: null };
async function connectDB() {
  if (cached.conn) { isDBConnected = true; return cached.conn; }
  if (!cached.promise) {
    const uri = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/nano_broker';
    cached.promise = mongoose.connect(uri, { serverSelectionTimeoutMS: 5000, bufferCommands: true }).then(m => {
      isDBConnected = true; console.log('✅ DB Connected'); return m;
    }).catch(err => { cached.promise = null; isDBConnected = false; console.log('❌ DB Failed:', err.message); throw err; });
  }
  cached.conn = await cached.promise; return cached.conn;
}
connectDB().catch(() => console.log('⚠️ Started without DB'));
app.use('/api', async (req, res, next) => {
  if (isDBConnected) return next();
  try { await connectDB(); next(); } catch(e){ return res.status(500).json({ msg: "DB not connected - run mongod" }) }
});

const s3 = new S3Client({
  region: "auto",
  endpoint: process.env.R2_ENDPOINT,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY,
    secretAccessKey: process.env.R2_SECRET_KEY,
  },
});

// Post model
const Post = mongoose.model("Post", new mongoose.Schema({
  type: { type: String, enum: ["news", "schoolNews"], required: true },
  title: String,
  content: String,
  imageUrl: String,
  externalLink: String,
  imageKey: String,
  createdAt: { type: Date, default: Date.now }
}));

// Multer - max 800KB so pictures stay small
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 800 * 1024 } });

// UPLOAD - Picture goes to Cloudflare R2
app.post("/api/upload", upload.single("image"), async (req, res) => {
  if (!req.file) return res.json({ url: "", key: "" });
  const fileName = Date.now() + "-" + req.file.originalname.replace(/\s/g, "");
  await s3.send(new PutObjectCommand({
    Bucket: process.env.R2_BUCKET,
    Key: fileName,
    Body: req.file.buffer,
    ContentType: req.file.mimetype,
  }));

  res.json({ url: `${process.env.R2_PUBLIC_URL}/${fileName}`, key: fileName });
});

// VERIFY MANAGER PASSWORD - Check before opening dashboard
app.post("/api/verify", async (req, res) => {
  if (req.body.password === process.env.ADMIN_PASSWORD) {
    return res.json({ ok: true });
  }

  return res.status(401).json({ ok: false, error: "Wrong password" });
});

// CREATE POST
app.post("/api/posts", async (req, res) => {
  if (req.headers["x-admin-pass"] !== process.env.ADMIN_PASSWORD) return res.status(401).json({ error: "Wrong password" });
  const post = await Post.create(req.body)
  res.json(post);
});

// GET POSTS - 10 at a time + Search by Title
app.get("/api/posts", async (req, res) => {
  const { type, search = "", page = 1 } = req.query;
  const filter = { type };
  if (search) filter.title = { $regex: search, $options: "i" };
  const posts = await Post.find(filter).sort({ createdAt: -1 }).skip((page - 1) * 10).limit(10).lean();
  const total = await Post.countDocuments(filter);
  res.set("Cache-Control", "public, max-age=3600");
  res.json({ posts, hasMore: page * 10 < total });
});

// DELETE - Deletes from MongoDB AND from Cloudflare R2
app.delete("/api/posts/:id", async (req, res) => {
  if (req.headers["x-admin-pass"] !== process.env.ADMIN_PASSWORD) return res.status(401).json({ error: "Wrong password" });
  const post = await Post.findById(req.params.id);
  if (!post) return res.status(404).json({ error: "Not found" });
  // 1. Delete image from Cloudflare
  if (post.imageKey) {
    try { await s3.send(new DeleteObjectCommand({ Bucket: process.env.R2_BUCKET, Key: post.imageKey })); } catch (e) { console.log("R2 delete error", e.message); }
  } else if (post.imageUrl) {
    const key = post.imageUrl.split("/").pop();
    try { await s3.send(new DeleteObjectCommand({ Bucket: process.env.R2_BUCKET, Key: key })); } catch (e) {}
  }
  // 2. Delete post from MongoDB
  await Post.findByIdAndDelete(req.params.id);
  res.json({ ok: true });
});



// ============================================================
// WEB BROKER - BACKEND - V14 - CONFIG AT TOP ONLY, NO .env
// Edit CONFIG below only. No process.env anywhere.
// ==========================================================

// ---------- CONFIG - EDIT HERE ONLY ----------
const CONFIG = {
  MONGO_URI: 'mongodb://127.0.0.1:27017/nano_broker',
  JWT_SECRET: 'oytrzrtxyughiuytreljtrtuhiuytryuiohuyfihuytuiy',
  TWELVE_DATA_API_KEY: '4aeb650186e943beb57e029c29f3d279',
  PORT: 5000,
  ADMIN_EMAIL: 'raymond77252@gmail.com'
};
// ---------------------------------------------

const UserSchema = new mongoose.Schema({
  name: { type: String, default: 'Trader' },
  email: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  balance: { type: Number, default: 1000 },
  isAdmin: { type: Boolean, default: false },
  totalDeposit: { type: Number, default: 1000 },
  totalProfit: { type: Number, default: 0 },
  totalWithdrawn: { type: Number, default: 0 },
  createdAt: { type: Date, default: Date.now }
});
const User = mongoose.model('User', UserSchema);

const TradeSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  userName: { type: String, default: 'Trader' },
  symbol: { type: String, required: true },
  type: { type: String, enum: ['BUY', 'SELL'], required: true },
  lot: { type: Number, required: true },
  openPrice: { type: Number, required: true },
  closePrice: { type: Number, default: null },
  profit: { type: Number, default: 0 },
  status: { type: String, enum: ['OPEN', 'CLOSED'], default: 'OPEN' },
  stopLoss: { type: Number, default: null },
  takeProfit: { type: Number, default: null },
  createdAt: { type: Date, default: Date.now },
  closedAt: { type: Date, default: null }
});
const Trade = mongoose.model('Trade', TradeSchema);

const SYMBOLS = {
  'EURUSD': { name: 'Euro / US Dollar', type: 'forex', pipSize: 0.0001, pipValuePerLot: 10, decimals: 5 },
  'GBPUSD': { name: 'Pound / US Dollar', type: 'forex', pipSize: 0.0001, pipValuePerLot: 10, decimals: 5 },
  'USDJPY': { name: 'Dollar / Yen', type: 'forex', pipSize: 0.01, pipValuePerLot: 9, decimals: 3 },
  'AUDUSD': { name: 'Aussie / US Dollar', type: 'forex', pipSize: 0.0001, pipValuePerLot: 10, decimals: 5 },
  'USDCAD': { name: 'Dollar / Canadian', type: 'forex', pipSize: 0.0001, pipValuePerLot: 10, decimals: 5 },
  'USDCHF': { name: 'Dollar / Swiss Franc', type: 'forex', pipSize: 0.0001, pipValuePerLot: 10, decimals: 5 },
  'NZDUSD': { name: 'Kiwi / US Dollar', type: 'forex', pipSize: 0.0001, pipValuePerLot: 10, decimals: 5 },
  'EURGBP': { name: 'Euro / Pound', type: 'forex', pipSize: 0.0001, pipValuePerLot: 10, decimals: 5 },
  'EURJPY': { name: 'Euro / Yen', type: 'forex', pipSize: 0.01, pipValuePerLot: 9, decimals: 3 },
  'GBPJPY': { name: 'Pound / Yen', type: 'forex', pipSize: 0.01, pipValuePerLot: 9, decimals: 3 },
  'XAUUSD': { name: 'Gold', type: 'forex', pipSize: 0.1, pipValuePerLot: 10, decimals: 2 },
  'BTCUSD': { name: 'Bitcoin', type: 'crypto', pipSize: 1, pipValuePerLot: 1, decimals: 2 },
};
const TWELVE_MAP = {
  'EURUSD': 'EUR/USD', 'GBPUSD': 'GBP/USD', 'USDJPY': 'USD/JPY',
  'AUDUSD': 'AUD/USD', 'USDCAD': 'USD/CAD', 'USDCHF': 'USD/CHF',
  'NZDUSD': 'NZD/USD', 'EURGBP': 'EUR/GBP', 'EURJPY': 'EUR/JPY',
  'GBPJPY': 'GBP/JPY', 'XAUUSD': 'XAU/USD'
};
let livePrices = {
  'EURUSD': 1.0850, 'GBPUSD': 1.2700, 'USDJPY': 149.50,
  'AUDUSD': 0.6550, 'USDCAD': 1.3600, 'USDCHF': 0.8800,
  'NZDUSD': 0.6100, 'EURGBP': 0.8550, 'EURJPY': 162.00,
  'GBPJPY': 190.00, 'XAUUSD': 2035.00, 'BTCUSD': 67000
};
const TIMEFRAMES = { '1m': 60, '5m': 300, '15m': 900, '30m': 1800, '1h': 3600, '4h': 14400, '1d': 86400 };
const TD_INTERVAL = { '1m': '1min', '5m': '5min', '15m': '15min', '30m': '30min', '1h': '1h', '4h': '4h', '1d': '1day' };

async function updateCryptoPrices() {
  try {
    const res = await fetch('https://api.binance.com/api/v3/ticker/price?symbols=["BTCUSDT"]');
    const data = await res.json();
    data.forEach(item => { if (item.symbol === 'BTCUSDT') livePrices['BTCUSD'] = parseFloat(item.price); });
  } catch(e) { livePrices['BTCUSD'] += (Math.random() - 0.5) * 10; }
}
async function updateForexPrices() {
  if (CONFIG.TWELVE_DATA_API_KEY && CONFIG.TWELVE_DATA_API_KEY !== 'PASTE_YOUR_TWELVE_DATA_KEY_HERE') {
    try {
      const symbols = Object.values(TWELVE_MAP).join(',');
      const res = await fetch(`https://api.twelvedata.com/price?symbol=${symbols}&apikey=${CONFIG.TWELVE_DATA_API_KEY}`);
      const data = await res.json();
      for (let key in TWELVE_MAP) {
        const td = TWELVE_MAP[key];
        if (data[td] && data[td].price) livePrices[key] = parseFloat(data[td].price);
      }
      return;
    } catch(e) {}
  }
  livePrices['EURUSD'] += (Math.random() - 0.5) * 0.0002;
  livePrices['GBPUSD'] += (Math.random() - 0.5) * 0.0002;
  livePrices['USDJPY'] += (Math.random() - 0.5) * 0.02;
  livePrices['AUDUSD'] += (Math.random() - 0.5) * 0.0002;
  livePrices['USDCAD'] += (Math.random() - 0.5) * 0.0002;
  livePrices['USDCHF'] += (Math.random() - 0.5) * 0.0002;
  livePrices['NZDUSD'] += (Math.random() - 0.5) * 0.0002;
  livePrices['EURGBP'] += (Math.random() - 0.5) * 0.0001;
  livePrices['EURJPY'] += (Math.random() - 0.5) * 0.03;
  livePrices['GBPJPY'] += (Math.random() - 0.5) * 0.03;
  livePrices['XAUUSD'] += (Math.random() - 0.5) * 0.3;
}
function calculateProfit(symbol, type, lot, openPrice, currentPrice) {
  const info = SYMBOLS[symbol]; if (!info) return 0;
  let diff = type === 'BUY' ? currentPrice - openPrice : openPrice - currentPrice;
  if (info.type === 'crypto') return parseFloat((diff * lot * 100).toFixed(4));
  return parseFloat(((diff / info.pipSize) * info.pipValuePerLot * lot).toFixed(4));
}
async function closeTradeInternal(trade, closePrice) {
  trade.closePrice = closePrice;
  trade.profit = calculateProfit(trade.symbol, trade.type, trade.lot, trade.openPrice, closePrice);
  trade.status = 'CLOSED'; trade.closedAt = new Date(); await trade.save();
  const user = await User.findById(trade.userId);
  if (user) { user.balance += trade.profit; user.totalProfit += trade.profit; await user.save(); }
  return trade;
}
async function checkSLTP() {
  if (!isDBConnected) return;
  try {
    const openTrades = await Trade.find({ status: 'OPEN' });
    for (let trade of openTrades) {
      const cur = livePrices[trade.symbol]; if (!cur) continue;
      trade.profit = calculateProfit(trade.symbol, trade.type, trade.lot, trade.openPrice, cur);
      let close = false;
      if (trade.type === 'BUY') {
        if (trade.stopLoss && cur <= trade.stopLoss) close = true;
        if (trade.takeProfit && cur >= trade.takeProfit) close = true;
      } else {
        if (trade.stopLoss && cur >= trade.stopLoss) close = true;
        if (trade.takeProfit && cur <= trade.takeProfit) close = true;
      }
      if (close) await closeTradeInternal(trade, cur); else await trade.save();
    }
  } catch(e) {}
}
let lastForexUpdate = 0;
setInterval(async () => {
  await updateCryptoPrices();
  if (Date.now() - lastForexUpdate > 10000) { await updateForexPrices(); lastForexUpdate = Date.now(); }
  await checkSLTP();
}, 2000);

function auth(req, res, next) {
  const token = req.headers['authorization'];
  if (!token) return res.status(401).json({ message: 'No token' });
  try { const decoded = jwt.verify(token.replace('Bearer ', ''), CONFIG.JWT_SECRET); req.userId = decoded.id; next(); }
  catch(e) { return res.status(401).json({ message: 'Invalid token' }); }
}
async function adminOnly(req, res, next) {
  const user = await User.findById(req.userId);
  if (!user || !user.isAdmin) return res.status(403).json({ message: 'Admin only' });
  next();
}

app.post('/api/register', async (req, res) => {
  try {
    const { name, email, password } = req.body;
    const exists = await User.findOne({ email });
    if (exists) return res.status(400).json({ message: 'Email already exists' });
    const hashed = await bcrypt.hash(password, 10);
    const isAdmin = email.toLowerCase() === CONFIG.ADMIN_EMAIL.toLowerCase();
    const user = new User({ name, email, password: hashed, balance: 1000, isAdmin, totalDeposit: 1000 });
    await user.save();
    const token = jwt.sign({ id: user._id }, CONFIG.JWT_SECRET);
    res.json({ token, user: { name: user.name, email: user.email, balance: user.balance, isAdmin } });
  } catch(e) { res.status(500).json({ message: e.message }); }
});
app.post('/api/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const user = await User.findOne({ email });
    if (!user) return res.status(400).json({ message: 'User not found' });
    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) return res.status(400).json({ message: 'Wrong password' });
    if (email.toLowerCase() === CONFIG.ADMIN_EMAIL.toLowerCase() && !user.isAdmin) { user.isAdmin = true; await user.save(); }
    const token = jwt.sign({ id: user._id }, CONFIG.JWT_SECRET);
    res.json({ token, user: { name: user.name, email: user.email, balance: user.balance, isAdmin: user.isAdmin } });
  } catch(e) { res.status(500).json({ message: e.message }); }
});

app.get('/api/sync-lite', auth, async (req, res) => {
  try {
    const user = await User.findById(req.userId).lean();
    if (!user) return res.status(404).json({ message: 'User not found' });
    const openTrades = await Trade.find({ userId: req.userId, status: 'OPEN' }).sort({ createdAt: -1 }).lean();
    let floating = 0;
    const liteTrades = openTrades.map(t => {
      const profit = calculateProfit(t.symbol, t.type, t.lot, t.openPrice, livePrices[t.symbol]);
      floating += profit;
      return { _id: t._id, s: t.symbol, t: t.type, l: t.lot, o: t.openPrice, p: profit, c: livePrices[t.symbol], sl: t.stopLoss, tp: t.takeProfit };
    });
    res.json({ p: livePrices, b: user.balance, f: parseFloat(floating.toFixed(4)), a: user.isAdmin, o: liteTrades });
  } catch(e) { res.status(500).json({ message: e.message }); }
});

app.get('/api/dashboard', auth, async (req, res) => {
  try {
    const user = await User.findById(req.userId);
    if (!user) return res.status(404).json({ message: 'User not found' });
    const openTrades = await Trade.find({ userId: req.userId, status: 'OPEN' }).sort({ createdAt: -1 }).lean();
    let floating = 0;
    const openWithProfit = openTrades.map(t => {
      const profit = calculateProfit(t.symbol, t.type, t.lot, t.openPrice, livePrices[t.symbol]);
      floating += profit;
      return { ...t, profit, currentPrice: livePrices[t.symbol] };
    });
    const history = await Trade.find({ userId: req.userId, status: 'CLOSED' }).sort({ closedAt: -1 }).limit(10).lean();
    res.json({ prices: livePrices, balance: user.balance, equity: parseFloat((user.balance + floating).toFixed(4)), floating: parseFloat(floating.toFixed(4)), name: user.name, isAdmin: user.isAdmin, totalWithdrawn: user.totalWithdrawn || 0, openTrades: openWithProfit, history });
  } catch(e) { res.status(500).json({ message: e.message }); }
});
app.get('/api/me', auth, async (req, res) => {
  const user = await User.findById(req.userId);
  const openTrades = await Trade.find({ userId: req.userId, status: 'OPEN' });
  let floating = 0; openTrades.forEach(t => floating += calculateProfit(t.symbol, t.type, t.lot, t.openPrice, livePrices[t.symbol]));
  res.json({ name: user.name, email: user.email, balance: user.balance, isAdmin: user.isAdmin, equity: parseFloat((user.balance + floating).toFixed(4)), floating: parseFloat(floating.toFixed(4)), totalProfit: user.totalProfit, openTradesCount: openTrades.length });
});
app.post('/api/deposit', auth, async (req, res) => {
  try {
    const { amount } = req.body;
    if (!amount || amount < 5) return res.status(400).json({ message: 'Minimum demo deposit is $5' });
    const user = await User.findById(req.userId);
    user.balance += parseFloat(amount); user.totalDeposit += parseFloat(amount); await user.save();
    res.json({ message: `Added $${amount} to balance`, balance: user.balance });
  } catch(e) { res.status(500).json({ message: e.message }); }
});
app.post('/api/withdraw', auth, async (req, res) => {
  try {
    const { amount } = req.body;
    const user = await User.findById(req.userId);
    if (!user) return res.status(404).json({ message: 'User not found' });
    let withdrawAmt = amount;
    if (amount === 'ALL' || !amount) withdrawAmt = user.balance;
    withdrawAmt = parseFloat(withdrawAmt);
    if (!withdrawAmt || withdrawAmt <= 0) return res.status(400).json({ message: 'Enter amount to withdraw' });
    if (withdrawAmt > user.balance) return res.status(400).json({ message: `You only have $${user.balance.toFixed(2)}` });
    user.balance -= withdrawAmt;
    user.totalWithdrawn = (user.totalWithdrawn || 0) + withdrawAmt;
    await user.save();
    res.json({ message: `Withdrawn $${withdrawAmt.toFixed(2)}`, balance: user.balance, withdrawn: withdrawAmt });
  } catch(e) { res.status(500).json({ message: e.message }); }
});
app.get('/api/prices', (req, res) => { res.json({ prices: livePrices }); });

let candleCache = {};
async function fetchRealCandles(symbol, timeframe) {
  const key = symbol + '_' + timeframe;
  const now = Date.now();
  if (candleCache[key] && now - candleCache[key].time < 60000) return candleCache[key].candles;
  try {
    let candles = null;
    let source = 'simulated';
    if (symbol === 'BTCUSD') {
      const intervalMap = { '1m': '1m', '5m': '5m', '15m': '15m', '30m': '30m', '1h': '1h', '4h': '4h', '1d': '1d' };
      const res = await fetch(`https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=${intervalMap[timeframe]||'1m'}&limit=100`);
      const data = await res.json();
      if (Array.isArray(data)) {
        candles = data.map(k => ({ time: Math.floor(k[0]/1000), open: parseFloat(k[1]), high: parseFloat(k[2]), low: parseFloat(k[3]), close: parseFloat(k[4]) }));
        source = 'binance-real';
      }
    }
    else if (CONFIG.TWELVE_DATA_API_KEY && CONFIG.TWELVE_DATA_API_KEY !== 'PASTE_YOUR_TWELVE_DATA_KEY_HERE' && TWELVE_MAP[symbol]) {
      const tdSymbol = TWELVE_MAP[symbol];
      const interval = TD_INTERVAL[timeframe] || '1min';
      const res = await fetch(`https://api.twelvedata.com/time_series?symbol=${tdSymbol}&interval=${interval}&outputsize=100&apikey=${CONFIG.TWELVE_DATA_API_KEY}`);
      const data = await res.json();
      if (data.values && Array.isArray(data.values)) {
        candles = data.values.reverse().map(v => ({ time: Math.floor(new Date(v.datetime).getTime()/1000), open: parseFloat(v.open), high: parseFloat(v.high), low: parseFloat(v.low), close: parseFloat(v.close) }));
        source = 'twelvedata-real';
        if (candles.length) livePrices[symbol] = candles[candles.length-1].close;
      } else {
        console.log('TwelveData error for', symbol, data.message || data.code);
      }
    }
    if (candles && candles.length) {
      candleCache[key] = { time: now, candles, source };
      console.log(`✅ REAL candles ${symbol} ${timeframe} from ${source} - ${candles.length} candles`);
      return candles;
    }
  } catch(e) { console.log('Real candles fetch failed', symbol, e.message); }
  return null;
}
function getSimulatedCandles(symbol, timeframe) {
  const tfSec = TIMEFRAMES[timeframe] || 60;
  const key = symbol + '_' + timeframe + '_sim';
  const current = livePrices[symbol] || 1;
  const nowSec = Math.floor(Date.now() / 1000);
  const candleStart = Math.floor(nowSec / tfSec) * tfSec;
  if (!candleCache[key]) {
    let candles = [];
    let price = current;
    let history = [current];
    for (let i = 0; i < 99; i++) { price = price + (Math.random() - 0.5) * (current * 0.002); history.unshift(price); }
    for (let i = 0; i < 100; i++) {
      const t = candleStart - (99 - i) * tfSec;
      const open = history[i];
      const close = i === 99 ? current : history[i+1];
      const high = Math.max(open, close) + Math.random() * (current * 0.0005);
      const low = Math.min(open, close) - Math.random() * (current * 0.0005);
      candles.push({ time: t, open, high, low, close });
    }
    candleCache[key] = { time: Date.now(), candles, source: 'simulated' };
  }
  return candleCache[key].candles.map(c => ({ ...c }));
}
app.get('/api/candles/:symbol', async (req, res) => {
  const symbol = req.params.symbol;
  const timeframe = req.query.timeframe || '1m';
  let candles = await fetchRealCandles(symbol, timeframe);
  if (candles) return res.json(candles);
  const sim = getSimulatedCandles(symbol, timeframe);
  if (sim.length) {
    const last = sim[sim.length - 1];
    last.close = livePrices[symbol];
    if (livePrices[symbol] > last.high) last.high = livePrices[symbol];
    if (livePrices[symbol] < last.low) last.low = livePrices[symbol];
  }
  res.json(sim);
});
app.get('/api/candles-source', (req, res) => {
  const hasKey = CONFIG.TWELVE_DATA_API_KEY && CONFIG.TWELVE_DATA_API_KEY !== 'PASTE_YOUR_TWELVE_DATA_KEY_HERE';
  res.json({ hasTwelveKey: !!hasKey, message: hasKey ? 'Using REAL TwelveData candles' : 'NO API KEY - using simulated candles. Add key in CONFIG at top of server.js for real candles.' });
});

app.post('/api/trade/open', auth, async (req, res) => {
  try {
    const { symbol, type, lot, stopLoss, takeProfit } = req.body;
    if (lot < 0.0001 || lot > 5.00) return res.status(400).json({ message: 'Lot must be 0.0001 to 5.00' });
    if (!SYMBOLS[symbol]) return res.status(400).json({ message: 'Invalid symbol' });
    const user = await User.findById(req.userId);
    if (user.balance < lot * 10) return res.status(400).json({ message: 'Not enough balance' });
    const trade = new Trade({ userId: req.userId, userName: user.name, symbol, type, lot: parseFloat(lot), openPrice: livePrices[symbol], stopLoss: stopLoss || null, takeProfit: takeProfit || null });
    await trade.save(); res.json({ message: 'Trade opened', trade });
  } catch(e) { res.status(500).json({ message: e.message }); }
});
app.post('/api/trade/close/:id', auth, async (req, res) => {
  try {
    const trade = await Trade.findOne({ _id: req.params.id, userId: req.userId, status: 'OPEN' });
    if (!trade) return res.status(404).json({ message: 'Trade not found or already closed by SL/TP' });
    const closed = await closeTradeInternal(trade, livePrices[trade.symbol]);
    res.json({ message: 'Trade closed', trade: closed });
  } catch(e) { res.status(500).json({ message: e.message }); }
});
app.put('/api/trade/update/:id', auth, async (req, res) => {
  try {
    const { stopLoss, takeProfit } = req.body;
    const trade = await Trade.findOne({ _id: req.params.id, userId: req.userId, status: 'OPEN' });
    if (!trade) return res.status(404).json({ message: 'Trade not found or already closed' });
    if (stopLoss !== undefined && stopLoss !== null && stopLoss !== '') {
      const sl = parseFloat(stopLoss);
      if (trade.type === 'BUY' && sl >= livePrices[trade.symbol]) return res.status(400).json({ message: 'For BUY, Stop Loss must be below current price' });
      if (trade.type === 'SELL' && sl <= livePrices[trade.symbol]) return res.status(400).json({ message: 'For SELL, Stop Loss must be above current price' });
      trade.stopLoss = sl;
    } else if (stopLoss === null || stopLoss === '') trade.stopLoss = null;
    if (takeProfit !== undefined && takeProfit !== null && takeProfit !== '') {
      const tp = parseFloat(takeProfit);
      if (trade.type === 'BUY' && tp <= livePrices[trade.symbol]) return res.status(400).json({ message: 'For BUY, Take Profit must be above current price' });
      if (trade.type === 'SELL' && tp >= livePrices[trade.symbol]) return res.status(400).json({ message: 'For SELL, Take Profit must be below current price' });
      trade.takeProfit = tp;
    } else if (takeProfit === null || takeProfit === '') trade.takeProfit = null;
    await trade.save();
    res.json({ message: 'TP/SL Updated', trade });
  } catch(e) { res.status(500).json({ message: e.message }); }
});
app.get('/api/trades/open', auth, async (req, res) => {
  const trades = await Trade.find({ userId: req.userId, status: 'OPEN' }).sort({ createdAt: -1 });
  for (let t of trades) t.profit = calculateProfit(t.symbol, t.type, t.lot, t.openPrice, livePrices[t.symbol]);
  res.json(trades);
});
app.get('/api/trades/history', auth, async (req, res) => {
  const trades = await Trade.find({ userId: req.userId, status: 'CLOSED' }).sort({ closedAt: -1 }).limit(50);
  res.json(trades);
});
app.get('/api/history/daily', auth, async (req, res) => {
  try {
    const trades = await Trade.find({ userId: req.userId, status: 'CLOSED' }).sort({ closedAt: -1 }).lean();
    const byDay = {};
    let totalProfit = 0, totalWins = 0, totalLosses = 0, totalTrades = trades.length;
    for (let t of trades) {
      const d = t.closedAt ? new Date(t.closedAt) : new Date(t.createdAt);
      const dateKey = d.toISOString().slice(0, 10);
      if (!byDay[dateKey]) byDay[dateKey] = { date: dateKey, profit: 0, wins: 0, losses: 0, trades: 0, winProfit: 0, lossProfit: 0 };
      byDay[dateKey].profit += t.profit;
      byDay[dateKey].trades += 1;
      if (t.profit >= 0) { byDay[dateKey].wins += 1; byDay[dateKey].winProfit += t.profit; totalWins++; }
      else { byDay[dateKey].losses += 1; byDay[dateKey].lossProfit += t.profit; totalLosses++; }
      totalProfit += t.profit;
    }
    const days = Object.values(byDay).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 30).map(d => ({
      date: d.date,
      profit: parseFloat(d.profit.toFixed(4)),
      trades: d.trades,
      wins: d.wins,
      losses: d.losses,
      winRate: d.trades ? Math.round((d.wins / d.trades) * 100) : 0,
      winProfit: parseFloat(d.winProfit.toFixed(4)),
      lossProfit: parseFloat(d.lossProfit.toFixed(4)),
      label: d.date === new Date().toISOString().slice(0, 10) ? 'Today' : d.date === new Date(Date.now() - 86400000).toISOString().slice(0, 10) ? 'Yesterday' : d.date
    }));
    const todayKey = new Date().toISOString().slice(0, 10);
    const today = byDay[todayKey] || { date: todayKey, profit: 0, trades: 0, wins: 0, losses: 0 };
    res.json({ todayProfit: parseFloat(today.profit.toFixed(4)), todayTrades: today.trades, todayWins: today.wins, todayLosses: today.losses, totalProfit: parseFloat(totalProfit.toFixed(4)), totalWins, totalLosses, totalTrades, winRate: totalTrades ? Math.round((totalWins / totalTrades) * 100) : 0, days });
  } catch(e) { res.status(500).json({ message: e.message }); }
});
app.get('/api/leaderboard', auth, async (req, res) => {
  const top = await User.find({}).sort({ totalProfit: -1 }).limit(10).select('name balance totalProfit totalDeposit');
  res.json(top.map((u, i) => ({ rank: i + 1, name: u.name, balance: u.balance, totalProfit: u.totalProfit, badge: i === 0 ? '👑 KING' : i === 1 ? '🥈' : i === 2 ? '🥉' : '⭐' })));
});
app.get('/api/admin/users', auth, adminOnly, async (req, res) => {
  const users = await User.find({}).sort({ createdAt: -1 }).select('-password');
  const tradesCount = await Trade.countDocuments({});
  const totalBalance = users.reduce((s, u) => s + u.balance, 0);
  res.json({ totalUsers: users.length, totalTrades: tradesCount, totalBalance: parseFloat(totalBalance.toFixed(2)), users });
});
app.delete('/api/admin/user/:id', auth, adminOnly, async (req, res) => {
  await User.findByIdAndDelete(req.params.id); await Trade.deleteMany({ userId: req.params.id }); res.json({ message: 'User deleted' });
});
app.post('/api/admin/bonus', auth, adminOnly, async (req, res) => {
  const { userId, amount } = req.body;
  const user = await User.findById(userId);
  if (!user) return res.status(404).json({ message: 'User not found' });
  user.balance += parseFloat(amount); await user.save();
  res.json({ message: `Gave $${amount} bonus to ${user.name}` });
});




app.listen(process.env.PORT || 3000, () => console.log(`Server is running on port ${process.env.PORT}`));