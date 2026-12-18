const state = {
  shop: null, products: [], cart: new Map(), category: '全部',
  admin: false, adminPage: 'overview', adminProducts: [], orders: [], wechatConfigured: false,
  recentOrder: null
};
const $ = (selector, parent = document) => parent.querySelector(selector);
const $$ = (selector, parent = document) => [...parent.querySelectorAll(selector)];
const money = value => `RM${Number(value || 0).toFixed(2)}`;
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) },
    credentials: 'same-origin'
  });
 const raw = await response.text();
let data;

try {
  data = raw ? JSON.parse(raw) : {};
} catch {
  throw new Error(
    `服务器返回了非 JSON 内容（HTTP ${response.status}）：${raw.slice(0, 200)}`
  );
}

if (!response.ok) {
  throw new Error(data.error || `请求失败（HTTP ${response.status}）`);
}

return data;
}

function toast(message) {
  const element = $('#toast');
  element.textContent = message;
  element.classList.add('visible');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => element.classList.remove('visible'), 2600);
}

function setMode(admin) {
  state.admin = admin;
  $('#storefront').classList.toggle('hidden', admin);
  $('#admin-shell').classList.toggle('hidden', !admin);
  const url = new URL(location.href);
  if (admin) url.searchParams.set('admin', '1');
  else { url.searchParams.delete('admin'); if (state.shop?.slug) url.searchParams.set('shop', state.shop.slug); }
  history.replaceState({}, '', url);
  if (admin) checkAdminSession(); else refreshStore().catch(error => toast(error.message));
}

function imageFor(product) {
  if (product.imageUrl) return product.imageUrl;
  if (!product.image) return '';
  return `https://images.unsplash.com/${encodeURIComponent(product.image)}?auto=format&fit=crop&w=650&q=80`;
}

function renderCategories() {
  const categories = ['全部', ...new Set(state.products.map(p => p.category))];
  $('#category-tabs').innerHTML = categories.map(category => `<button class="category-tab ${state.category === category ? 'active' : ''}" data-category="${escapeHtml(category)}">${escapeHtml(category)}${category === '全部' ? `<span>${state.products.length}</span>` : ''}</button>`).join('');
}

let productSearchKeyword = '';
function renderProducts() {
 const keyword = productSearchKeyword.trim().toLowerCase();

const products = state.products.filter(p => {
  const matchCategory = state.category === '全部' || p.category === state.category;

  const matchKeyword =
    !keyword ||
    String(p.name || '').toLowerCase().includes(keyword) ||
    String(p.description || '').toLowerCase().includes(keyword) ||
    String(p.category || '').toLowerCase().includes(keyword);

  return matchCategory && matchKeyword;
});
  $('#product-grid').innerHTML = products.length ? products.map((p, index) => {
    const quantity = state.cart.get(p.id) || 0;
    const image = imageFor(p);
    return `<article class="product-card" style="--card-index:${index}">
      <div class="product-image ${image ? '' : 'no-image'}">${image ? `<img src="${image}" alt="${escapeHtml(p.name)}" loading="lazy" onerror="this.remove();this.parentElement.classList.add('no-image')">` : ''}<span class="product-emoji">${escapeHtml(p.emoji || '🛍️')}</span>${p.stock < 6 ? '<span class="low-stock">少量现货</span>' : ''}<button class="quick-add" data-add="${p.id}" aria-label="加入购物袋">${quantity ? `${quantity}　+` : '+'}</button></div>
      <div class="product-info"><span class="product-category">${escapeHtml(p.category)}</span><h3>${escapeHtml(p.name)}</h3><p>${escapeHtml(p.description || '一切好物，店主精选')}</p><div class="product-price">
  ${hasCategoryDiscount(p)
    ? `
      <s class="original-price">${money(p.price)}</s>
      <b class="discounted-price">${money(discountedPrice(p))}</b>
    `
    : `<b>${money(p.price)}</b>`
  }
  <span>/ ${escapeHtml(p.unit)}</span>
</div>
</div>
    </article>`;
  }).join('') : `<div class="no-products"><span>🧺</span><b>这个分类暂时没有商品</b><small>店主正在准备新鲜好物</small></div>`;
}
// 商品搜索功能
document.addEventListener('input', event => {
  if (event.target.id === 'product-search-input') {
    productSearchKeyword = event.target.value;
    renderProducts();
  }
});

// 清空搜索内容
document.addEventListener('click', event => {
  if (event.target.closest('#clear-product-search')) {
    const searchInput = $('#product-search-input');

    if (searchInput) {
      searchInput.value = '';
    }

    productSearchKeyword = '';
    renderProducts();
  }
});

// 商品图片放大弹窗
function openProductImage(src, alt = '') {
  const overlay = document.createElement('div');
  overlay.className = 'product-image-modal';
  overlay.innerHTML = `
    <button class="product-image-close" aria-label="关闭">&times;</button>
    <img src="${src}" alt="">
  `;

  overlay.querySelector('img').alt = alt;

  overlay.addEventListener('click', (event) => {
    if (
      event.target === overlay ||
      event.target.classList.contains('product-image-close')
    ) {
      overlay.remove();
    }
  });

  document.body.appendChild(overlay);
}
// 收款二维码全屏放大
function openPaymentQr(src, alt = '') {
  const overlay = document.createElement('div');
  overlay.className = 'payment-qr-fullscreen';

  overlay.innerHTML = `
    <button class="payment-qr-close" aria-label="关闭">&times;</button>
    <img src="${src}" alt="">
    <small>长按二维码可尝试保存图片</small>
  `;

  overlay.querySelector('img').alt = alt;

  overlay.addEventListener('click', event => {
    if (
      event.target === overlay ||
      event.target.classList.contains('payment-qr-close')
    ) {
      overlay.remove();
    }
  });

  document.body.appendChild(overlay);
}
// 点击商品图片时打开大图
document.addEventListener('click', function (event) {
  const img = event.target.closest('.product-image img');

  if (!img) return;

  event.stopPropagation();
  openProductImage(img.src, img.alt);
});
// 点击收款二维码，全屏放大
document.addEventListener('click', function (event) {
  const img = event.target.closest('.clickable-payment-qr');

  if (!img) return;

  openPaymentQr(img.src, img.alt);
});
function categoryDiscountRate(category) {
  const map = state.shop?.categoryDiscounts || {};
  const rate = Number(map[category]);

  if (!Number.isFinite(rate) || rate <= 0 || rate > 1) {
    return 1;
  }

  return rate;
}

function discountedPrice(product) {
  return Number(product.price || 0) *
    categoryDiscountRate(product.category);
}

