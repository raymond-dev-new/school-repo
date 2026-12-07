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



// ============================================================
// server.js - FULL BACKEND - FIXED
// Domain: https://raymonddomain.dev
// - Real candles from Yahoo Finance - FREE, NO KEY
// - BTC 0.01 lot FIXED: $1 move = $0.01 profit, NOT $1
// - AUDUSD / Forex FIXED: profit moves up and down like MT5
// - Open price rounded: 0.65761 NOT 0.6576081846237183
// - Tick every 250ms small small, NOT jump
// ============================================================


// ============================================================
// SCHEMAS
// ============================================================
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

// Memory fallback if no Mongo
let memUsers = [];
let memTrades = [];

function makeId() {
  return 'id_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
}

async function getUserById(id) {
  if (isDBConnected) {
    return await User.findById(id);
  }
  return memUsers.find(x => String(x._id) === String(id));
}

// ============================================================
// SYMBOLS - MT5 STANDARD
// ============================================================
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
  'XAUUSD': { name: 'Gold', type: 'gold', pipSize: 0.1, pipValuePerLot: 10, decimals: 2 },
  'BTCUSD': { name: 'Bitcoin', type: 'crypto', pipSize: 1, pipValuePerLot: 1, decimals: 2 }
};

function roundPrice(symbol, price) {
  let d = SYMBOLS[symbol] ? SYMBOLS[symbol].decimals : 5;
  return parseFloat(Number(price).toFixed(d));
}

// ============================================================
// LIVE PRICES - START VALUES, OVERWRITTEN BY YAHOO
// ============================================================
let livePrices = {
  'EURUSD': 1.0850,
  'GBPUSD': 1.2700,
  'USDJPY': 149.50,
  'AUDUSD': 0.65770,
  'USDCAD': 1.3600,
  'USDCHF': 0.8800,
  'NZDUSD': 0.6100,
  'EURGBP': 0.8550,
  'EURJPY': 162.00,
  'GBPJPY': 190.00,
  'XAUUSD': 2035.00,
  'BTCUSD': 67000
};

// ============================================================
// YAHOO FINANCE - REAL CANDLES, FREE, NO KEY
// ============================================================
const YAHOO_MAP = {
  'EURUSD': 'EURUSD=X',
  'GBPUSD': 'GBPUSD=X',
  'USDJPY': 'USDJPY=X',
  'AUDUSD': 'AUDUSD=X',
  'USDCAD': 'USDCAD=X',
  'USDCHF': 'USDCHF=X',
  'NZDUSD': 'NZDUSD=X',
  'EURGBP': 'EURGBP=X',
  'EURJPY': 'EURJPY=X',
  'GBPJPY': 'GBPJPY=X',
  'XAUUSD': 'GC=F',
  'BTCUSD': 'BTC-USD'
};

const YAHOO_INTERVAL = {
  '1m': '1m',
  '5m': '5m',
  '15m': '15m',
  '30m': '30m',
  '1h': '60m',
  '4h': '60m',
  '1d': '1d'
};

const YAHOO_RANGE = {
  '1m': '1d',
  '5m': '5d',
  '15m': '5d',
  '30m': '5d',
  '1h': '5d',
  '4h': '5d',
  '1d': '1mo'
};

async function fetchYahooCandles(symbol, timeframe) {
  let yahooSymbol = YAHOO_MAP[symbol];
  if (!yahooSymbol) return null;
  let interval = YAHOO_INTERVAL[timeframe] || '30m';
  let range = YAHOO_RANGE[timeframe] || '5d';
  try {
    let url = `https://query1.finance.yahoo.com/v8/finance/chart/${yahooSymbol}?interval=${interval}&range=${range}`;
    let res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
    let data = await res.json();
    let result = data.chart.result[0];
    if (!result || !result.timestamp) return null;
    let times = result.timestamp;
    let quote = result.indicators.quote[0];
    let candles = [];
    for (let i = 0; i < times.length; i++) {
      if (quote.open[i] == null) continue;
      candles.push({
        time: times[i],
        open: quote.open[i],
        high: quote.high[i],
        low: quote.low[i],
        close: quote.close[i]
      });
    }
    // 4h = merge 4 x 60m candles
    if (timeframe === '4h') {
      let merged = [];
      for (let i = 0; i < candles.length; i += 4) {
        let chunk = candles.slice(i, i + 4);
        if (!chunk.length) continue;
        merged.push({
          time: chunk[0].time,
          open: chunk[0].open,
          high: Math.max(...chunk.map(c => c.high)),
          low: Math.min(...chunk.map(c => c.low)),
          close: chunk[chunk.length - 1].close
        });
      }
      candles = merged;
    }
    if (candles.length) {
      return candles;
    }
  } catch (e) {
    console.log('Yahoo failed for', symbol, e.message);
  }
  return null;
}

