const SESSION_COOKIE = 'market_session';
const SESSION_SECONDS = 12 * 60 * 60;

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers }
});
const fail = (message, status = 400) => json({ error: message }, status);
const isoNow = () => new Date().toISOString();
const randomHex = (bytes = 16) => [...crypto.getRandomValues(new Uint8Array(bytes))].map(x => x.toString(16).padStart(2, '0')).join('');
const toHex = bytes => [...new Uint8Array(bytes)].map(x => x.toString(16).padStart(2, '0')).join('');
const fromHex = value => new Uint8Array((value.match(/.{1,2}/g) || []).map(x => parseInt(x, 16)));
const cents = value => Math.round((Number(value) + Number.EPSILON) * 100);
const money = value => cents(value) / 100;
const encodeImagePath = key => key ? `/uploads/${encodeURIComponent(key)}` : '';


function publicShop(row) {
  if (!row) return null;

  let categoryDiscounts = {};

  try {
    categoryDiscounts = JSON.parse(row.categoryDiscounts || '{}');
  } catch {
    categoryDiscounts = {};
  }

  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    tagline: row.tagline,
    address: row.address,
    merchantName: row.merchantName,
    paymentQrDataUrl: row.paymentQrDataUrl || '',
    paymentQr1DataUrl: row.paymentQr1DataUrl || row.paymentQrDataUrl || '',
    paymentQr2DataUrl: row.paymentQr2DataUrl || '',
    paymentQr3DataUrl: row.paymentQr3DataUrl || '',
    paymentQr4DataUrl: row.paymentQr4DataUrl || '',
    exchangeRate: Number(row.exchangeRate || 1.61),
    categoryDiscounts,

    // 商家配送费设置
    deliveryTier1Limit: Number(row.deliveryTier1Limit || 0),
    deliveryTier1Fee: Number(row.deliveryTier1Fee || 0),
    deliveryTier2Limit: Number(row.deliveryTier2Limit || 0),
    deliveryTier2Fee: Number(row.deliveryTier2Fee || 0)
  };
}

function publicProduct(row) {
  return {
    id: row.id, name: row.name, category: row.category, price: Number(row.price),
    unit: row.unit, stock: Number(row.stock), emoji: row.emoji,
    image: row.image, imageUrl: row.imageUrl, description: row.description,
    active: Boolean(row.active),
    isArchived: Number(row.isArchived || 0)
  };
}

function orderRow(row, items) {
  return {
    id: row.id, shopId: row.shopId, customerName: row.customerName,
    phone: row.phone, address: row.address, guest: row.guest,
    subtotal: Number(row.subtotal),
    deliveryFee: Number(row.deliveryFee || 0),
    total: Number(row.total),
    exchangeRateSnapshot: Number(row.exchangeRateSnapshot || 1.61),
    rmbTotalSnapshot: Number(row.rmbTotalSnapshot || 0),
    paymentStatus: row.paymentStatus, fulfillmentStatus: row.fulfillmentStatus,
    createdAt: row.createdAt, reportedPaidAt: row.reportedPaidAt,
    paidAt: row.paidAt, shippedAt: row.shippedAt, items
  };
}

async function loadOrder(db, id) {
  const row = await db.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first();
  if (!row) return null;
  const result = await db.prepare('SELECT * FROM order_items WHERE orderId = ? ORDER BY id').bind(id).all();
  const items = (result.results || []).map(item => ({
    productId: item.productId, name: item.name, unit: item.unit,
    quantity: Number(item.quantity), unitPrice: Number(item.unitPrice),
    lineTotal: Number(item.lineTotal), emoji: item.emoji
  }));
  return orderRow(row, items);
}

async function allOrders(db, shopId) {
  const result = await db.prepare(`SELECT o.*, oi.id AS itemRowId, oi.productId AS itemProductId,
      oi.name AS itemName, oi.unit AS itemUnit, oi.quantity AS itemQuantity,
      oi.unitPrice AS itemUnitPrice, oi.lineTotal AS itemLineTotal, oi.emoji AS itemEmoji
    FROM orders o LEFT JOIN order_items oi ON oi.orderId = o.id
    WHERE o.shopId = ? ORDER BY o.createdAt DESC, oi.id`)
    .bind(shopId).all();
  const orders = new Map();
  for (const row of result.results || []) {
    if (!orders.has(row.id)) orders.set(row.id, orderRow(row, []));
    if (row.itemRowId != null) orders.get(row.id).items.push({
      productId: row.itemProductId, name: row.itemName, unit: row.itemUnit,
      quantity: Number(row.itemQuantity), unitPrice: Number(row.itemUnitPrice),
      lineTotal: Number(row.itemLineTotal), emoji: row.itemEmoji
    });
  }
  return [...orders.values()];
}