function hasCategoryDiscount(product) {
  return categoryDiscountRate(product.category) < 1;
}
function cartProducts() {
  return [...state.cart.entries()].map(([id, quantity]) => ({ product: state.products.find(p => p.id === id), quantity })).filter(row => row.product);
}
function renderCart() {
  const lines = cartProducts();
  const count = lines.reduce((sum, row) => sum + row.quantity, 0);

  const total = lines.reduce(
    (sum, row) => sum + discountedPrice(row.product) * row.quantity,
    0
  );
    // 根据折扣后的商品小计计算配送费
  const tier1Limit = Number(state.shop?.deliveryTier1Limit || 0);
  const tier1Fee = Number(state.shop?.deliveryTier1Fee || 0);
  const tier2Limit = Number(state.shop?.deliveryTier2Limit || 0);
  const tier2Fee = Number(state.shop?.deliveryTier2Fee || 0);

  let deliveryFee = 0;

  if (tier1Limit > 0 && total < tier1Limit) {
    deliveryFee = tier1Fee;
  } else if (tier2Limit > 0 && total < tier2Limit) {
    deliveryFee = tier2Fee;
  }

  const finalTotal = total + deliveryFee;

  $('#cart-count').textContent = count;
  $('#panel-count').textContent = `(${count})`;
  $('#empty-cart').classList.toggle('hidden', count > 0);
  $('#cart-summary').classList.toggle('hidden', count === 0);

  $('#cart-lines').innerHTML = lines.map(({ product: p, quantity }) => {
    const isDiscounted = hasCategoryDiscount(p);
    const unitPrice = discountedPrice(p);

    return `
      <div class="cart-line">
        <span class="cart-line-emoji">${escapeHtml(p.emoji || '🛍️')}</span>

        <div class="cart-line-main">
          <b>${escapeHtml(p.name)}</b>

          <small>
            ${isDiscounted
              ? `<s>${money(p.price)}</s>
                 <b class="discounted-cart-price" style="color:#1b8a4b;">
                   ${money(unitPrice)}
                 </b>`
              : `<b>${money(unitPrice)}</b>`
            }
            / ${escapeHtml(p.unit)}
          </small>
        </div>

        <div class="quantity-stepper">
          <button data-qty="${p.id}" data-delta="-1" aria-label="减少">−</button>
          <span>${quantity}</span>
          <button data-qty="${p.id}" data-delta="1" aria-label="增加">+</button>
        </div>
      </div>
    `;
  }).join('');

  $('#subtotal').textContent = money(total);

  const deliveryLabel = $('#cart-delivery-label span:last-child');
  if (deliveryLabel) {
    deliveryLabel.textContent = deliveryFee === 0
      ? '免配送费'
      : money(deliveryFee);
  }

    const freeShippingHint = $('#free-shipping-hint');

  if (freeShippingHint) {
    const hintText = freeShippingHint.querySelector('span:last-child');

    if (tier2Limit > 0 && total < tier2Limit) {
      hintText.textContent = `再购买 ${money(tier2Limit - total)} 即可免配送费`;
    } else if (tier2Limit > 0 && total >= tier2Limit) {
      hintText.textContent = '已达到免配送费门槛';
    } else {
      hintText.textContent = '商家暂未设置免配送门槛';
    }
  }
  $('#cart-total').textContent = money(finalTotal);
}

function addToCart(id, delta = 1) {
  const product = state.products.find(p => p.id === id);
  if (!product) return;
  const next = Math.max(0, (state.cart.get(id) || 0) + delta);
  if (next > Number(product.stock)) return toast(`${product.name} 库存只有 ${product.stock} ${product.unit}`);
  if (next) state.cart.set(id, next); else state.cart.delete(id);
  renderProducts(); renderCart();
}

function closeModal() {
  $('#modal-backdrop').classList.add('hidden');
  $('#modal').innerHTML = '';
}
function showModal(html, className = '') {
  const modal = $('#modal');
  modal.className = `modal ${className}`.trim();
  modal.innerHTML = html;
  $('#modal-backdrop').classList.remove('hidden');
}

function openCheckout() {
  const lines = cartProducts();
  if (!lines.length) return toast('先选几样喜欢的商品吧');
const total = lines.reduce(
  (sum, row) => sum + discountedPrice(row.product) * row.quantity,
  0
);
  const tier1Limit = Number(state.shop?.deliveryTier1Limit || 0);
const tier1Fee = Number(state.shop?.deliveryTier1Fee || 0);
const tier2Limit = Number(state.shop?.deliveryTier2Limit || 0);
const tier2Fee = Number(state.shop?.deliveryTier2Fee || 0);

let deliveryFee = 0;

if (tier1Limit > 0 && total < tier1Limit) {
  deliveryFee = tier1Fee;
} else if (tier2Limit > 0 && total < tier2Limit) {
  deliveryFee = tier2Fee;
}

const finalTotal = total + deliveryFee;
  showModal(`<button class="modal-close" data-close>×</button><span class="eyebrow">A FEW DETAILS</span><h2>填写配送信息</h2><p class="modal-lede">不用注册，留个收货方式就可以。</p><form id="checkout-form" class="checkout-form"><label>收货人<input name="customerName" required maxlength="80" placeholder="怎么称呼你"></label><label>联系电话<input name="phone" required maxlength="40" inputmode="tel" placeholder="方便店主联系你"></label><label>配送地址<textarea name="address" required maxlength="500" rows="3" placeholder="街道、楼栋、门牌号"></textarea></label><p class="customer-data-note">提交订单后，店主会收到订单和配送信息；若店铺已开启微信通知，也会同步发送到商家的企业微信群。</p><div class="checkout-total-row"><span>商品小计</span><b>${money(total)}</b></div>
<div class="checkout-total-row"><span>配送费</span><b>${deliveryFee === 0 ? '免配送费' : money(deliveryFee)}</b></div>
<div class="checkout-total-row"><span>订单合计</span><b>${money(finalTotal)} / RMB${(finalTotal * Number(state.shop.exchangeRate || 1.61)).toFixed(2)}</b></div><div class="direct-pay-note"><span>↗</span><span><b>直接向商家付款</b><small>下单后展示商家收款码，不经过平台代收。</small></span></div><button class="primary-button" type="submit">确认订单并查看收款码 <span>→</span></button></form>`);
  $('#checkout-form').addEventListener('submit', submitOrder);
}

async function submitOrder(event) {
  event.preventDefault();
  const button = $('button[type="submit"]', event.currentTarget);
  button.disabled = true; button.innerHTML = '正在创建订单…';
  try {
    const form = new FormData(event.currentTarget);
    const input = Object.fromEntries(form.entries());
    input.shopSlug = state.shop.slug;
    input.items = cartProducts().map(({ product, quantity }) => ({ productId: product.id, quantity }));
    const { order, notification } = await api('/api/orders', { method: 'POST', body: JSON.stringify(input) });
    state.recentOrder = order;
    state.cart.clear(); renderCart(); renderProducts();
    openPayment(order, notification);
  } catch (error) {
    toast(error.message); button.disabled = false; button.innerHTML = '确认订单并查看收款码 <span>→</span>';
  }
}

function openPayment(order, notification = {}) {
 const paymentQrs = [
  state.shop.paymentQr1DataUrl || state.shop.paymentQrDataUrl || '',
  state.shop.paymentQr2DataUrl || '',
  state.shop.paymentQr3DataUrl || '',
  state.shop.paymentQr4DataUrl || ''
].filter(Boolean);

let selectedPaymentQr = 0;
  const notice = notification.sent ? '已在顾客提交订单时通知商家企业微信群。' : notification.configured ? '订单已保存，但企业微信通知发送失败；商家可在后台查看订单。' : '订单已保存；商家尚未配置企业微信通知。';
  showModal(`<button class="modal-close" data-close>×</button><span class="eyebrow">ORDER ${escapeHtml(order.id)}</span><h2>请向商家付款</h2><p class="modal-lede">转账金额请与订单合计一致。款项直接进入商家账户。</p><div class="order-notice-status ${notification.sent ? 'sent' : ''}">${escapeHtml(notice)}</div><div class="payment-order-amount">
 <small>实际应付金额</small>
<b style="font-size:24px;">
  ${money(order.total)} / RMB${Number(order.rmbTotalSnapshot || 0).toFixed(2)}
</b>
<span>收款方：${escapeHtml(state.shop.name)}</span>
</div><div class="merchant-pay-code ${paymentQrs.length ? '' : 'missing'}">
  ${paymentQrs.length ? `
    <div class="payment-account-options">
      <b>请选择收款账户</b>
      <p class="payment-contact-notice">
  付款后请选择联系方式添加店主微信确认订单，否则订单可能失效
      </p>
      <div class="payment-account-list">
        ${paymentQrs.map((qr, index) => `
          <label class="payment-account-option">
            <input
              type="radio"
              name="customer-payment-account"
              value="${index}"
              ${index === selectedPaymentQr ? 'checked' : ''}
            >
            <span>${index === 3 ? '联系方式' : `收款账户 ${index + 1}`}</span>
          </label>
        `).join('')}
      </div>
    </div>
    <img
      id="customer-payment-qr"
      src="${paymentQrs[selectedPaymentQr]}"
      alt="商家收款二维码"
      class="clickable-payment-qr"
    >
    <small>点击二维码放大，长按可尝试保存</small>
  ` : `
    <div class="qr-empty">⌑</div>
    <b>商家尚未设置收款码</b>
    <small>请联系店主，或稍后再试</small>
  `}
</div><div class="payment-howto"><span class="step-number">1</span><span>使用银行 App 或电子钱包扫描上方商家收款码</span><span class="step-number">2</span><span>商家已收到新订单提醒，付款后会自行核对到账</span></div><div class="payment-demo-note">此页面不会验证银行到账。店主核对收款后，订单才会进入备货。</div><button class="primary-button ${paymentQrs.length ? '' : 'disabled-button'}" id="report-transfer" ${paymentQrs.length ? '' : 'disabled'}>我已转账（可选）<span>→</span></button><button class="secondary-modal-button" data-close>稍后再付</button>`);
   $$('input[name="customer-payment-account"]').forEach(input => {
    input.addEventListener('change', () => {
  selectedPaymentQr = Number(input.value);
  const selectedQr = paymentQrs[selectedPaymentQr];
      const qrImage = $('#customer-payment-qr');

      if (qrImage && selectedQr) {
        qrImage.src = selectedQr;
      }
    });
  });
  $('#report-transfer')?.addEventListener('click', async event => {
    const button = event.currentTarget; button.disabled = true; button.textContent = '正在通知店主…';
    try {
      const result = await api(`/api/orders/${encodeURIComponent(order.id)}/report-payment`, { method: 'POST', body: '{}' });
      openPaymentConfirmation(result.order);
    } catch (error) { toast(error.message); button.disabled = false; }
  });
}