// ============================================================
// MT5 TICK ENGINE - SMALL SMALL, UP AND DOWN
// Yahoo gives real price every 5s, we walk to it in small steps
// Trend: keep direction for 15-30 ticks, then reverse - like MT5
// ============================================================
let yahooPrice = { ...livePrices };
let trendDir = {};
let trendStepsLeft = {};

function getTickSize(symbol) {
  if (symbol === 'USDJPY' || symbol === 'EURJPY' || symbol === 'GBPJPY') return 0.01;
  if (symbol === 'XAUUSD') return 0.15;
  if (symbol === 'BTCUSD') return 5;
  // EURUSD, AUDUSD etc - 0.5 pip per tick
  return 0.00005;
}

async function fetchYahooPriceOnly() {
  for (let symbol of Object.keys(YAHOO_MAP)) {
    try {
      let candles = await fetchYahooCandles(symbol, '1m');
      if (candles && candles.length) {
        yahooPrice[symbol] = roundPrice(symbol, candles[candles.length - 1].close);
      }
    } catch (e) {}
  }
}
setInterval(fetchYahooPriceOnly, 30000);
fetchYahooPriceOnly();

setInterval(() => {
  for (let symbol of Object.keys(livePrices)) {
    if (trendStepsLeft[symbol] === undefined || trendStepsLeft[symbol] <= 0) {
      trendDir[symbol] = Math.random() > 0.5 ? 1 : -1;
      trendStepsLeft[symbol] = 15 + Math.floor(Math.random() * 20);
    }
    trendStepsLeft[symbol]--;

    let tick = getTickSize(symbol);
    let step = trendDir[symbol] * tick * (0.5 + Math.random() * 0.8) + (Math.random() - 0.5) * tick * 0.5;

    // Gentle pull to Yahoo real price so we don't drift forever
    let gap = (yahooPrice[symbol] || livePrices[symbol]) - livePrices[symbol];
    if (Math.abs(gap) > tick * 50) {
      step += gap * 0.02;
    }

    livePrices[symbol] = roundPrice(symbol, livePrices[symbol] + step);
  }
  checkSLTP().catch(() => {});
}, 250);

// ============================================================
// PROFIT - MT5 CORRECT FOR ALL - FIXED
// ============================================================
function calculateProfit(symbol, type, lot, openPrice, currentPrice) {
  const info = SYMBOLS[symbol];
  if (!info) return 0;
  let diff = type === 'BUY' ? currentPrice - openPrice : openPrice - currentPrice;
  if (symbol === 'BTCUSD') {
    // FIXED: OLD was diff * lot * 100 -> -$8 on open
    // NEW: 0.01 lot BTC, $1 move = $0.01 profit
    // Example: Buy 0.01 at 67000, price 67100 (+100) => 100 * 0.01 = $1.00
    return parseFloat((diff * lot).toFixed(4));
  }
  if (symbol === 'XAUUSD') {
    // Gold: 0.01 lot, $1 move = $0.10 profit
    // Example: Buy 0.01 at 2035, price 2045 (+10) => 10 * 0.01 * 10 = $1.00
    return parseFloat((diff * lot * 10).toFixed(4));
  }
  // Forex: (diff / pipSize) * pipValue * lot
  // AUDUSD 0.01: diff 0.0005 = 5 pips => 5 * 10 * 0.01 = $0.50
  // AUDUSD 0.10: diff 0.0005 = 5 pips => 5 * 10 * 0.10 = $5.00
  return parseFloat(((diff / info.pipSize) * info.pipValuePerLot * lot).toFixed(4));
}

