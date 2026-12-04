CREATE TABLE IF NOT EXISTS shops (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  tagline TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  merchantName TEXT NOT NULL DEFAULT '',
  paymentQrKey TEXT NOT NULL DEFAULT '',
  paymentQrDataUrl TEXT NOT NULL DEFAULT '',
  wechatWebhook TEXT NOT NULL DEFAULT '',
  merchantUsername TEXT,
  usernameNorm TEXT UNIQUE,
  passwordSalt TEXT,
  passwordHash TEXT,
  demoAccount INTEGER NOT NULL DEFAULT 0,
  createdAt TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  shopId TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '其他',
  price REAL NOT NULL,
  unit TEXT NOT NULL DEFAULT '件',
  stock INTEGER NOT NULL DEFAULT 0,
  emoji TEXT NOT NULL DEFAULT '🛍️',
  image TEXT NOT NULL DEFAULT '',
  imageUrl TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS products_shop_idx ON products(shopId, active);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  shopId TEXT NOT NULL REFERENCES shops(id),
  customerName TEXT NOT NULL,
  phone TEXT NOT NULL,
  address TEXT NOT NULL,
  guest TEXT NOT NULL,
  subtotal REAL NOT NULL,
  total REAL NOT NULL,
  paymentStatus TEXT NOT NULL,
  fulfillmentStatus TEXT NOT NULL,
  createdAt TEXT NOT NULL,
  reportedPaidAt TEXT,
  paidAt TEXT,
  shippedAt TEXT,
  confirmationNonce TEXT
);
CREATE INDEX IF NOT EXISTS orders_shop_created_idx ON orders(shopId, createdAt);

CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  orderId TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  shopId TEXT NOT NULL,
  productId TEXT NOT NULL,
  name TEXT NOT NULL,
  unit TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  unitPrice REAL NOT NULL,
  lineTotal REAL NOT NULL,
  emoji TEXT NOT NULL DEFAULT '🛍️'
);
CREATE INDEX IF NOT EXISTS order_items_order_idx ON order_items(orderId);

CREATE TABLE IF NOT EXISTS sessions (
  tokenHash TEXT PRIMARY KEY,
  shopId TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  expiresAt INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON sessions(expiresAt);

INSERT OR IGNORE INTO shops
  (id, slug, name, tagline, address, merchantName, demoAccount, createdAt)
VALUES
  ('shop-linli-01', 'linli-fresh', '小日子鲜选', '把今天的新鲜，送到家门口', '吉隆坡 · Mont Kiara', '小日子鲜选店主', 1, '2026-12-02T00:00:00+00:00');

INSERT OR IGNORE INTO products (id, shopId, name, category, price, unit, stock, emoji, image, description) VALUES
  ('p-avocado', 'shop-linli-01', '墨西哥牛油果', '水果', 12.9, '2 粒', 32, '🥑', 'photo-1523049673857-eb18f1d7b578', '奶油般绵密，刚好成熟'),
  ('p-strawberry', 'shop-linli-01', '香甜草莓', '水果', 18.8, '盒 / 250g', 18, '🍓', 'photo-1464965911861-746a04b4bca6', '颗颗鲜红，酸甜多汁'),
  ('p-tomato', 'shop-linli-01', '有机樱桃番茄', '蔬菜', 9.5, '盒 / 300g', 25, '🍅', 'photo-1546094096-0df4bcaaa337', '自然种植，清甜爽口'),
  ('p-greens', 'shop-linli-01', '本地嫩菠菜', '蔬菜', 6.8, '把', 40, '🥬', 'photo-1576045057995-568f588f82fb', '清晨采摘，翠绿鲜嫩'),
  ('p-milk', 'shop-linli-01', '鲜牛乳', '乳品', 14.9, '瓶 / 1L', 20, '🥛', 'photo-1563636619-e9143da7973b', '醇厚香浓，每日冷藏'),
  ('p-eggs', 'shop-linli-01', '自由放养鸡蛋', '乳品', 13.5, '盒 / 10 枚', 16, '🥚', 'photo-1506976785307-8732e854ad03', '谷物喂养，营养好蛋'),
  ('p-bread', 'shop-linli-01', '手作酸种面包', '烘焙', 16.0, '条', 12, '🍞', 'photo-1585478259715-876acc5be8eb', '每日现烤，外脆内软'),
  ('p-orange', 'shop-linli-01', '新奇士橙', '水果', 10.8, '袋 / 4 粒', 28, '🍊', 'photo-1547514701-42782101795e', '阳光甜橙，清新多汁');