function openPaymentConfirmation(order) {
  showModal(`<div class="success-icon">✓</div><span class="eyebrow">THANK YOU</span><h2>转账反馈已记录</h2><p class="modal-lede">店主已在提交订单时收到提醒，会自行核对是否到账。</p><div class="confirmation-details"><div><span>订单号</span><b>${escapeHtml(order.id)}</b></div><div><span>访客身份</span><b>${escapeHtml(order.guest)}</b></div><div><span>订单金额</span><b>${money(order.total)} / 约 RMB${Number(order.rmbTotalSnapshot || 0).toFixed(2)}</b></div><div><span>收款状态</span><b class="status-waiting">待商家确认</b></div></div><button class="primary-button" data-close>好的 <span>✓</span></button>`);
}

async function refreshStore() {
  const slug = new URLSearchParams(location.search).get('shop');
  const { shop, products } = await api(`/api/store${slug ? `?shop=${encodeURIComponent(slug)}` : ''}`);
  state.shop = shop; state.products = products;
  document.title = `${shop.name} · 把美好送到家`;
 $('#brand-name').textContent = '每日精选';
 $('#admin-brand-name').textContent = '每日精选';
 $('#sidebar-shop-name').textContent = '每日精选';
  $('#store-location-label').textContent = shop.address || '配送区域待设置';
  $('#storefront .hero-copy > p').innerHTML = `${escapeHtml(shop.tagline || '把最好的送到家门口')}<br class="desktop-only">挑好您喜欢的，我们替你打包。`;
  $('#storefront h1').innerHTML = `把今天的每一份商品<br><em>送到家门口。</em>`;
  renderCategories(); renderProducts(); renderCart();
}

function statusText(order) {
  if (order.paymentStatus === 'awaiting_transfer') return ['待确认收款', 'status-waiting'];
  if (order.paymentStatus === 'awaiting_confirmation') return ['待确认收款', 'status-waiting'];
  if (order.paymentStatus === 'paid' && order.fulfillmentStatus === 'shipped') return ['已发货', 'status-done'];
  if (order.paymentStatus === 'paid') return ['待备货', 'status-paid'];
  return ['已取消', 'status-cancelled'];
}
function dateText(value) { return new Date(value).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }); }

async function checkAdminSession() {
  $('#login-screen').classList.add('hidden'); $('#dashboard').classList.add('hidden');
  try {
    const { shop, wechatConfigured } = await api('/api/admin/me');
    state.shop = shop;
    state.wechatConfigured = wechatConfigured;
    await loadAdminData();
    $('#dashboard').classList.remove('hidden');
    renderAdminPage();
  } catch {
    $('#login-screen').classList.remove('hidden');
  }
}

async function loadAdminData() {
  const [productsResult, ordersResult] = await Promise.all([
    api('/api/admin/products'),
    api('/api/admin/orders')
  ]);

  state.adminProducts = productsResult.products;
  state.orders = ordersResult.orders;
  state.completedCount = Number(ordersResult.completedCount || 0);

  $('#pending-badge').textContent =
    state.orders.filter(o => o.paymentStatus !== 'paid').length;

  // 每家店铺独立记录提醒状态
  const reminderKey = `completed-orders-50-${state.shop.id}`;
  const cleanupKey = `completed-orders-cleanup-${state.shop.id}`;

  // 达到 50 条，提醒导出 PDF
  if (state.completedCount >= 50 && state.completedCount < 60) {
    if (!localStorage.getItem(reminderKey)) {
      alert('提醒：已完成订单达到 50 条！请尽快导出订单 PDF 备份。');
      localStorage.setItem(reminderKey, '1');
    }
  }

  // 达到 60 条，自动清理已完成订单
  if (state.completedCount >= 60) {
    if (!localStorage.getItem(cleanupKey)) {
      localStorage.setItem(cleanupKey, '1');

      try {
        const result = await api('/api/admin/orders/cleanup', {
          method: 'DELETE'
        });

        alert(`已自动清理 ${result.deleted} 条已完成订单。`);

        localStorage.removeItem(reminderKey);
        localStorage.removeItem(cleanupKey);

        // 重新读取订单
        await loadAdminData();

      } catch (error) {
        localStorage.removeItem(cleanupKey);
        toast(`订单自动清理失败：${error.message}`);
      }
    }
  }
}
const adminLabels = { overview: '经营概览', orders: '订单管理', products: '商品管理', store: '店铺二维码' };
function renderAdminPage() {
  $$('.side-nav [data-page]').forEach(button => button.classList.toggle('active', button.dataset.page === state.adminPage));
  $('#crumb-page').textContent = adminLabels[state.adminPage];
  const content = $('#admin-content');
  if (state.adminPage === 'overview') content.innerHTML = overviewMarkup();
  if (state.adminPage === 'orders') content.innerHTML = ordersMarkup();
  if (state.adminPage === 'products') content.innerHTML = productsMarkup();
  if (state.adminPage === 'store') content.innerHTML = storeMarkup();
  wireAdminActions();
}