async function closeTradeInternal(trade, closePrice) {
  trade.closePrice = roundPrice(trade.symbol, closePrice);
  trade.profit = calculateProfit(trade.symbol, trade.type, trade.lot, trade.openPrice, closePrice);
  trade.status = 'CLOSED';
  trade.closedAt = new Date();
  if (isDBConnected) {
    await trade.save();
    const user = await User.findById(trade.userId);
    if (user) {
      user.balance += trade.profit;
      user.totalProfit += trade.profit;
      await user.save();
    }
  } else {
    let u = memUsers.find(x => String(x._id) === String(trade.userId));
    if (u) {
      u.balance += trade.profit;
      u.totalProfit += trade.profit;
    }
  }
  return trade;
}

async function checkSLTP() {
  if (!isDBConnected) {
    for (let t of memTrades.filter(x => x.status === 'OPEN')) {
      let cur = livePrices[t.symbol];
      if (!cur) continue;
      t.profit = calculateProfit(t.symbol, t.type, t.lot, t.openPrice, cur);
      let close = false;
      if (t.type === 'BUY') {
        if (t.stopLoss && cur <= t.stopLoss) close = true;
        if (t.takeProfit && cur >= t.takeProfit) close = true;
      } else {
        if (t.stopLoss && cur >= t.stopLoss) close = true;
        if (t.takeProfit && cur <= t.takeProfit) close = true;
      }
      if (close) await closeTradeInternal(t, cur);
    }
    return;
  }
  try {
    const openTrades = await Trade.find({ status: 'OPEN' });
    for (let trade of openTrades) {
      const cur = livePrices[trade.symbol];
      if (!cur) continue;
      trade.profit = calculateProfit(trade.symbol, trade.type, trade.lot, trade.openPrice, cur);
      let close = false;
      if (trade.type === 'BUY') {
        if (trade.stopLoss && cur <= trade.stopLoss) close = true;
        if (trade.takeProfit && cur >= trade.takeProfit) close = true;
      } else {
        if (trade.stopLoss && cur >= trade.stopLoss) close = true;
        if (trade.takeProfit && cur <= trade.takeProfit) close = true;
      }
      if (close) {
        await closeTradeInternal(trade, cur);
      } else {
        await trade.save();
      }
    }
  } catch (e) {}
}

// ============================================================
// AUTH
// ============================================================
function auth(req, res, next) {
  const token = req.headers['authorization'];
  if (!token) return res.status(401).json({ message: 'No token' });
  try {
    const decoded = jwt.verify(token.replace('Bearer ', ''), CONFIG.JWT_SECRET);
    req.userId = decoded.id;
    next();
  } catch (e) {
    return res.status(401).json({ message: 'Invalid token' });
  }
}

async function adminOnly(req, res, next) {
  let user = await getUserById(req.userId);
  if (!user || !user.isAdmin) return res.status(403).json({ message: 'Admin only' });
  next();
}