function cookieValue(request, name) {
  const cookie = request.headers.get('Cookie') || '';
  const part = cookie.split(';').map(value => value.trim()).find(value => value.startsWith(`${name}=`));
  return part ? decodeURIComponent(part.slice(name.length + 1)) : '';
}

async function digestHex(value) {
  return toHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
}

async function passwordHash(password, saltHex) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: fromHex(saltHex), iterations: 100000 }, key, 256);
  return toHex(bits);
}

function sameString(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function createSession(db, shopId) {
  const token = randomHex(32);
  await db.prepare('INSERT INTO sessions (tokenHash, shopId, expiresAt) VALUES (?, ?, ?)')
    .bind(await digestHex(token), shopId, Math.floor(Date.now() / 1000) + SESSION_SECONDS).run();
  return token;
}

function sessionCookie(token) {
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${SESSION_SECONDS}`;
}

function expiredCookie() {
  return `${SESSION_COOKIE}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`;
}

async function currentShop(request, env) {
  const token = cookieValue(request, SESSION_COOKIE);
  if (!token) return null;
  const row = await env.DB.prepare(`SELECT shops.* FROM sessions
    JOIN shops ON shops.id = sessions.shopId
    WHERE sessions.tokenHash = ? AND sessions.expiresAt > ?`)
    .bind(await digestHex(token), Math.floor(Date.now() / 1000)).first();
  return row || null;
}

async function readBody(request) {
  const raw = await request.text();
  if (raw.length > 1_000_000) throw new Error('请求内容过大');
  try { return raw ? JSON.parse(raw) : {}; }
  catch { throw new Error('请求格式无效'); }
}

function validWebhook(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === 'qyapi.weixin.qq.com'
      && url.pathname === '/cgi-bin/webhook/send' && Boolean(url.searchParams.get('key'))
      && !url.username && !url.password && !url.hash && value.length <= 500;
  } catch { return false; }
}

async function sendOrderNotification(shop, order) {
  const webhook = shop.wechatWebhook || '';
  if (!webhook) return { sent: false, configured: false };
  if (!validWebhook(webhook)) return { sent: false, configured: true };
  const itemLines = order.items.map(item => `• ${item.name} × ${item.quantity} — ¥${Number(item.lineTotal).toFixed(2)}`);
  const content = [
    `【新订单待处理】${shop.name}`, `订单号：${order.id}`,
    `访客：${order.guest} / ${order.customerName}`, `电话：${order.phone}`,
    `配送地址：${order.address}`, '商品：', ...itemLines,
    `合计：¥${Number(order.total).toFixed(2)}`,
    '收款状态：待商家自行核对到账', '请在商家后台查看订单并自行核对到账。'
  ].join('\n');
  try {
    const response = await fetch(webhook, {
      method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ msgtype: 'text', text: { content } }), signal: AbortSignal.timeout(4500)
    });
    const result = await response.json();
    return { sent: response.ok && result.errcode === 0, configured: true };
  } catch { return { sent: false, configured: true }; }
}

function cleanProduct(source, id = randomHex(10)) {
  const price = Number(source.price);
  const stock = Math.floor(Number(source.stock));
  return {
    id, name: String(source.name || '').trim().slice(0, 80),
    category: String(source.category || '其他').trim().slice(0, 30) || '其他',
    price: Number.isFinite(price) ? money(price) : 0,
    unit: String(source.unit || '件').trim().slice(0, 30) || '件',
    stock: Number.isFinite(stock) ? Math.max(0, stock) : 0,
    emoji: String(source.emoji || '🛍️').slice(0, 8),
    image: String(source.image || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 100),
    imageUrl: String(source.imageUrl || '').slice(0, 240),
    description: String(source.description || '').trim().slice(0, 120),
    active: source.active !== false
  };
}

async function storeImage(dataUrl) {
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!match) throw new Error('请选择 PNG、JPG 或 WebP 图片');
  let binary;
  try { binary = atob(match[2]); } catch { throw new Error('图片格式无效'); }
  if (binary.length > 650 * 1024) throw new Error('图片请压缩到 650KB 以下');
  return `data:image/${match[1]};base64,${match[2]}`;
}

async function ensureMerchant(request, env) {
  const shop = await currentShop(request, env);
  return shop ? { shop } : { response: fail('请先登录商家后台', 401) };
}

async function handleGet(request, env, path, url) {
  if (path === '/healthz') return json({ ok: true });
  if (path === '/api/store') {
    const slug = url.searchParams.get('shop');
    const shop = slug
      ? await env.DB.prepare('SELECT * FROM shops WHERE slug = ?').bind(slug).first()
      : await env.DB.prepare('SELECT * FROM shops ORDER BY demoAccount DESC, createdAt ASC LIMIT 1').first();
    if (!shop) return fail('店铺不存在', 404);
    const result = await env.DB.prepare('SELECT * FROM products WHERE shopId = ? AND active = 1 AND isArchived = 0 ORDER BY rowid DESC').bind(shop.id).all();
    return json({ shop: publicShop(shop), products: (result.results || []).map(publicProduct) });
  }
  if (!path.startsWith('/api/admin/')) return fail('接口不存在', 404);
  const auth = await ensureMerchant(request, env);
  if (auth.response) return auth.response;
  const { shop } = auth;
  if (path === '/api/admin/me') return json({ shop: publicShop(shop), wechatConfigured: Boolean(shop.wechatWebhook) });
  if (path === '/api/admin/products') {
    const result = await env.DB.prepare('SELECT * FROM products WHERE shopId = ? ORDER BY rowid DESC').bind(shop.id).all();
    return json({ products: (result.results || []).map(publicProduct) });
  }
  if (path === '/api/admin/orders') {
  const orders = await allOrders(env.DB, shop.id);

  const completedCountResult = await env.DB.prepare(
    `SELECT COUNT(*) AS total
     FROM orders
     WHERE shopId = ? AND fulfillmentStatus = 'completed'`
  ).bind(shop.id).first();

  return json({
    orders,
    completedCount: Number(completedCountResult?.total || 0)
  });
}
  return fail('后台接口不存在', 404);
}

async function register(payload, env) {
  const shopName = String(payload.shopName || '').trim().slice(0, 80);
  const username = String(payload.username || '').trim();
  const password = String(payload.password || '');
  const address = String(payload.address || '').trim().slice(0, 120);
  if (!shopName || !/^[A-Za-z0-9_-]{4,32}$/.test(username) || password.length < 8)
    return fail('请填写店铺名称、4–32 位账号和至少 8 位密码');
  const usernameNorm = username.toLowerCase();
  const existing = await env.DB.prepare('SELECT id FROM shops WHERE usernameNorm = ?').bind(usernameNorm).first();
  if (existing) return fail('这个商家账号已被使用', 409);
  const id = `shop-${randomHex(6)}`;
  const slug = `store-${randomHex(5)}`;
  const salt = randomHex(16);
  const hash = await passwordHash(password, salt);
  const now = isoNow();
  await env.DB.prepare(`INSERT INTO shops
    (id, slug, name, tagline, address, merchantName, merchantUsername, usernameNorm, passwordSalt, passwordHash, demoAccount, createdAt)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`)
    .bind(id, slug, shopName, '欢迎来到我的店铺', address, shopName, username, usernameNorm, salt, hash, now).run();
  const token = await createSession(env.DB, id);
  return json({ ok: true, shop: publicShop({ id, slug, name: shopName, tagline: '欢迎来到我的店铺', address, merchantName: shopName }) }, 201, { 'Set-Cookie': sessionCookie(token) });
}

async function login(payload, env) {
  const usernameNorm = String(payload.username || '').trim().toLowerCase();
  const password = String(payload.password || '');
  const shop = await env.DB.prepare('SELECT * FROM shops WHERE usernameNorm = ?').bind(usernameNorm).first();
  if (!shop || !shop.passwordSalt || !shop.passwordHash) return fail('账号或密码不正确', 401);
  const supplied = await passwordHash(password, shop.passwordSalt);
  if (!sameString(supplied, shop.passwordHash)) return fail('账号或密码不正确', 401);
  const token = await createSession(env.DB, shop.id);
  return json({ ok: true, shop: publicShop(shop) }, 200, { 'Set-Cookie': sessionCookie(token) });
}

async function createOrder(payload, env) {
  const customerName = String(payload.customerName || '').trim().slice(0, 80);
  const phone = String(payload.phone || '').trim().slice(0, 40);
  const address = String(payload.address || '').trim().slice(0, 500);
  const lines = payload.items;
  if (!customerName || !phone || !address || !Array.isArray(lines) || !lines.length) return fail('请补充联系人、电话、配送地址和商品');
  if (lines.length > 50) return fail('商品种类过多');
  const shop = payload.shopSlug
    ? await env.DB.prepare('SELECT * FROM shops WHERE slug = ?').bind(String(payload.shopSlug).slice(0, 80)).first()
    : await env.DB.prepare('SELECT * FROM shops ORDER BY demoAccount DESC, createdAt ASC LIMIT 1').first();
  if (!shop) return fail('店铺不存在', 404);
  const requested = new Map();
  for (const line of lines) {
    const productId = String(line.productId || '');
    const quantity = Number(line.quantity);
    if (!productId || !Number.isInteger(quantity) || quantity < 1 || quantity > 99) return fail('商品信息已变化，请重新确认购物车');
    const combined = (requested.get(productId) || 0) + quantity;
    if (combined > 99) return fail('单件商品最多订购 99 件');
    requested.set(productId, combined);
  }
 const items = [];
let subtotalCents = 0;

// 读取商家设置的分类折扣
let categoryDiscounts = {};

try {
  categoryDiscounts = JSON.parse(shop.categoryDiscounts || '{}');
} catch {
  return fail('分类折扣设置无效，请联系商家');
}

if (
  !categoryDiscounts ||
  typeof categoryDiscounts !== 'object' ||
  Array.isArray(categoryDiscounts)
) {
  return fail('分类折扣设置无效，请联系商家');
}

for (const [productId, quantity] of requested) {
  const product = await env.DB.prepare(
    'SELECT * FROM products WHERE id = ? AND shopId = ? AND active = 1 AND isArchived = 0'
  )
    .bind(productId, shop.id)
    .first();

  if (!product) return fail('商品信息已变化，请重新确认购物车');
  if (quantity > Number(product.stock)) {
    return fail(`${product.name} 库存不足`, 409);
  }

  // 根据商品所属分类读取折扣，未设置则按原价计算
  const rawRate = categoryDiscounts[product.category];
  const discountRate =
    rawRate === undefined || rawRate === null || rawRate === ''
      ? 1
      : Number(rawRate);

  if (
    !Number.isFinite(discountRate) ||
    discountRate <= 0 ||
    discountRate > 1
  ) {
    return fail(`「${product.category}」分类折扣设置无效，请联系商家`);
  }

  const originalUnitCents = cents(product.price);
  const unitCents = Math.round(originalUnitCents * discountRate);

  subtotalCents += unitCents * quantity;

  items.push({
    productId: product.id,
    name: product.name,
    unit: product.unit,
    quantity,
    unitPrice: unitCents / 100,
    lineTotal: unitCents * quantity / 100,
    emoji: product.emoji
  });
}
    
    // 读取并计算商家设置的配送费
    const tier1Limit = Number(shop.deliveryTier1Limit || 0);
    const tier1Fee = Number(shop.deliveryTier1Fee || 0);
    const tier2Limit = Number(shop.deliveryTier2Limit || 0);
    const tier2Fee = Number(shop.deliveryTier2Fee || 0);

    if (
      !Number.isFinite(tier1Limit) ||
      !Number.isFinite(tier1Fee) ||
      !Number.isFinite(tier2Limit) ||
      !Number.isFinite(tier2Fee) ||
      tier1Limit < 0 ||
      tier1Fee < 0 ||
      tier2Limit < 0 ||
      tier2Fee < 0 ||
      (tier1Limit > 0 && tier2Limit <= tier1Limit)
    ) {
      return fail('配送费设置无效，请联系商家');
    }

    let deliveryFeeCents = 0;

    if (tier1Limit > 0 && subtotalCents / 100 < tier1Limit) {
      deliveryFeeCents = cents(tier1Fee);
    } else if (tier2Limit > 0 && subtotalCents / 100 < tier2Limit) {
      deliveryFeeCents = cents(tier2Fee);
    }

    const totalCents = subtotalCents + deliveryFeeCents;

    const exchangeRate = Number(shop.exchangeRate || 1.61);

    if (!Number.isFinite(exchangeRate) || exchangeRate <= 0) {
      return fail('店铺汇率设置无效，请联系商家');
    }

    const rmbTotalSnapshot = Math.round((totalCents / 100) * exchangeRate * 100) / 100;
    const now = isoNow();
    const id = `LL${Date.now().toString().slice(-8)}${randomHex(2).toUpperCase()}`;

    const order = {
      id,
      shopId: shop.id,
      customerName,
      phone,
      address,
      guest: `访客-${randomHex(4).toUpperCase()}`,
      subtotal: subtotalCents / 100,
      deliveryFee: deliveryFeeCents / 100,
      total: totalCents / 100,
      exchangeRateSnapshot: exchangeRate,
      rmbTotalSnapshot,
      paymentStatus: 'awaiting_transfer',
      fulfillmentStatus: 'new',
      createdAt: now,
      items
    };

    const statements = [
      env.DB.prepare(`INSERT INTO orders
        (id, shopId, customerName, phone, address, guest, subtotal, total, deliveryFee, exchangeRateSnapshot, rmbTotalSnapshot, paymentStatus, fulfillmentStatus, createdAt)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(
          id,
          shop.id,
          customerName,
          phone,
          address,
          order.guest,
          order.subtotal,
          order.total,
          order.deliveryFee,
          order.exchangeRateSnapshot,
          order.rmbTotalSnapshot,
          order.paymentStatus,
          order.fulfillmentStatus,
          now
        )
    ];
    statements.push(env.DB.prepare(`INSERT INTO order_items
      (orderId, shopId, productId, name, unit, quantity, unitPrice, lineTotal, emoji)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, shop.id, item.productId, item.name, item.unit, item.quantity, item.unitPrice, item.lineTotal, item.emoji));
  await env.DB.batch(statements);
  const notification = await sendOrderNotification(shop, order);
  return json({ order, notification }, 201);
}

async function uploadProduct(payload, shop, env, existing = null) {
  const product = cleanProduct({ ...(existing || {}), ...payload }, existing?.id);
  if (!product.name || !Number.isFinite(product.price) || product.price <= 0) return fail('商品名称和有效价格为必填项');
  if (!existing && !payload.imageDataUrl) return fail('请先上传商品图片');
  try {
    if (payload.imageDataUrl) product.imageUrl = await storeImage(payload.imageDataUrl);
  } catch (error) { return fail(error.message || '商品图片无效'); }
  const values = [product.name, product.category, product.price, product.unit, product.stock, product.emoji, product.image, product.imageUrl, product.description, product.active ? 1 : 0];
  if (existing) {
    await env.DB.prepare(`UPDATE products SET name=?, category=?, price=?, unit=?, stock=?, emoji=?, image=?, imageUrl=?, description=?, active=? WHERE id=? AND shopId=?`)
      .bind(...values, product.id, shop.id).run();
  } else {
    await env.DB.prepare(`INSERT INTO products (id, shopId, name, category, price, unit, stock, emoji, image, imageUrl, description, active)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(product.id, shop.id, ...values).run();
  }
  return json({ product });
}

async function handlePost(request, env, path) {
  let payload;
  try { payload = await readBody(request); }
  catch (error) { return fail(error.message); }
  if (path === '/api/admin/register') return register(payload, env);
  if (path === '/api/admin/login') return login(payload, env);
  if (path === '/api/admin/logout') {
    const token = cookieValue(request, SESSION_COOKIE);
    if (token) await env.DB.prepare('DELETE FROM sessions WHERE tokenHash = ?').bind(await digestHex(token)).run();
    return json({ ok: true }, 200, { 'Set-Cookie': expiredCookie() });
  }
  if (path === '/api/orders') return createOrder(payload, env);
  const reportMatch = /^\/api\/orders\/([^/]+)\/report-payment$/.exec(path);
  if (reportMatch) {
    const id = decodeURIComponent(reportMatch[1]);
    const row = await env.DB.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first();
    if (!row) return fail('订单不存在', 404);
    if (row.paymentStatus === 'awaiting_transfer') await env.DB.prepare(`UPDATE orders SET paymentStatus='awaiting_confirmation', reportedPaidAt=? WHERE id=?`)
      .bind(isoNow(), id).run();
    const updated = await env.DB.prepare('SELECT id, guest, total, exchangeRateSnapshot, rmbTotalSnapshot, paymentStatus FROM orders WHERE id = ?').bind(id).first();
    return json({ order: updated });
  }

  if (!path.startsWith('/api/admin/')) return fail('接口不存在', 404);
  const auth = await ensureMerchant(request, env);
  if (auth.response) return auth.response;
  const { shop } = auth;
  if (path === '/api/admin/products') return uploadProduct(payload, shop, env);
  if (path === '/api/admin/shop/test-notification') {
    if (!shop.wechatWebhook) return fail('请先保存企业微信群机器人 Webhook');
    const testOrder = { id: '测试通知', guest: '演示访客', customerName: '通知测试', phone: '-', address: '这是一条后台测试通知。', items: [{ name: '微信通知设置成功', quantity: 1, lineTotal: 0 }], total: 0 };
    const result = await sendOrderNotification(shop, testOrder);
    return result.sent ? json({ ok: true }) : fail('微信未确认收到通知，请检查 Webhook 后重试', 502);
  }
 const actionMatch = /^\/api\/admin\/orders\/([^/]+)\/(ship|confirm-payment|complete)$/.exec(path);
  if (actionMatch) {
    const id = decodeURIComponent(actionMatch[1]);
    const action = actionMatch[2];
    const row = await env.DB.prepare('SELECT * FROM orders WHERE id = ? AND shopId = ?').bind(id, shop.id).first();
    if (!row) return fail('订单不存在', 404);
   if (action === 'ship') {
  if (row.paymentStatus !== 'paid') {
    return fail('收款确认后才能发货', 409);
  }

  await env.DB.prepare(
    `UPDATE orders SET fulfillmentStatus='shipped', shippedAt=? WHERE id=? AND shopId=?`
  ).bind(isoNow(), id, shop.id).run();

} else if (action === 'complete') {

  // 只有已付款、已发货的订单才能完成
  if (row.paymentStatus !== 'paid') {
    return fail('只有已确认收款的订单才能完成', 409);
  }

  if (row.fulfillmentStatus !== 'shipped') {
    return fail('只有已发货的订单才能标记为完成', 409);
  }

  await env.DB.prepare(
    `UPDATE orders SET fulfillmentStatus='completed' WHERE id=? AND shopId=? AND fulfillmentStatus='shipped'`
  ).bind(id, shop.id).run();

} else {
      if (!['awaiting_transfer', 'awaiting_confirmation'].includes(row.paymentStatus)) return fail('该订单当前不能确认收款', 409);
      const claim = await env.DB.prepare(`UPDATE orders SET paymentStatus='confirming' WHERE id=? AND shopId=? AND paymentStatus IN ('awaiting_transfer','awaiting_confirmation')`)
        .bind(id, shop.id).run();
      if (claim.meta?.changes !== 1) return fail('该订单当前不能确认收款', 409);
      const items = await env.DB.prepare('SELECT * FROM order_items WHERE orderId = ?').bind(id).all();
      const reserved = [];
      for (const item of items.results || []) {
        const update = await env.DB.prepare('UPDATE products SET stock=stock-? WHERE id=? AND shopId=? AND stock>=?')
          .bind(item.quantity, item.productId, shop.id, item.quantity).run();
        if (update.meta?.changes !== 1) {
          if (reserved.length) await env.DB.batch(reserved.map(reservedItem => env.DB.prepare('UPDATE products SET stock=stock+? WHERE id=? AND shopId=?')
            .bind(reservedItem.quantity, reservedItem.productId, shop.id)));
          await env.DB.prepare('UPDATE orders SET paymentStatus=? WHERE id=? AND shopId=? AND paymentStatus=\'confirming\'')
            .bind(row.paymentStatus, id, shop.id).run();
          return fail(`${item.name} 库存不足，请先联系顾客处理`, 409);
        }
        reserved.push(item);
      }
      await env.DB.prepare(`UPDATE orders SET paymentStatus='paid', paidAt=? WHERE id=? AND shopId=?`)
        .bind(isoNow(), id, shop.id).run();
    }
    return json({ order: await loadOrder(env.DB, id) });
  }
  return fail('后台接口不存在', 404);
}

async function handlePatch(request, env, path) {
  let payload;
  try { payload = await readBody(request); }
  catch (error) { return fail(error.message); }
  const auth = await ensureMerchant(request, env);
  if (auth.response) return auth.response;
  const { shop } = auth;
  const productMatch = /^\/api\/admin\/products\/([^/]+)$/.exec(path);
  if (productMatch) {
    const id = decodeURIComponent(productMatch[1]);
    const row = await env.DB.prepare('SELECT * FROM products WHERE id=? AND shopId=?').bind(id, shop.id).first();
    if (!row) return fail('商品不存在', 404);
    if (payload.isArchived !== undefined) {
  const isArchived = Number(payload.isArchived);

  if (![0, 1].includes(isArchived)) {
    return fail('归档状态无效');
  }

  await env.DB.prepare(
    'UPDATE products SET isArchived = ? WHERE id = ? AND shopId = ?'
  ).bind(isArchived, id, shop.id).run();

  return json({ ok: true });
}
    return uploadProduct(payload, shop, env, publicProduct(row));
  }
  if (path === '/api/admin/shop') {
    let paymentQrDataUrl = shop.paymentQrDataUrl || '';
    if (typeof payload.paymentQrDataUrl === 'string') {
      if (!payload.paymentQrDataUrl) paymentQrDataUrl = '';
      else {
        try { paymentQrDataUrl = await storeImage(payload.paymentQrDataUrl); }
        catch (error) { return fail(error.message || '收款二维码无效'); }
      }
    }
        const paymentQrFields = {};

    for (let i = 1; i <= 4; i++) {
      const field = `paymentQr${i}DataUrl`;
      let qr = shop[field] || (i === 1 ? shop.paymentQrDataUrl || '' : '');

      if (typeof payload[field] === 'string') {
        if (!payload[field]) {
          qr = '';
        } else {
          try {
            qr = await storeImage(payload[field]);
          } catch (error) {
            return fail(error.message || `第 ${i} 个收款二维码无效`);
          }
        }
      }

      paymentQrFields[field] = qr;
    }
    let webhook = shop.wechatWebhook || '';
    if (typeof payload.wechatWebhook === 'string') {
      webhook = payload.wechatWebhook.trim();
      if (webhook && !validWebhook(webhook)) return fail('请粘贴企业微信群机器人的完整 Webhook 地址');
    }
    const exchangeRate = payload.exchangeRate !== undefined
  ? Number(payload.exchangeRate)
  : Number(shop.exchangeRate || 1.61);

if (!Number.isFinite(exchangeRate) || exchangeRate <= 0) {
  return fail('汇率必须是大于 0 的有效数字');
}
  let categoryDiscounts = {};

try {
  categoryDiscounts =
    payload.categoryDiscounts !== undefined
      ? payload.categoryDiscounts
      : JSON.parse(shop.categoryDiscounts || '{}');
} catch {
  return fail('分类折扣设置格式无效');
}

if (
  !categoryDiscounts ||
  typeof categoryDiscounts !== 'object' ||
  Array.isArray(categoryDiscounts)
) {
  return fail('分类折扣设置格式无效');
}

for (const [category, value] of Object.entries(categoryDiscounts)) {
  const rate = Number(value);

  if (
    !category.trim() ||
    !Number.isFinite(rate) ||
    rate <= 0 ||
    rate > 1
  ) {
    return fail(`「${category}」分类折扣必须大于 0 且不能超过 1`);
  }
}
    // 读取商家配送费设置
    const deliveryTier1Limit = payload.deliveryTier1Limit !== undefined
      ? Number(payload.deliveryTier1Limit)
      : Number(shop.deliveryTier1Limit || 0);

    const deliveryTier1Fee = payload.deliveryTier1Fee !== undefined
      ? Number(payload.deliveryTier1Fee)
      : Number(shop.deliveryTier1Fee || 0);

    const deliveryTier2Limit = payload.deliveryTier2Limit !== undefined
      ? Number(payload.deliveryTier2Limit)
      : Number(shop.deliveryTier2Limit || 0);

    const deliveryTier2Fee = payload.deliveryTier2Fee !== undefined
      ? Number(payload.deliveryTier2Fee)
      : Number(shop.deliveryTier2Fee || 0);

    if (
      ![deliveryTier1Limit, deliveryTier1Fee, deliveryTier2Limit, deliveryTier2Fee].every(Number.isFinite) ||
      deliveryTier1Limit < 0 ||
      deliveryTier1Fee < 0 ||
      deliveryTier2Limit < 0 ||
      deliveryTier2Fee < 0 ||
      (deliveryTier1Limit > 0 && deliveryTier2Limit <= deliveryTier1Limit)
    ) {
      return fail('配送费设置无效，请检查金额和免邮门槛');
    }
    const name = payload.name ? String(payload.name).trim().slice(0, 80) : shop.name;
    const tagline = payload.tagline ? String(payload.tagline).trim().slice(0, 120) : shop.tagline;
    const address = payload.address ? String(payload.address).trim().slice(0, 120) : shop.address;
      // 保留旧版接口兼容：旧版单二维码对应第 1 个二维码
    if (
      typeof payload.paymentQrDataUrl === 'string' &&
      typeof payload.paymentQr1DataUrl !== 'string'
    ) {
      paymentQrFields.paymentQr1DataUrl = paymentQrDataUrl;
    }

    // 同步旧字段，避免旧版付款页面失效
    paymentQrDataUrl = paymentQrFields.paymentQr1DataUrl;

    await env.DB.prepare(`
      UPDATE shops SET
        name=?,
        tagline=?,
        address=?,
        paymentQrDataUrl=?,
        paymentQr1DataUrl=?,
        paymentQr2DataUrl=?,
        paymentQr3DataUrl=?,
        paymentQr4DataUrl=?,
        wechatWebhook=?,
                exchangeRate=?,
        categoryDiscounts=?,
        deliveryTier1Limit=?,
        deliveryTier1Fee=?,
        deliveryTier2Limit=?,
        deliveryTier2Fee=?
      WHERE id=?
    `).bind(
      name,
      tagline,
      address,
      paymentQrDataUrl,
      paymentQrFields.paymentQr1DataUrl,
      paymentQrFields.paymentQr2DataUrl,
      paymentQrFields.paymentQr3DataUrl,
      paymentQrFields.paymentQr4DataUrl,
      webhook,
           exchangeRate,
      JSON.stringify(categoryDiscounts),
      deliveryTier1Limit,
      deliveryTier1Fee,
      deliveryTier2Limit,
      deliveryTier2Fee,
      shop.id
    ).run();
  return json({
  shop: publicShop({
    ...shop,
    name,
    tagline,
    address,
    paymentQrDataUrl,
        ...paymentQrFields,
    exchangeRate,
    categoryDiscounts: JSON.stringify(categoryDiscounts)
  }),
  wechatConfigured: Boolean(webhook)
});
  }
  return fail('后台接口不存在', 404);
}


async function handleDelete(request, env, path) {
  const auth = await ensureMerchant(request, env);
  if (auth.response) return auth.response;

  // 清理当前商家的已完成订单
  if (path === '/api/admin/orders/cleanup') {

    // 先统计当前商家的已完成订单
    const countResult = await env.DB.prepare(
      `SELECT COUNT(*) AS total
       FROM orders
       WHERE shopId = ? AND fulfillmentStatus = 'completed'`
    ).bind(auth.shop.id).first();

    const completedCount = Number(countResult?.total || 0);

    // 必须达到 60 条才能清理
    if (completedCount < 60) {
      return fail('已完成订单不足 60 条，暂时不能清理', 409);
    }

    // 先删除已完成订单的商品明细，再删除订单本身
    await env.DB.batch([
      env.DB.prepare(
        `DELETE FROM order_items
         WHERE shopId = ?
         AND orderId IN (
           SELECT id FROM orders
           WHERE shopId = ? AND fulfillmentStatus = 'completed'
         )`
      ).bind(auth.shop.id, auth.shop.id),

      env.DB.prepare(
        `DELETE FROM orders
         WHERE shopId = ? AND fulfillmentStatus = 'completed'`
      ).bind(auth.shop.id)
    ]);

    return json({
      ok: true,
      deleted: completedCount
    });
  }
  
  const match = /^\/api\/admin\/products\/([^/]+)$/.exec(path);
  if (!match) return fail('后台接口不存在', 404);

  const id = decodeURIComponent(match[1]);

  const result = await env.DB.prepare(
    'DELETE FROM products WHERE id = ? AND shopId = ?'
  ).bind(id, auth.shop.id).run();

  return json({
    ok: true,
    deleted: result.meta?.changes > 0
  });
}

export async function onRequest(context) {
  const { request, env } = context;
  if (!env.DB) return fail('Cloudflare D1 绑定尚未配置', 503);
  const url = new URL(request.url);
  let path;
  try { path = decodeURIComponent(url.pathname); }
  catch { return fail('请求路径无效'); }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    const origin = request.headers.get('Origin');
    if (origin && origin !== url.origin) return fail('请求来源不匹配', 403);
  }
  try {
    if (request.method === 'GET' || request.method === 'HEAD') return handleGet(request, env, path, url);
    if (request.method === 'POST') return handlePost(request, env, path);
    if (request.method === 'PATCH') return handlePatch(request, env, path);
    if (request.method === 'DELETE') return handleDelete(request, env, path);
    return fail('不支持的请求方法', 405);
  } catch (error) {
    console.error('API request failed', path, error?.message || error);
    return fail('服务器暂时无法处理请求，请稍后重试', 500);
  }
}