function overviewMarkup() {
  const paid = state.orders.filter(o => o.paymentStatus === 'paid');
  const gross = paid.reduce((sum, order) => sum + order.total, 0);
  const waiting = state.orders.filter(o => o.paymentStatus !== 'paid').length;
  const newOrders = state.orders.filter(o => o.paymentStatus === 'paid' && o.fulfillmentStatus === 'new').length;
  const latest = state.orders.slice(0, 5);
  return `<div class="page-heading"><div><span class="eyebrow">TUESDAY · YOUR STORE AT A GLANCE</span><h1>您好，我们伟大的店主老板 <span>☀</span></h1><p>今天也为邻里准备一点新鲜。</p></div><button class="primary-button compact" data-page="products">＋ 上架商品</button></div>
    <div class="metric-grid"><article class="metric-card"><span>累计收款 <i>↗</i></span><b>${money(gross)}</b><small>顾客直接转入商家账户</small><div class="metric-spark green-spark">〰</div></article><article class="metric-card"><span>全部订单 <i>▤</i></span><b>${state.orders.length}</b><small>包含待付款和已完成订单</small><div class="metric-spark peach-spark">↗</div></article><article class="metric-card"><span>待确认收款 <i>◷</i></span><b>${waiting}</b><small>核对转账后即可备货</small><div class="metric-spark blue-spark">⌁</div></article><article class="metric-card"><span>待备货订单 <i>▱</i></span><b>${newOrders}</b><small>收款确认后安排配送</small><div class="metric-spark lilac-spark">✳</div></article></div>
    <div class="admin-grid-two"><section class="admin-card recent-card"><div class="card-heading"><div><span class="eyebrow">LATEST ACTIVITY</span><h2>最近订单</h2></div><button class="link-button" data-page="orders">查看全部 →</button></div>${latest.length ? `<div class="recent-list">${latest.map(order => { const [label, cls] = statusText(order); return `<div class="recent-row"><span class="order-dot">${escapeHtml(order.items[0]?.emoji || '🛍️')}</span><div class="recent-order-main"><b>${escapeHtml(order.customerName)} <small>${escapeHtml(order.guest)}</small></b><span>${escapeHtml(order.id)} · ${dateText(order.createdAt)}</span></div><div class="recent-order-side"><b>${money(order.total)}</b><span class="status ${cls}">${label}</span></div></div>`; }).join('')}</div>` : `<div class="admin-empty"><span>🧺</span><b>还没有订单</b><small>分享店铺二维码，迎接第一位顾客吧。</small></div>`}</section><section class="admin-card quick-card"><span class="eyebrow">QUICK ACTIONS</span><h2>今天想做什么？</h2><button data-page="products"><span class="quick-icon green">＋</span><span><b>添加商品</b><small>编辑名称、价格与库存</small></span><i>→</i></button><button data-page="store"><span class="quick-icon peach">⌑</span><span><b>分享店铺二维码</b><small>让顾客扫码进入你的店</small></span><i>→</i></button><div class="fee-note">顾客转账到你设置的收款码。平台不代收，也不扣佣金。</div></section></div>`;
}

function ordersMarkup() {
  const orders = state.orders;
  return `<div class="page-heading"><div><span class="eyebrow">ORDERS</span><h1>订单管理</h1><p>收到新订单提醒后，核对到账再确认收款。</p></div><div style="display:flex;gap:8px;flex-wrap:wrap;">
  <button class="outline-button" id="export-orders-pdf">
    ↓ 导出订单 PDF
  </button>
  <button class="outline-button" id="refresh-orders">
    ↻ 刷新订单
  </button>
</div></div>

<div class="admin-card" style="margin-bottom:16px;padding:16px;">
  <span>已完成订单数量</span>
  <b style="font-size:26px;margin-left:12px;">
    ${Number(state.completedCount || 0)}
  </b>
  <small style="display:block;color:#888;margin-top:5px;">
    达到 50 条时提醒导出，达到 60 条时启动清理确认流程。
  </small>
</div>

<div class="filter-row"><button class="order-filter active" data-filter="all">全部订单 <span>${orders.length}</span></button><button class="order-filter" data-filter="pending">待确认收款 <span>${orders.filter(o => o.paymentStatus !== 'paid').length}</span></button><button class="order-filter" data-filter="paid">已收款 <span>${orders.filter(o => o.paymentStatus === 'paid').length}</span></button></div><div class="orders-list" id="orders-list">${orders.length ? orders.map(orderCard).join('') : `<div class="admin-card admin-empty"><span>🧺</span><b>暂无订单</b><small>顾客下单后会显示在这里。</small></div>`}</div>`;
}
function orderCard(order) {
  const [label, cls] = statusText(order);
  const canConfirm = order.paymentStatus !== 'paid';
  const canShip = order.paymentStatus === 'paid' && order.fulfillmentStatus === 'new';
  const canComplete = order.paymentStatus === 'paid' && order.fulfillmentStatus === 'shipped';
  return `<article class="order-card" data-payment="${order.paymentStatus}"><div class="order-card-top"><div><span class="order-number">${escapeHtml(order.id)}</span><span class="order-time">${dateText(order.createdAt)}</span></div><span class="status ${cls}">${label}</span></div><div class="order-card-body"><div class="order-customer"><b>${escapeHtml(order.customerName)} <small>${escapeHtml(order.guest)}</small></b><span>☎ ${escapeHtml(order.phone)}</span><span>⌖ ${escapeHtml(order.address)}</span></div><div class="order-items">${order.items.map(item => `<div><span>${escapeHtml(item.emoji)} ${escapeHtml(item.name)} × ${item.quantity}</span><b>${money(item.lineTotal)}</b></div>`).join('')}</div></div><div class="order-card-bottom"><span>${order.items.length}种商品 / ${order.items.reduce((sum, item) => sum + Number(item.quantity || 0), 0)}件物品 · ${order.paymentStatus === 'awaiting_transfer' ? '新订单，请核对收款账户' : order.paymentStatus === 'awaiting_confirmation' ? '顾客报告已转账，请核对到账' : '已确认收款'}</span><b>订单合计 ${money(order.total)}</b>${canConfirm ? `<button class="primary-button tiny" data-order-action="confirm-payment" data-id="${order.id}">确认已收款</button>` : ''}${canShip ? `<button class="primary-button tiny" data-order-action="ship" data-id="${order.id}">标记已发货</button>` : ''}${canComplete ? `<button class="primary-button tiny" data-order-action="complete" data-id="${order.id}">完成订单</button>` : ''}</div></article>`;
}

    
function productsMarkup() {
  const products = state.adminProducts;
  const normalProducts = products.filter(p => Number(p.isArchived || 0) === 0);
  const archivedProducts = products.filter(p => Number(p.isArchived || 0) === 1);

  return `
    <div class="page-heading">
      <div>
        <span class="eyebrow">YOUR CATALOG</span>
        <h1>商品管理</h1>
        <p>管理商品、库存、上下架和归档。</p>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
  <button class="primary-button compact" id="add-product">＋ 添加商品</button>
  <button class="primary-button compact" id="bulk-add-products">⇧ 批量上传（最多5个）</button>
</div>
    </div>

    <div class="product-admin-summary">
      <span>店铺商品 <b>${normalProducts.length}</b></span>
      <span>在售中 <b>${normalProducts.filter(p => p.active !== false).length}</b></span>
      <span>暂停销售 <b>${normalProducts.filter(p => p.active === false).length}</b></span>
      <span>已归档 <b>${archivedProducts.length}</b></span>
    </div>

    <div class="admin-product-grid">
      ${products.length ? products.map(p => {
        const image = imageFor(p);
        const archived = Number(p.isArchived || 0) === 1;

        return `
          <article class="admin-product-card">
            <div class="admin-product-image ${image ? '' : 'no-image'}">
              ${image ? `<img src="${image}" alt="">` : ''}
              <span>${escapeHtml(p.emoji || '🛍️')}</span>
              <span class="product-state ${archived || p.active === false ? 'off' : ''}">
                ${archived ? '已归档' : p.active === false ? '已下架' : '在售'}
              </span>
            </div>

            <div class="admin-product-body">
              <span class="product-category">
                ${escapeHtml(p.category)} · 库存 ${p.stock}
              </span>
              <h3>${escapeHtml(p.name)}</h3>
              <p>${escapeHtml(p.description || p.unit)}</p>

              <div class="admin-product-bottom">
                <b>${money(p.price)} <small>/ ${escapeHtml(p.unit)}</small></b>

                <div>
                 ${`
  <button class="icon-action" data-edit-product="${p.id}" title="编辑商品">✎</button>
  <button class="icon-action" data-toggle-product="${p.id}" title="上下架">${p.active === false ? '↥' : '⊖'}</button>
  <button class="icon-action" data-delete-product="${p.id}" title="永久删除商品">🗑</button>
`}
                </div>
              </div>
            </div>
          </article>
        `;
      }).join('') : `
        <div class="admin-empty">
          <span>🧺</span>
          <b>还没有商品</b>
          <small>点击添加商品，开始经营店铺。</small>
        </div>
      `}
    </div>
  `;
}