// ============================================================
// ROUTES - AUTH
// ============================================================
app.post('/api/register', async (req, res) => {
  try {
    const { name, email, password } = req.body;
    if (isDBConnected) {
      const exists = await User.findOne({ email });
      if (exists) return res.status(400).json({ message: 'Email already exists' });
      const hashed = await bcrypt.hash(password, 10);
      const isAdmin = email.toLowerCase() === CONFIG.ADMIN_EMAIL.toLowerCase();
      const user = new User({ name, email, password: hashed, balance: 1000, isAdmin, totalDeposit: 1000 });
      await user.save();
      const token = jwt.sign({ id: user._id }, CONFIG.JWT_SECRET);
      return res.json({ token, user: { name: user.name, email: user.email, balance: user.balance, isAdmin } });
    } else {
      if (memUsers.find(u => u.email === email)) return res.status(400).json({ message: 'Email already exists' });
      const hashed = await bcrypt.hash(password, 10);
      const u = {
        _id: makeId(),
        name,
        email,
        password: hashed,
        balance: 1000,
        isAdmin: email.toLowerCase() === CONFIG.ADMIN_EMAIL.toLowerCase(),
        totalDeposit: 1000,
        totalProfit: 0,
        totalWithdrawn: 0
      };
      memUsers.push(u);
      const token = jwt.sign({ id: u._id }, CONFIG.JWT_SECRET);
      return res.json({ token, user: { name: u.name, email: u.email, balance: u.balance, isAdmin: u.isAdmin } });
    }
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

app.post('/api/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    let user = isDBConnected ? await User.findOne({ email }) : memUsers.find(u => u.email === email);
    if (!user) return res.status(400).json({ message: 'User not found' });
    const ok = await bcrypt.compare(password, user.password);
    if (!ok) return res.status(400).json({ message: 'Wrong password' });
    if (email.toLowerCase() === CONFIG.ADMIN_EMAIL.toLowerCase() && !user.isAdmin) {
      user.isAdmin = true;
      if (isDBConnected) await user.save();
    }
    const token = jwt.sign({ id: user._id }, CONFIG.JWT_SECRET);
    res.json({ token, user: { name: user.name, email: user.email, balance: user.balance, isAdmin: user.isAdmin } });
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

// ============================================================
// ROUTES - SYNC / DASHBOARD - LOW BANDWIDTH
// Frontend polls only every 30s, NOT every second
// ============================================================
app.get('/api/sync-lite', auth, async (req, res) => {
  try {
    const user = await getUserById(req.userId);
    if (!user) return res.status(404).json({ message: 'User not found' });
    let openTrades = isDBConnected
      ? await Trade.find({ userId: req.userId, status: 'OPEN' }).sort({ createdAt: -1 }).lean()
      : memTrades.filter(t => String(t.userId) === String(req.userId) && t.status === 'OPEN').sort((a, b) => b.createdAt - a.createdAt);
    let floating = 0;
    const lite = openTrades.map(t => {
      const profit = calculateProfit(t.symbol, t.type, t.lot, t.openPrice, livePrices[t.symbol]);
      floating += profit;
      return {
        _id: t._id,
        s: t.symbol,
        t: t.type,
        l: t.lot,
        o: roundPrice(t.symbol, t.openPrice),
        p: profit,
        c: livePrices[t.symbol],
        sl: t.stopLoss ? roundPrice(t.symbol, t.stopLoss) : null,
        tp: t.takeProfit ? roundPrice(t.symbol, t.takeProfit) : null
      };
    });
    // Tiny payload - only prices + open trades
    res.json({ p: livePrices, b: user.balance, f: parseFloat(floating.toFixed(4)), a: user.isAdmin, o: lite });
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

app.get('/api/dashboard', auth, async (req, res) => {
  try {
    const user = await getUserById(req.userId);
    if (!user) return res.status(404).json({ message: 'User not found' });
    let openTrades = isDBConnected
      ? await Trade.find({ userId: req.userId, status: 'OPEN' }).sort({ createdAt: -1 }).lean()
      : memTrades.filter(t => String(t.userId) === String(req.userId) && t.status === 'OPEN');
    let floating = 0;
    const withProfit = openTrades.map(t => {
      const profit = calculateProfit(t.symbol, t.type, t.lot, t.openPrice, livePrices[t.symbol]);
      floating += profit;
      return {
        ...t,
        openPrice: roundPrice(t.symbol, t.openPrice),
        stopLoss: t.stopLoss ? roundPrice(t.symbol, t.stopLoss) : null,
        takeProfit: t.takeProfit ? roundPrice(t.symbol, t.takeProfit) : null,
        profit,
        currentPrice: livePrices[t.symbol]
      };
    });
    let history = isDBConnected
      ? await Trade.find({ userId: req.userId, status: 'CLOSED' }).sort({ closedAt: -1 }).limit(10).lean()
      : memTrades.filter(t => String(t.userId) === String(req.userId) && t.status === 'CLOSED').sort((a, b) => b.closedAt - a.closedAt).slice(0, 10);
    history = history.map(t => ({
      ...t,
      openPrice: roundPrice(t.symbol, t.openPrice),
      closePrice: t.closePrice ? roundPrice(t.symbol, t.closePrice) : t.closePrice
    }));
    res.json({
      prices: livePrices,
      balance: user.balance,
      equity: parseFloat((user.balance + floating).toFixed(4)),
      floating: parseFloat(floating.toFixed(4)),
      name: user.name,
      isAdmin: user.isAdmin,
      totalWithdrawn: user.totalWithdrawn || 0,
      openTrades: withProfit,
      history
    });
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

app.get('/api/me', auth, async (req, res) => {
  const user = await getUserById(req.userId);
  let openTrades = isDBConnected
    ? await Trade.find({ userId: req.userId, status: 'OPEN' })
    : memTrades.filter(t => String(t.userId) === String(req.userId) && t.status === 'OPEN');
  let floating = 0;
  openTrades.forEach(t => floating += calculateProfit(t.symbol, t.type, t.lot, t.openPrice, livePrices[t.symbol]));
  res.json({
    name: user.name,
    email: user.email,
    balance: user.balance,
    isAdmin: user.isAdmin,
    equity: parseFloat((user.balance + floating).toFixed(4)),
    floating: parseFloat(floating.toFixed(4)),
    totalProfit: user.totalProfit,
    openTradesCount: openTrades.length
  });
});

app.post('/api/deposit', auth, async (req, res) => {
  const { amount } = req.body;
  if (!amount || amount < 5) return res.status(400).json({ message: 'Minimum demo deposit is $5' });
  const user = await getUserById(req.userId);
  user.balance += parseFloat(amount);
  user.totalDeposit += parseFloat(amount);
  if (isDBConnected) await user.save();
  res.json({ message: `Added $${amount} to balance`, balance: user.balance });
});

app.post('/api/withdraw', auth, async (req, res) => {
  const { amount } = req.body;
  const user = await getUserById(req.userId);
  if (!user) return res.status(404).json({ message: 'User not found' });
  let w = amount === 'ALL' || !amount ? user.balance : parseFloat(amount);
  if (!w || w <= 0) return res.status(400).json({ message: 'Enter amount' });
  if (w > user.balance) return res.status(400).json({ message: `You only have $${user.balance.toFixed(2)}` });
  user.balance -= w;
  user.totalWithdrawn = (user.totalWithdrawn || 0) + w;
  if (isDBConnected) await user.save();
  res.json({ message: `Withdrawn $${w.toFixed(2)}`, balance: user.balance, withdrawn: w });
});

app.get('/api/prices', (req, res) => {
  res.json({ prices: livePrices });
});

// ============================================================
// ROUTES - CANDLES - REAL YAHOO ONLY
// ============================================================
app.get('/api/candles/:symbol', async (req, res) => {
  const symbol = req.params.symbol;
  const timeframe = req.query.timeframe || '30m';
  let real = await fetchYahooCandles(symbol, timeframe);
  if (real && real.length) {
    return res.json(real);
  }
  return res.json([]);
});

app.get('/api/candles-source', (req, res) => {
  res.json({ message: 'Using REAL Yahoo Finance candles - same as TradingView' });
});

// ============================================================
// ROUTES - TRADES
// ============================================================
app.post('/api/trade/open', auth, async (req, res) => {
  try {
    const { symbol, type, lot, stopLoss, takeProfit } = req.body;
    if (lot < 0.0001 || lot > 5) return res.status(400).json({ message: 'Lot must be 0.0001 to 5.00' });
    if (!SYMBOLS[symbol]) return res.status(400).json({ message: 'Invalid symbol' });
    const user = await getUserById(req.userId);
    if (user.balance < lot * 10) return res.status(400).json({ message: 'Not enough balance' });

    // FIX: Round open price - no more 0.6576081846237183
    let cleanOpen = roundPrice(symbol, livePrices[symbol]);
    let cleanSL = stopLoss ? roundPrice(symbol, stopLoss) : null;
    let cleanTP = takeProfit ? roundPrice(symbol, takeProfit) : null;

    if (isDBConnected) {
      const trade = new Trade({
        userId: req.userId,
        userName: user.name,
        symbol,
        type,
        lot: parseFloat(lot),
        openPrice: cleanOpen,
        stopLoss: cleanSL,
        takeProfit: cleanTP
      });
      await trade.save();
      return res.json({ message: 'Trade opened', trade });
    } else {
      const trade = {
        _id: makeId(),
        userId: req.userId,
        userName: user.name,
        symbol,
        type,
        lot: parseFloat(lot),
        openPrice: cleanOpen,
        closePrice: null,
        profit: 0,
        status: 'OPEN',
        stopLoss: cleanSL,
        takeProfit: cleanTP,
        createdAt: new Date(),
        closedAt: null
      };
      memTrades.push(trade);
      return res.json({ message: 'Trade opened', trade });
    }
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

app.post('/api/trade/close/:id', auth, async (req, res) => {
  try {
    let trade = isDBConnected
      ? await Trade.findOne({ _id: req.params.id, userId: req.userId, status: 'OPEN' })
      : memTrades.find(t => String(t._id) === String(req.params.id) && String(t.userId) === String(req.userId) && t.status === 'OPEN');
    if (!trade) return res.status(404).json({ message: 'Trade not found or already closed by SL/TP' });
    const closed = await closeTradeInternal(trade, livePrices[trade.symbol]);
    res.json({ message: 'Trade closed', trade: closed });
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

app.put('/api/trade/update/:id', auth, async (req, res) => {
  try {
    const { stopLoss, takeProfit } = req.body;
    let trade = isDBConnected
      ? await Trade.findOne({ _id: req.params.id, userId: req.userId, status: 'OPEN' })
      : memTrades.find(t => String(t._id) === String(req.params.id) && String(t.userId) === String(req.userId) && t.status === 'OPEN');
    if (!trade) return res.status(404).json({ message: 'Trade not found or already closed' });

    if (stopLoss !== undefined && stopLoss !== null && stopLoss !== '') {
      const sl = roundPrice(trade.symbol, parseFloat(stopLoss));
      if (trade.type === 'BUY' && sl >= livePrices[trade.symbol]) return res.status(400).json({ message: 'For BUY, SL must be below current price' });
      if (trade.type === 'SELL' && sl <= livePrices[trade.symbol]) return res.status(400).json({ message: 'For SELL, SL must be above current price' });
      trade.stopLoss = sl;
    } else if (stopLoss === null || stopLoss === '') {
      trade.stopLoss = null;
    }

    if (takeProfit !== undefined && takeProfit !== null && takeProfit !== '') {
      const tp = roundPrice(trade.symbol, parseFloat(takeProfit));
      if (trade.type === 'BUY' && tp <= livePrices[trade.symbol]) return res.status(400).json({ message: 'For BUY, TP must be above current price' });
      if (trade.type === 'SELL' && tp >= livePrices[trade.symbol]) return res.status(400).json({ message: 'For SELL, TP must be below current price' });
      trade.takeProfit = tp;
    } else if (takeProfit === null || takeProfit === '') {
      trade.takeProfit = null;
    }

    if (isDBConnected) await trade.save();
    res.json({ message: 'TP/SL Updated', trade });
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

app.get('/api/trades/open', auth, async (req, res) => {
  let trades = isDBConnected
    ? await Trade.find({ userId: req.userId, status: 'OPEN' }).sort({ createdAt: -1 })
    : memTrades.filter(t => String(t.userId) === String(req.userId) && t.status === 'OPEN');
  trades.forEach(t => t.profit = calculateProfit(t.symbol, t.type, t.lot, t.openPrice, livePrices[t.symbol]));
  res.json(trades);
});

app.get('/api/trades/history', auth, async (req, res) => {
  let trades = isDBConnected
    ? await Trade.find({ userId: req.userId, status: 'CLOSED' }).sort({ closedAt: -1 }).limit(50)
    : memTrades.filter(t => String(t.userId) === String(req.userId) && t.status === 'CLOSED').sort((a, b) => b.closedAt - a.closedAt).slice(0, 50);
  res.json(trades);
});

app.get('/api/history/daily', auth, async (req, res) => {
  try {
    let trades = isDBConnected
      ? await Trade.find({ userId: req.userId, status: 'CLOSED' }).sort({ closedAt: -1 }).lean()
      : memTrades.filter(t => String(t.userId) === String(req.userId) && t.status === 'CLOSED');
    const byDay = {};
    let totalProfit = 0;
    let totalWins = 0;
    let totalLosses = 0;
    let totalTrades = trades.length;
    for (let t of trades) {
      const d = t.closedAt ? new Date(t.closedAt) : new Date(t.createdAt);
      const key = d.toISOString().slice(0, 10);
      if (!byDay[key]) byDay[key] = { date: key, profit: 0, wins: 0, losses: 0, trades: 0, winProfit: 0, lossProfit: 0 };
      byDay[key].profit += t.profit;
      byDay[key].trades += 1;
      if (t.profit >= 0) {
        byDay[key].wins += 1;
        byDay[key].winProfit += t.profit;
        totalWins++;
      } else {
        byDay[key].losses += 1;
        byDay[key].lossProfit += t.profit;
        totalLosses++;
      }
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
      label: d.date === new Date().toISOString().slice(0, 10) ? 'Today' : d.date
    }));
    const todayKey = new Date().toISOString().slice(0, 10);
    const today = byDay[todayKey] || { date: todayKey, profit: 0, trades: 0, wins: 0, losses: 0 };
    res.json({
      todayProfit: parseFloat(today.profit.toFixed(4)),
      todayTrades: today.trades,
      todayWins: today.wins,
      todayLosses: today.losses,
      totalProfit: parseFloat(totalProfit.toFixed(4)),
      totalWins,
      totalLosses,
      totalTrades,
      winRate: totalTrades ? Math.round((totalWins / totalTrades) * 100) : 0,
      days
    });
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
});

app.get('/api/leaderboard', auth, async (req, res) => {
  let users = isDBConnected
    ? await User.find({}).sort({ totalProfit: -1 }).limit(10).select('name balance totalProfit totalDeposit')
    : memUsers.sort((a, b) => b.totalProfit - a.totalProfit).slice(0, 10);
  res.json(users.map((u, i) => ({
    rank: i + 1,
    name: u.name,
    balance: u.balance,
    totalProfit: u.totalProfit,
    badge: i === 0 ? '👑 KING' : i === 1 ? '🥈' : i === 2 ? '🥉' : '⭐'
  })));
});

app.get('/api/admin/users', auth, adminOnly, async (req, res) => {
  let users = isDBConnected
    ? await User.find({}).sort({ createdAt: -1 }).select('-password')
    : memUsers;
  let tradesCount = isDBConnected ? await Trade.countDocuments({}) : memTrades.length;
  let totalBalance = users.reduce((s, u) => s + u.balance, 0);
  res.json({
    totalUsers: users.length,
    totalTrades: tradesCount,
    totalBalance: parseFloat(totalBalance.toFixed(2)),
    users
  });
});

app.delete('/api/admin/user/:id', auth, adminOnly, async (req, res) => {
  if (isDBConnected) {
    await User.findByIdAndDelete(req.params.id);
    await Trade.deleteMany({ userId: req.params.id });
  } else {
    memUsers = memUsers.filter(u => String(u._id) !== String(req.params.id));
    memTrades = memTrades.filter(t => String(t.userId) !== String(req.params.id));
  }
  res.json({ message: 'User deleted' });
});

app.post('/api/admin/bonus', auth, adminOnly, async (req, res) => {
  const { userId, amount } = req.body;
  const user = await getUserById(userId);
  if (!user) return res.status(404).json({ message: 'User not found' });
  user.balance += parseFloat(amount);
  if (isDBConnected) await user.save();
  res.json({ message: `Gave $${amount} bonus to ${user.name}` });
});


app.listen(process.env.PORT || 3000, () => console.log(`Server is running on port ${process.env.PORT}`));