function storeMarkup() {
  const shareUrl = `${location.origin}${location.pathname}?shop=${encodeURIComponent(state.shop.slug)}`;
  const qrUrl = `https://quickchart.io/qr?size=240&margin=2&text=${encodeURIComponent(shareUrl)}`;
  const paymentQrs = [
  state.shop.paymentQr1DataUrl || state.shop.paymentQrDataUrl || '',
  state.shop.paymentQr2DataUrl || '',
  state.shop.paymentQr3DataUrl || '',
  state.shop.paymentQr4DataUrl || ''
];
  return `<div class="page-heading"><div><span class="eyebrow">YOUR STORE</span><h1>店铺二维码</h1><p>顾客扫码进店选购；付款码由顾客直接转账给你。</p></div></div>
    <div class="store-settings-grid">
      <section class="admin-card store-profile-card"><span class="eyebrow">STORE PROFILE</span><h2>店铺资料</h2><form id="shop-form" class="shop-settings-form"><label>店铺名称<input name="name" value="${escapeHtml(state.shop.name)}" required maxlength="80"></label><label>店铺介绍<input name="tagline" value="${escapeHtml(state.shop.tagline)}" maxlength="120"></label><label>所在区域<input name="address" value="${escapeHtml(state.shop.address)}" maxlength="120"></label><label>人民币参考汇率（1 RM = 多少 RMB）<input name="exchangeRate" type="number" min="0.000001" step="0.000001" required value="${Number(state.shop.exchangeRate || 1.61)}"></label>
      <div class="category-discounts">
  <div class="category-discounts">
  <h3>配送费设置</h3>
  <p>根据顾客折扣后的商品小计，自动计算配送费用。</p>

  <div class="delivery-tier">
    <h4>第一档配送费</h4>
    <p>商品金额未满以下金额时，收取此配送费。</p>
    <label>
      未满（RM）
      <input name="deliveryTier1Limit" type="number" min="0" step="0.01"
        value="${Number(state.shop.deliveryTier1Limit || 0)}">
    </label>
    <label>
      配送费（RM）
      <input name="deliveryTier1Fee" type="number" min="0" step="0.01"
        value="${Number(state.shop.deliveryTier1Fee || 0)}">
    </label>
  </div>

  <div class="delivery-tier">
    <h4>第二档配送费</h4>
    <p>商品金额达到第一档门槛，但未满以下金额时，收取此配送费。</p>
    <label>
      满（RM）但未满（RM）
      <input name="deliveryTier2Limit" type="number" min="0" step="0.01"
        value="${Number(state.shop.deliveryTier2Limit || 0)}">
    </label>
    <label>
      配送费（RM）
      <input name="deliveryTier2Fee" type="number" min="0" step="0.01"
        value="${Number(state.shop.deliveryTier2Fee || 0)}">
    </label>
  </div>

  <div class="delivery-tier">
    <h4>第三档：免配送费</h4>
    <p>商品金额达到第二档门槛，即可免配送费。</p>
  </div>
</div>
      <div class="category-discounts">
  <h3>商品分类折扣</h3>
  <p>每个分类可以独立设置折扣，未设置则按原价销售。</p>

  ${[...new Set(state.adminProducts.map(p => p.category).filter(Boolean))].map(category => {
    const rate = Number(state.shop.categoryDiscounts?.[category] ?? 1);

    return `
      <label>
        ${escapeHtml(category)}（例如 8 折填写 0.8）
        <input
          type="number"
          min="0.01"
          max="1"
          step="0.01"
          value="${rate}"
          data-category-discount="${escapeHtml(category)}"
        >
      </label>
    `;
  }).join('')}
</div><button class="primary-button compact" type="submit">保存资料</button></form><div class="share-url-block"><span>店铺访问链接</span><div><input id="share-url" readonly value="${escapeHtml(shareUrl)}"><button id="copy-link">复制</button></div></div></section>
      <section class="admin-card qr-card"><span class="eyebrow">STORE ENTRY</span><h2>顾客扫码进店</h2><div class="store-qr-frame"><img src="${qrUrl}" alt="店铺二维码" loading="lazy"></div><p>扫码打开你的商品页面，顾客无需注册即可下单。</p><button class="outline-button" id="download-qr">下载店铺二维码</button><small class="qr-service-note">二维码图片由 QuickChart 生成，包含公开的店铺链接。</small></section>
      ${paymentQrs.map((qr, index) => `
  <section class="admin-card payment-code-card">
    <span class="eyebrow">DIRECT PAYMENT</span>
    <h2>收款账户 ${index + 1}</h2>
    <p>顾客可以选择使用这个二维码向你付款。</p>

    <div class="payment-code-preview ${qr ? '' : 'empty'}">
      ${qr
        ? `<img src="${qr}" alt="收款账户 ${index + 1} 二维码">`
        : `<span>⌑</span><b>还没有收款码</b><small>上传银行或电子钱包的收款二维码</small>`
      }
    </div>

    <div class="payment-code-actions">
      <label class="outline-button file-button">
        ${qr ? '更换收款码' : '上传收款码'}
        <input
          type="file"
          data-payment-qr-file="${index + 1}"
          accept="image/png,image/jpeg,image/webp"
          hidden
        >
      </label>

      ${qr ? `
        <button
          class="link-button danger"
          data-remove-payment-qr="${index + 1}"
        >移除</button>
      ` : ''}
    </div>

    <small class="upload-note">
      支持 PNG、JPG、WebP，图片不超过 650KB。
    </small>
  </section>
`).join('')}
      <section class="admin-card wechat-card"><span class="eyebrow">ORDER ALERTS</span><h2>企业微信新订单通知</h2><p>顾客提交订单时，自动向商家所在的企业微信群发送订单摘要。收款仍由商家自行核对。</p><div class="webhook-state ${state.wechatConfigured ? 'configured' : ''}"><i></i>${state.wechatConfigured ? '通知已配置 · Webhook 密钥不会显示' : '尚未配置通知地址'}</div><label for="wechat-webhook">群机器人 Webhook 地址</label><input id="wechat-webhook" type="url" placeholder="https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=…" autocomplete="off"><div class="wechat-actions"><button class="primary-button compact" id="save-wechat-webhook">${state.wechatConfigured ? '更新通知地址' : '保存并启用'}</button>${state.wechatConfigured ? '<button class="outline-button" id="test-wechat-webhook">发送测试消息</button><button class="link-button danger" id="remove-wechat-webhook">移除</button>' : ''}</div><small>消息包含订单号、顾客姓名、电话、配送地址、商品和金额。请将机器人加到商家接收通知的企业微信群。</small></section>
      <div class="direct-pay-banner"><span>↗</span><div><b>顾客直接付给商家</b><p>平台只提供下单与店铺展示。顾客扫码转账后，你在订单页核对到账，再确认收款并发货。</p></div></div>
    </div>`;
}

function wireAdminActions() {
  $$('[data-page]', $('#admin-content')).forEach(button => button.addEventListener('click', () => { state.adminPage = button.dataset.page; renderAdminPage(); }));
  $('#refresh-orders')?.addEventListener('click', async () => { try { await loadAdminData(); renderAdminPage(); toast('订单已更新'); } catch (e) { toast(e.message); } });
  // 导出已完成订单 PDF

// 导出已完成订单 PDF
$('#export-orders-pdf')?.addEventListener('click', () => {
  const completedOrders = state.orders.filter(
    order => order.fulfillmentStatus === 'completed'
  );

  if (!completedOrders.length) {
    return toast('目前没有已完成的订单可以导出');
  }

  if (!window.jspdf || !window.jspdf.jsPDF) {
    return toast('PDF 工具加载失败，请刷新页面后重试');
  }

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();

  doc.setFont('helvetica');
  doc.setFontSize(18);
  doc.text('Completed Orders Report', 14, 20);

  doc.setFontSize(10);
  doc.text(`Total completed orders: ${completedOrders.length}`, 14, 30);

  let y = 42;

  completedOrders.forEach((order, index) => {
    if (y > 245) {
      doc.addPage();
      y = 20;
    }

    doc.setFontSize(12);
    doc.text(`Order ${index + 1}: ${String(order.id)}`, 14, y);
    y += 8;

    doc.setFontSize(9);
    doc.text(`Date: ${String(dateText(order.createdAt))}`, 14, y);
    y += 6;
    doc.text(`Customer: ${String(order.customerName || '-')} (${String(order.guest || '-')})`, 14, y);
    y += 6;
    doc.text(`Phone: ${String(order.phone || '-')}`, 14, y);
    y += 6;

    const addressLines = doc.splitTextToSize(
      `Address: ${String(order.address || '-')}`, 180
    );
    doc.text(addressLines, 14, y);
    y += addressLines.length * 5 + 3;

    doc.text('Items:', 14, y);
    y += 6;

    order.items.forEach(item => {
      if (y > 275) {
        doc.addPage();
        y = 20;
      }

      const itemText = `${String(item.name)} x ${item.quantity} - RM ${Number(item.lineTotal || 0).toFixed(2)}`;
      const lines = doc.splitTextToSize(itemText, 180);
      doc.text(lines, 18, y);
      y += lines.length * 5 + 2;
    });

    y += 3;
    doc.setFontSize(11);
    doc.text(`Order Total: RM ${Number(order.total || 0).toFixed(2)}`, 14, y);
    y += 12;
  });

  doc.save('completed-orders.pdf');
  toast('已完成订单 PDF 已导出');
});

  $$('.order-filter').forEach(button => button.addEventListener('click', () => {
    $$('.order-filter').forEach(b => b.classList.toggle('active', b === button));
    const filter = button.dataset.filter;
    $$('.order-card', $('#orders-list')).forEach(card => { const visible = filter === 'all' || (filter === 'pending' ? card.dataset.payment !== 'paid' : card.dataset.payment === filter); card.classList.toggle('hidden', !visible); });
  }));
  $$('[data-order-action]').forEach(button => button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      await api(`/api/admin/orders/${encodeURIComponent(button.dataset.id)}/${button.dataset.orderAction}`, { method: 'POST', body: '{}' });
     await loadAdminData();
renderAdminPage();

const action = button.dataset.orderAction;

toast(
  action === 'ship'
    ? '订单已标记为发货'
    : action === 'complete'
      ? '订单已完成'
      : '已确认收款，可以安排备货'
);
    } catch (error) { toast(error.message); button.disabled = false; }
  }));
  $('#add-product')?.addEventListener('click', () => openProductEditor());
  $('#bulk-add-products')?.addEventListener('click', openBulkProductEditor);
  $$('[data-edit-product]').forEach(button => button.addEventListener('click', () => openProductEditor(state.adminProducts.find(p => p.id === button.dataset.editProduct))));
  $$('[data-toggle-product]').forEach(button => button.addEventListener('click', async () => {
    const product = state.adminProducts.find(p => p.id === button.dataset.toggleProduct);
    try { await api(`/api/admin/products/${product.id}`, { method: 'PATCH', body: JSON.stringify({ active: product.active === false }) }); await loadAdminData(); renderAdminPage(); toast(product.active === false ? '商品已上架' : '商品已下架'); }
    catch (error) { toast(error.message); }
  }));
// 归档商品

$$('[data-delete-product]').forEach(button => button.addEventListener('click', async () => {
  const product = state.adminProducts.find(
    p => p.id === button.dataset.deleteProduct
  );

  if (!product) return;

  if (!confirm(`⚠️ 确定要永久删除「${product.name}」吗？\n\n删除后无法恢复，请谨慎操作。`)) return;

  try {
    await api(`/api/admin/products/${product.id}`, {
      method: 'DELETE'
    });

    await loadAdminData();
    renderAdminPage();
    toast('商品已永久删除');
  } catch (error) {
    toast(error.message);
  }
}));


// 恢复商品
$$('[data-restore-product]').forEach(button => button.addEventListener('click', async () => {
  const product = state.adminProducts.find(
    p => p.id === button.dataset.restoreProduct
  );

  if (!product) return;

  if (!confirm(`确定要恢复「${product.name}」吗？`)) return;

  try {
    await api(`/api/admin/products/${product.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isArchived: 0 })
    });

    await loadAdminData();
    renderAdminPage();
    toast('商品已恢复');
  } catch (error) {
    toast(error.message);
  }
}));
$('#shop-form')?.addEventListener('submit', async event => {
  event.preventDefault();

  const data = Object.fromEntries(
    new FormData(event.currentTarget).entries()
  );

  // 收集每个分类的折扣率
   try {
  const categoryDiscounts = {};

  $$('[data-category-discount]').forEach(input => {
    const category = input.dataset.categoryDiscount;
    const rate = Number(input.value);

    if (!Number.isFinite(rate) || rate <= 0 || rate > 1) {
      throw new Error(`「${category}」折扣必须大于 0 且不能超过 1`);
    }

    categoryDiscounts[category] = rate;
  });

  data.categoryDiscounts = categoryDiscounts;

    const result = await api('/api/admin/shop', {
      method: 'PATCH',
      body: JSON.stringify(data)
    });

    state.shop = { ...state.shop, ...result.shop };

    $('#brand-name').textContent = state.shop.name;

    renderAdminPage();
    toast('店铺资料及分类折扣已保存');
  } catch (error) {
    toast(error.message);
  }
});
  $('#copy-link')?.addEventListener('click', async () => { try { await navigator.clipboard.writeText($('#share-url').value); toast('店铺链接已复制'); } catch { $('#share-url').select(); document.execCommand('copy'); toast('店铺链接已复制'); } });
  $('#download-qr')?.addEventListener('click', async () => {
    const img = $('.store-qr-frame img');
    try { const response = await fetch(img.src); const blob = await response.blob(); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `${state.shop.slug}-store-qr.png`; a.click(); URL.revokeObjectURL(url); }
    catch { window.open(img.src, '_blank', 'noopener'); }
  });
  $$('[data-payment-qr-file]').forEach(input => {
  input.addEventListener('change', async event => {
    const file = event.target.files?.[0];
    if (!file) return;

    const index = input.dataset.paymentQrFile;

    if (
      !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) ||
      file.size > 650 * 1024
    ) {
      return toast('请选择小于 650KB 的 PNG、JPG 或 WebP 图片');
    }

    const reader = new FileReader();

    reader.onload = async () => {
      try {
        const field = `paymentQr${index}DataUrl`;
        const result = await api('/api/admin/shop', {
          method: 'PATCH',
          body: JSON.stringify({ [field]: reader.result })
        });

        state.shop = { ...state.shop, ...result.shop };
        renderAdminPage();
        toast(`收款账户 ${index} 二维码已保存`);
      } catch (error) {
        toast(error.message);
      }
    };

    reader.readAsDataURL(file);
  });
});

$$('[data-remove-payment-qr]').forEach(button => {
  button.addEventListener('click', async () => {
    const index = button.dataset.removePaymentQr;
    const field = `paymentQr${index}DataUrl`;

    try {
      const result = await api('/api/admin/shop', {
        method: 'PATCH',
        body: JSON.stringify({ [field]: '' })
      });

      state.shop = { ...state.shop, ...result.shop };
      renderAdminPage();
      toast(`收款账户 ${index} 二维码已移除`);
    } catch (error) {
      toast(error.message);
    }
  });
});
  $('#save-wechat-webhook')?.addEventListener('click', async () => {
    const webhook = $('#wechat-webhook').value.trim();
    if (!webhook) return toast('请先粘贴企业微信群机器人的 Webhook 地址');
    try {
      const result = await api('/api/admin/shop', { method: 'PATCH', body: JSON.stringify({ wechatWebhook: webhook }) });
      state.shop = { ...state.shop, ...result.shop }; state.wechatConfigured = result.wechatConfigured;
      renderAdminPage(); toast('企业微信通知已启用');
    } catch (error) { toast(error.message); }
  });
  $('#test-wechat-webhook')?.addEventListener('click', async event => {
    event.currentTarget.disabled = true;
    try { await api('/api/admin/shop/test-notification', { method: 'POST', body: '{}' }); toast('测试消息已发送，请查看企业微信群'); }
    catch (error) { toast(error.message); }
    finally { event.currentTarget.disabled = false; }
  });
  $('#remove-wechat-webhook')?.addEventListener('click', async () => {
    try {
      const result = await api('/api/admin/shop', { method: 'PATCH', body: JSON.stringify({ wechatWebhook: '' }) });
      state.shop = { ...state.shop, ...result.shop }; state.wechatConfigured = false;
      renderAdminPage(); toast('企业微信通知已关闭');
    } catch (error) { toast(error.message); }
  });
}

function openProductEditor(product = null) {
  const editing = Boolean(product);
  const preview = product ? imageFor(product) : '';
  showModal(`<button class="modal-close" data-close>×</button><span class="eyebrow">PRODUCT DETAILS</span><h2>${editing ? '编辑商品' : '添加商品'}</h2><p class="modal-lede">清楚的商品信息，能让顾客更放心地选择。</p><form class="product-form" id="product-form"><div class="product-upload-field"><label>商品图片${editing ? '' : '（必传）'}</label><div class="product-upload-row"><div class="product-upload-preview ${preview ? '' : 'empty'}" id="product-image-preview">${preview ? `<img src="${preview}" alt="商品图片预览">` : '<span>＋</span>'}</div><label class="outline-button file-button">${preview ? '更换图片' : '上传图片'}<input id="product-image-file" name="imageFile" type="file" accept="image/png,image/jpeg,image/webp" hidden></label></div><small>PNG、JPG 或 WebP，最大 650KB</small></div><label>商品名称<input name="name" required maxlength="80" value="${escapeHtml(product?.name || '')}" placeholder="例如：本地嫩菠菜"></label><div class="form-two-col"><label>分类<input name="category" maxlength="30" value="${escapeHtml(product?.category || '蔬菜')}" placeholder="水果、蔬菜、乳品"></label><label>单位<input name="unit" maxlength="30" value="${escapeHtml(product?.unit || '件')}" placeholder="把、盒 / 250g"></label></div><div class="form-two-col"><label>价格（RM）<input name="price" type="number" min="0.01" step="0.01" required value="${product?.price ?? ''}" placeholder="0.00"></label><label>库存数量<input name="stock" type="number" min="0" step="1" value="${product?.stock ?? 10}"></label></div><div class="form-two-col"><label>商品图标 Emoji<input name="emoji" maxlength="8" value="${escapeHtml(product?.emoji || '🥬')}" placeholder="🥬"></label><label>简单介绍<input name="description" maxlength="120" value="${escapeHtml(product?.description || '')}" placeholder="新鲜、口感或产地信息"></label></div><button class="primary-button" type="submit">${editing ? '保存修改' : '上架商品'} <span>→</span></button></form>`);
  $('#product-image-file').addEventListener('change', event => {
    const file = event.target.files?.[0]; if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 650 * 1024) { event.target.value = ''; return toast('请选择小于 650KB 的 PNG、JPG 或 WebP 图片'); }
    const previewBox = $('#product-image-preview'); previewBox.classList.remove('empty');
    previewBox.innerHTML = `<img src="${URL.createObjectURL(file)}" alt="商品图片预览">`;
  });
  $('#product-form').addEventListener('submit', async event => {
    event.preventDefault(); const button = $('button[type="submit"]', event.currentTarget); button.disabled = true;
    const form = new FormData(event.currentTarget); const file = form.get('imageFile');
    if (!editing && (!file || !file.size)) { toast('请先上传商品图片'); button.disabled = false; return; }
    const data = Object.fromEntries(form.entries()); delete data.imageFile; data.price = Number(data.price); data.stock = Number(data.stock);
    try {
      if (file?.size) data.imageDataUrl = await fileToDataUrl(file);
      await api(editing ? `/api/admin/products/${product.id}` : '/api/admin/products', { method: editing ? 'PATCH' : 'POST', body: JSON.stringify(data) });
      await loadAdminData(); closeModal(); renderAdminPage(); toast(editing ? '商品已更新' : '商品已上架');
    } catch (error) { toast(error.message); button.disabled = false; }
  });
}

function openBulkProductEditor() {
  const modal = document.createElement('div');
  modal.className = 'modal-backdrop';

  modal.innerHTML = `
   <div class="modal-card bulk-upload-card">
      <div class="modal-header">
        <h2>批量上传商品</h2>
        <button type="button" class="icon-action" id="close-bulk-upload">✕</button>
      </div>

      <p>最多一次上传5个商品，每张图片不超过650KB。</p>

      <input
        type="file"
        id="bulk-product-images"
        accept="image/png,image/jpeg,image/webp"
        multiple
      >

      <div id="bulk-product-list"></div>
      <div id="bulk-progress-area" style="display:none;margin-top:20px;">
  <div style="display:flex;justify-content:space-between;margin-bottom:8px;">
    <b>上传进度</b>
    <span id="bulk-progress-text">0 / 0</span>
  </div>

  <div style="height:10px;background:#e8efe9;border-radius:20px;overflow:hidden;">
    <div id="bulk-progress-bar"
      style="width:0%;height:100%;background:#278052;border-radius:20px;transition:width .3s;">
    </div>
  </div>

  <div style="display:flex;justify-content:space-between;margin-top:12px;font-size:13px;">
    <span>成功：<b id="bulk-success-count">0</b></span>
    <span>失败：<b id="bulk-failed-count">0</b></span>
    <span>待上传：<b id="bulk-pending-count">0</b></span>
  </div>
</div>
      <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:20px;">
        <button type="button" class="secondary-button" id="cancel-bulk-upload">取消</button>
        <button type="button" class="primary-button" id="submit-bulk-upload">开始上传</button>
      </div>

      <p id="bulk-upload-status"></p>
    </div>
  `;

  document.body.appendChild(modal);

  const close = () => modal.remove();

  modal.querySelector('#close-bulk-upload').onclick = close;
  modal.querySelector('#cancel-bulk-upload').onclick = close;

  let files = [];
  const uploaded = new Set();

  const list = modal.querySelector('#bulk-product-list');
  const submitButton = modal.querySelector('#submit-bulk-upload');
  const status = modal.querySelector('#bulk-upload-status');
  // 获取进度条元素
const progressArea = modal.querySelector('#bulk-progress-area');
const progressBar = modal.querySelector('#bulk-progress-bar');
const progressText = modal.querySelector('#bulk-progress-text');

const successCount = modal.querySelector('#bulk-success-count');
const failedCount = modal.querySelector('#bulk-failed-count');
const pendingCount = modal.querySelector('#bulk-pending-count');

// 更新上传进度
function updateBulkProgress(success, failed) {
  const total = files.length;
  const completed = success + failed;
  const pending = Math.max(0, total - completed);
  const percent = total ? (completed / total) * 100 : 0;

  progressArea.style.display = 'block';
  progressBar.style.width = `${percent}%`;

  progressText.textContent = `${completed} / ${total}`;
  successCount.textContent = success;
  failedCount.textContent = failed;
  pendingCount.textContent = pending;
}
  modal.querySelector('#bulk-product-images').onchange = function () {
    const selected = Array.from(this.files || []);

    if (selected.length > 5) {
      alert('一次最多选择5张图片');
      this.value = '';
      return;
    }

    for (const file of selected) {
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
        alert('只支持 PNG、JPG、WebP 图片');
        this.value = '';
        return;
      }

      if (file.size > 650 * 1024) {
        alert(`图片 ${file.name} 超过650KB`);
        this.value = '';
        return;
      }
    }

    files = selected;
    uploaded.clear();

    list.innerHTML = files.map((file, index) => `
    <div class="bulk-product-card">
        <h3>商品 ${index + 1}</h3>

        <img
          src="${URL.createObjectURL(file)}"
          alt="商品预览"
          style="width:100px;height:100px;object-fit:cover;border-radius:8px;"
        >

        <p>${escapeHtml(file.name)}</p>

        <label>商品名称
          <input data-field="name" data-index="${index}" required maxlength="80"
            placeholder="例如：本地嫩菠菜">
        </label>

        <div class="form-two-col">
          <label>商品分类
            <input data-field="category" data-index="${index}" value="蔬菜" maxlength="30">
          </label>

          <label>单位
            <input data-field="unit" data-index="${index}" value="件" maxlength="30">
          </label>
        </div>

        <div class="form-two-col">
          <label>价格（RM）
            <input data-field="price" data-index="${index}"
              type="number" min="0.01" step="0.01" required placeholder="0.00">
          </label>

          <label>库存数量
            <input data-field="stock" data-index="${index}"
              type="number" min="0" step="1" value="10">
          </label>
        </div>

        <div class="form-two-col">
          <label>商品 Emoji
            <input data-field="emoji" data-index="${index}" value="🥬" maxlength="8">
          </label>

          <label>商品简介
            <input data-field="description" data-index="${index}"
              maxlength="120" placeholder="简单介绍商品">
          </label>
        </div>

        <small id="bulk-item-status-${index}">等待上传</small>
      </div>
    `).join('');
  };

  submitButton.onclick = async () => {
    if (!files.length) {
      return alert('请先选择商品图片');
    }

    submitButton.disabled = true;

    let success = uploaded.size;
    let failed = 0;
    updateBulkProgress(success, failed);
    
    for (let index = 0; index < files.length; index++) {
      if (uploaded.has(index)) continue;

      const getValue = field =>
        modal.querySelector(`[data-field="${field}"][data-index="${index}"]`).value.trim();

      const name = getValue('name');
      const price = Number(getValue('price'));
      const stock = Number(getValue('stock'));

      if (!name || !Number.isFinite(price) || price <= 0 ||
          !Number.isInteger(stock) || stock < 0) {
        modal.querySelector(`#bulk-item-status-${index}`).textContent =
          '失败：请检查商品名称、价格和库存';
        failed++;
        updateBulkProgress(success, failed);
        continue;
      }

      try {
        modal.querySelector(`#bulk-item-status-${index}`).textContent = '正在上传...';

        const data = {
          name,
          category: getValue('category') || '其他',
          unit: getValue('unit') || '件',
          price,
          stock,
          emoji: getValue('emoji') || '🛍️',
          description: getValue('description'),
          imageDataUrl: await fileToDataUrl(files[index])
        };

        // 预先检查请求体，避免超过后端限制
        if (JSON.stringify(data).length > 950000) {
          throw new Error('图片数据太大，请压缩图片后重试');
        }

        await api('/api/admin/products', {
          method: 'POST',
          body: JSON.stringify(data)
        });

        uploaded.add(index);
        success++;
        updateBulkProgress(success, failed);
        
        modal.querySelector(`#bulk-item-status-${index}`).textContent = '✓ 上传成功';
      } catch (error) {
        failed++;
        updateBulkProgress(success, failed);
        modal.querySelector(`#bulk-item-status-${index}`).textContent =
          `上传失败：${error.message}`;
      }
    }

    status.textContent = `本次成功 ${success} 个，失败 ${failed} 个。`;

    try {
      await loadAdminData();
      renderAdminPage();
    } catch (error) {
      toast('商品上传结果已处理，但刷新列表失败，请重新进入商品管理');
    }

    if (uploaded.size === files.length) {
      toast(`批量上传完成，共 ${success} 个商品`);
      close();
    } else {
      toast(`上传完成，成功 ${success} 个，失败 ${failed} 个`);
    }

    submitButton.disabled = false;
  };
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('图片读取失败'));

    reader.readAsDataURL(file);
  });
}

$('#category-tabs').addEventListener('click', event => {
  const button = event.target.closest('[data-category]'); if (!button) return;
  state.category = button.dataset.category; renderCategories(); renderProducts();
});
$('#product-grid').addEventListener('click', event => { const button = event.target.closest('[data-add]'); if (button) addToCart(button.dataset.add); });
$('#cart-lines').addEventListener('click', event => { const button = event.target.closest('[data-qty]'); if (button) addToCart(button.dataset.qty, Number(button.dataset.delta)); });
$('#checkout-button').addEventListener('click', openCheckout);
$('#cart-top').addEventListener('click', () => $('#cart-panel').scrollIntoView({ behavior: 'smooth', block: 'center' }));
$('#view-all').addEventListener('click', () => { state.category = '全部'; renderCategories(); renderProducts(); });
$('#merchant-entry').addEventListener('click', () => setMode(true));
$('#footer-admin').addEventListener('click', () => setMode(true));
$('#back-store').addEventListener('click', () => setMode(false));
$('#preview-store').addEventListener('click', () => setMode(false));
$('#mobile-back').addEventListener('click', () => $('#dashboard').classList.toggle('mobile-nav-open'));
$('#logout-button').addEventListener('click', async () => { await api('/api/admin/logout', { method: 'POST', body: '{}' }); state.adminPage = 'overview'; checkAdminSession(); });
$('.side-nav').addEventListener('click', event => {
  const button = event.target.closest('[data-page]'); if (!button) return;
  state.adminPage = button.dataset.page; renderAdminPage(); $('#dashboard').classList.remove('mobile-nav-open');
});
$('#login-form').addEventListener('submit', async event => {
  event.preventDefault(); $('#login-error').textContent = '';
  const data = Object.fromEntries(new FormData(event.currentTarget).entries());
  const button = $('button[type="submit"]', event.currentTarget); button.disabled = true;
  try { await api('/api/admin/login', { method: 'POST', body: JSON.stringify(data) }); await checkAdminSession(); }
  catch (error) { $('#login-error').textContent = error.message; }
  finally { button.disabled = false; }
});
$('#show-register').addEventListener('click', () => { $('#login-panel').classList.add('hidden'); $('#register-panel').classList.remove('hidden'); $('#register-error').textContent = ''; });
$('#show-login').addEventListener('click', () => { $('#register-panel').classList.add('hidden'); $('#login-panel').classList.remove('hidden'); $('#login-error').textContent = ''; });
$('#register-form').addEventListener('submit', async event => {
  event.preventDefault(); $('#register-error').textContent = '';
  const form = new FormData(event.currentTarget);
  if (form.get('password') !== form.get('passwordConfirm')) { $('#register-error').textContent = '两次输入的密码不一致'; return; }
  const data = Object.fromEntries(form.entries()); delete data.passwordConfirm;
  const button = $('button[type="submit"]', event.currentTarget); button.disabled = true;
  try {
    await api('/api/admin/register', { method: 'POST', body: JSON.stringify(data) });
    await checkAdminSession(); toast('店铺已创建，可以开始上架商品');
  } catch (error) { $('#register-error').textContent = error.message; }
  finally { button.disabled = false; }
});
$('#modal-backdrop').addEventListener('click', event => { if (event.target === $('#modal-backdrop') || event.target.closest('[data-close]')) closeModal(); });
document.addEventListener('keydown', event => { if (event.key === 'Escape') closeModal(); });

async function start() {
  try {
    await refreshStore();
    const params = new URLSearchParams(location.search);
    if (params.has('shop')) {
      const shopTitle = $('.brand-copy b'); shopTitle.textContent = state.shop.name;
    }
    if (params.get('admin') === '1') setMode(true);
  } catch (error) {
    document.querySelector('#storefront').innerHTML = `<section class="server-error"><span>✳</span><h1>暂时无法打开店铺</h1><p>${escapeHtml(error.message)}。请稍后刷新，或联系店主确认店铺服务已配置。</p></section>`;
  }
}
start();
