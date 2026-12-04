#!/usr/bin/env python3
"""Small, dependency-free server for the Linli Fresh Market demo."""

import copy
import base64
import binascii
import hashlib
import hmac
import json
import mimetypes
import os
import re
import secrets
import threading
import urllib.error
import urllib.request
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse


ROOT = Path(__file__).resolve().parent
PUBLIC = ROOT / "public"
DATA_DIR = Path(os.environ.get("DATA_DIR", str(ROOT))).resolve()
DATA_FILE = DATA_DIR / "market-data.json"
UPLOADS = DATA_DIR / "uploads"
PORT = int(os.environ.get("PORT", "4173"))
DEMO_USER = os.environ.get("DEMO_MERCHANT_USERNAME", "seller")
DEMO_PASSWORD = os.environ.get(
    "DEMO_MERCHANT_PASSWORD",
    "" if os.environ.get("NODE_ENV") == "production" else "123456",
)
LOCK = threading.RLock()
SESSIONS = {}

SEED = {
    "shop": {
        "id": "shop-linli-01", "slug": "linli-fresh", "name": "小日子鲜选",
        "tagline": "把今天的新鲜，送到家门口", "address": "吉隆坡 · Mont Kiara",
        "merchantName": "小日子鲜选店主", "paymentQrDataUrl": "",
    },
    "products": [
        {"id": "p-avocado", "name": "墨西哥牛油果", "category": "水果", "price": 12.9, "unit": "2 粒", "stock": 32, "emoji": "🥑", "image": "photo-1523049673857-eb18f1d7b578", "description": "奶油般绵密，刚好成熟"},
        {"id": "p-strawberry", "name": "香甜草莓", "category": "水果", "price": 18.8, "unit": "盒 / 250g", "stock": 18, "emoji": "🍓", "image": "photo-1464965911861-746a04b4bca6", "description": "颗颗鲜红，酸甜多汁"},
        {"id": "p-tomato", "name": "有机樱桃番茄", "category": "蔬菜", "price": 9.5, "unit": "盒 / 300g", "stock": 25, "emoji": "🍅", "image": "photo-1546094096-0df4bcaaa337", "description": "自然种植，清甜爽口"},
        {"id": "p-greens", "name": "本地嫩菠菜", "category": "蔬菜", "price": 6.8, "unit": "把", "stock": 40, "emoji": "🥬", "image": "photo-1576045057995-568f588f82fb", "description": "清晨采摘，翠绿鲜嫩"},
        {"id": "p-milk", "name": "鲜牛乳", "category": "乳品", "price": 14.9, "unit": "瓶 / 1L", "stock": 20, "emoji": "🥛", "image": "photo-1563636619-e9143da7973b", "description": "醇厚香浓，每日冷藏"},
        {"id": "p-eggs", "name": "自由放养鸡蛋", "category": "乳品", "price": 13.5, "unit": "盒 / 10 枚", "stock": 16, "emoji": "🥚", "image": "photo-1506976785307-8732e854ad03", "description": "谷物喂养，营养好蛋"},
        {"id": "p-bread", "name": "手作酸种面包", "category": "烘焙", "price": 16.0, "unit": "条", "stock": 12, "emoji": "🍞", "image": "photo-1585478259715-876acc5be8eb", "description": "每日现烤，外脆内软"},
        {"id": "p-orange", "name": "新奇士橙", "category": "水果", "price": 10.8, "unit": "袋 / 4 粒", "stock": 28, "emoji": "🍊", "image": "photo-1547514701-42782101795e", "description": "阳光甜橙，清新多汁"},
    ],
    "orders": [],
}


def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def cents(value):
    return int((Decimal(str(value)) * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def load_database():
    global DB
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    try:
        saved = json.loads(DATA_FILE.read_text(encoding="utf-8"))
        if isinstance(saved.get("shops"), list) and isinstance(saved.get("orders"), list):
            DB = saved
        elif isinstance(saved.get("shop"), dict) and isinstance(saved.get("products"), list) and isinstance(saved.get("orders"), list):
            shop = saved["shop"]
            shop["products"] = saved["products"]
            shop["demoAccount"] = True
            DB = {"shops": [shop], "orders": saved["orders"]}
            save_database()
        else:
            raise ValueError("invalid store data")
    except (OSError, ValueError, json.JSONDecodeError):
        shop = copy.deepcopy(SEED["shop"])
        shop["products"] = copy.deepcopy(SEED["products"])
        shop["demoAccount"] = True
        DB = {"shops": [shop], "orders": []}
        save_database()
    if DB["shops"] and not any(shop.get("demoAccount") for shop in DB["shops"]):
        DB["shops"][0]["demoAccount"] = True
        save_database()


def save_database():
    temporary = DATA_FILE.with_suffix(".tmp")
    temporary.write_text(json.dumps(DB, ensure_ascii=False, indent=2), encoding="utf-8")
    temporary.replace(DATA_FILE)


def clean_product(source, product_id=None):
    try:
        price = float(Decimal(str(source.get("price", 0))).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
    except (InvalidOperation, ValueError):
        price = 0
    try:
        stock = max(0, int(float(source.get("stock", 0))))
    except (ValueError, TypeError):
        stock = 0
    return {
        "id": product_id or str(source.get("id") or f"p-{secrets.token_hex(5)}"),
        "name": str(source.get("name", "")).strip()[:80],
        "category": str(source.get("category", "其他")).strip()[:30] or "其他",
        "price": price,
        "unit": str(source.get("unit", "件")).strip()[:30] or "件",
        "stock": stock,
        "emoji": str(source.get("emoji", "🛍️"))[:8],
        "image": "".join(c for c in str(source.get("image", "")) if c.isalnum() or c in "_-")[:100],
        "imageUrl": str(source.get("imageUrl", ""))[:240],
        "description": str(source.get("description", "")).strip()[:120],
        "active": source.get("active") is not False,
    }


def order_by_id(order_id):
    return next((order for order in DB["orders"] if order["id"] == order_id), None)


def default_shop():
    return next((shop for shop in DB["shops"] if shop.get("demoAccount")), DB["shops"][0] if DB["shops"] else None)


def shop_by_slug(slug):
    return next((shop for shop in DB["shops"] if shop.get("slug") == slug), None)


def shop_for_session(token):
    shop_id = SESSIONS.get(token)
    return next((shop for shop in DB["shops"] if shop.get("id") == shop_id), None)


def public_shop(shop):
    private = {"wechatWebhook", "merchantUsername", "passwordSalt", "passwordHash", "demoAccount"}
    return {key: value for key, value in shop.items() if key not in private and key != "products"}


def password_digest(password, salt):
    return hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 240_000).hex()


def save_product_image(data_url):
    match = re.fullmatch(r"data:image/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)", str(data_url or ""))
    if not match:
        raise ValueError("请选择 PNG、JPG 或 WebP 图片")
    raw = base64.b64decode(match.group(2), validate=True)
    if len(raw) > 650 * 1024:
        raise ValueError("图片请压缩到 650KB 以下")
    extension = {"jpeg": "jpg", "png": "png", "webp": "webp"}[match.group(1)]
    UPLOADS.mkdir(parents=True, exist_ok=True)
    filename = f"{secrets.token_hex(12)}.{extension}"
    (UPLOADS / filename).write_bytes(raw)
    return f"/uploads/{filename}"


def notify_wechat_order(order, shop):
    webhook = shop.get("wechatWebhook", "")
    if not webhook:
        return {"sent": False, "configured": False}
    parsed = urlparse(webhook)
    query = parse_qs(parsed.query)
    if (parsed.scheme != "https" or parsed.hostname != "qyapi.weixin.qq.com"
            or parsed.path != "/cgi-bin/webhook/send" or not query.get("key")
            or parsed.username or parsed.password or parsed.fragment):
        return {"sent": False, "configured": True}
    item_lines = [f"• {item['name']} × {item['quantity']} — ¥{item['lineTotal']:.2f}" for item in order["items"]]
    message = "\n".join([
        f"【新订单待处理】{shop['name']}",
        f"订单号：{order['id']}",
        f"访客：{order['guest']} / {order['customerName']}",
        f"电话：{order['phone']}",
        f"配送地址：{order['address']}",
        "商品：", *item_lines,
        f"合计：¥{order['total']:.2f}",
        "收款状态：待商家自行核对到账",
        "请在商家后台查看订单并自行核对到账。",
    ])
    payload = json.dumps({"msgtype": "text", "text": {"content": message}}, ensure_ascii=False).encode("utf-8")
    request = urllib.request.Request(webhook, data=payload, headers={"Content-Type": "application/json; charset=utf-8"}, method="POST")
    try:
        with urllib.request.urlopen(request, timeout=4) as response:
            result = json.loads(response.read(100_000).decode("utf-8"))
        return {"sent": result.get("errcode") == 0, "configured": True}
    except (OSError, TimeoutError, ValueError, urllib.error.URLError):
        return {"sent": False, "configured": True}


class MarketHandler(BaseHTTPRequestHandler):
    server_version = "LinliMarket/1.0"

    def log_message(self, fmt, *args):
        print(f"[{self.log_date_time_string()}] {fmt % args}")

    def send_json(self, status, payload, headers=None):
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(raw)))
        for key, value in (headers or {}).items():
            self.send_header(key, value)
        self.end_headers()
        self.wfile.write(raw)

    def read_json(self):
        length = int(self.headers.get("Content-Length", "0"))
        if length > 1_000_000:
            raise ValueError("请求内容过大")
        if not length:
            return {}
        return json.loads(self.rfile.read(length).decode("utf-8"))

    def current_shop(self):
        cookie = SimpleCookie()
        try:
            cookie.load(self.headers.get("Cookie", ""))
            token = cookie.get("market_session")
            return shop_for_session(token.value) if token else None
        except Exception:
            return None

    def require_merchant(self):
        self.merchant_shop = self.current_shop()
        if self.merchant_shop:
            return True
        self.send_json(401, {"error": "请先登录商家后台"})
        return False

    def do_GET(self):
        parsed = urlparse(self.path)
        path = unquote(parsed.path)
        if path == "/healthz":
            return self.send_json(200, {"ok": True})
        if path == "/api/store":
            slug = parse_qs(parsed.query).get("shop", [None])[0]
            with LOCK:
                shop = shop_by_slug(slug) if slug else default_shop()
                if not shop:
                    return self.send_json(404, {"error": "店铺不存在"})
                return self.send_json(200, {"shop": public_shop(shop), "products": [p for p in shop["products"] if p.get("active") is not False]})
        if path.startswith("/api/admin/"):
            if not self.require_merchant():
                return
            with LOCK:
                if path == "/api/admin/me":
                    return self.send_json(200, {"shop": public_shop(self.merchant_shop), "wechatConfigured": bool(self.merchant_shop.get("wechatWebhook"))})
                if path == "/api/admin/products":
                    return self.send_json(200, {"products": self.merchant_shop["products"]})
                if path == "/api/admin/orders":
                    return self.send_json(200, {"orders": [order for order in DB["orders"] if order.get("shopId") == self.merchant_shop["id"]]})
            return self.send_json(404, {"error": "后台接口不存在"})

        if path.startswith("/uploads/"):
            relative = Path(path.removeprefix("/uploads/"))
            target = (UPLOADS / relative).resolve()
            if not target.is_relative_to(UPLOADS.resolve()) or not target.is_file():
                return self.send_json(404, {"error": "图片不存在"})
            content = target.read_bytes()
            content_type = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Cache-Control", "public, max-age=31536000, immutable")
            self.send_header("Content-Length", str(len(content)))
            self.end_headers()
            self.wfile.write(content)
            return

        relative = Path(path.lstrip("/")) if path != "/" else Path("index.html")
        target = (PUBLIC / relative).resolve()
        if not target.is_relative_to(PUBLIC.resolve()) or not target.is_file():
            return self.send_json(404, {"error": "页面不存在"})
        content = target.read_bytes()
        content_type = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        if content_type.startswith("text/") or content_type in ("application/javascript",):
            content_type += "; charset=utf-8"
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        self.wfile.write(content)

    def do_POST(self):
        path = unquote(urlparse(self.path).path)
        try:
            payload = self.read_json()
        except (ValueError, json.JSONDecodeError, UnicodeDecodeError):
            return self.send_json(400, {"error": "请求格式无效"})

        if path == "/api/admin/register":
            shop_name = str(payload.get("shopName", "")).strip()[:80]
            username = str(payload.get("username", "")).strip()
            password = str(payload.get("password", ""))
            address = str(payload.get("address", "")).strip()[:120]
            if not shop_name or not re.fullmatch(r"[A-Za-z0-9_-]{4,32}", username) or len(password) < 8:
                return self.send_json(400, {"error": "请填写店铺名称、4–32 位账号和至少 8 位密码"})
            with LOCK:
                if username.casefold() == DEMO_USER.casefold() or any(shop.get("merchantUsername", "").casefold() == username.casefold() for shop in DB["shops"]):
                    return self.send_json(409, {"error": "这个商家账号已被使用"})
                salt = secrets.token_bytes(16)
                shop = {
                    "id": f"shop-{secrets.token_hex(6)}", "slug": f"store-{secrets.token_hex(5)}",
                    "name": shop_name, "tagline": "欢迎来到我的店铺", "address": address,
                    "merchantName": shop_name, "paymentQrDataUrl": "", "wechatWebhook": "",
                    "merchantUsername": username, "passwordSalt": salt.hex(),
                    "passwordHash": password_digest(password, salt), "products": [],
                }
                DB["shops"].append(shop)
                save_database()
                token = secrets.token_urlsafe(32)
                SESSIONS[token] = shop["id"]
            secure = "; Secure" if os.environ.get("NODE_ENV") == "production" else ""
            cookie = f"market_session={token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=43200{secure}"
            return self.send_json(201, {"ok": True, "shop": public_shop(shop)}, {"Set-Cookie": cookie})

        if path == "/api/admin/login":
            username = str(payload.get("username", "")).strip()
            password = str(payload.get("password", ""))
            with LOCK:
                demo_shop = default_shop()
                if (demo_shop and DEMO_PASSWORD and hmac.compare_digest(username, DEMO_USER)
                        and hmac.compare_digest(password, DEMO_PASSWORD)):
                    shop = demo_shop
                else:
                    shop = next((s for s in DB["shops"] if s.get("merchantUsername", "").casefold() == username.casefold()), None)
                    if not shop:
                        return self.send_json(401, {"error": "账号或密码不正确"})
                    try:
                        expected = bytes.fromhex(shop.get("passwordHash", ""))
                        salt = bytes.fromhex(shop.get("passwordSalt", ""))
                        supplied = bytes.fromhex(password_digest(password, salt))
                    except (ValueError, TypeError):
                        return self.send_json(401, {"error": "账号或密码不正确"})
                    if not hmac.compare_digest(supplied, expected):
                        return self.send_json(401, {"error": "账号或密码不正确"})
                token = secrets.token_urlsafe(32)
                SESSIONS[token] = shop["id"]
            secure = "; Secure" if os.environ.get("NODE_ENV") == "production" else ""
            cookie = f"market_session={token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=43200{secure}"
            return self.send_json(200, {"ok": True, "shop": public_shop(shop)}, {"Set-Cookie": cookie})

        if path == "/api/admin/logout":
            cookie = SimpleCookie()
            cookie.load(self.headers.get("Cookie", ""))
            token = cookie.get("market_session")
            if token:
                SESSIONS.pop(token.value, None)
            return self.send_json(200, {"ok": True}, {"Set-Cookie": "market_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0"})

        if path == "/api/orders":
            name = str(payload.get("customerName", "")).strip()[:80]
            phone = str(payload.get("phone", "")).strip()[:40]
            address = str(payload.get("address", "")).strip()[:500]
            shop_slug = str(payload.get("shopSlug", "")).strip()
            lines = payload.get("items", [])
            if not name or not phone or not address or not isinstance(lines, list) or not lines:
                return self.send_json(400, {"error": "请补充联系人、电话、配送地址和商品"})
            if len(lines) > 50:
                return self.send_json(400, {"error": "商品种类过多"})
            with LOCK:
                shop = shop_by_slug(shop_slug) if shop_slug else default_shop()
                if not shop:
                    return self.send_json(404, {"error": "店铺不存在"})
                items, subtotal_cents = [], 0
                for line in lines:
                    product = next((p for p in shop["products"] if p["id"] == line.get("productId") and p.get("active") is not False), None)
                    try:
                        quantity = int(line.get("quantity"))
                    except (ValueError, TypeError):
                        quantity = 0
                    if not product or quantity < 1 or quantity > 99:
                        return self.send_json(400, {"error": "商品信息已变化，请重新确认购物车"})
                    if quantity > product.get("stock", 0):
                        return self.send_json(409, {"error": f"{product['name']} 库存不足"})
                    unit_cents = cents(product["price"])
                    subtotal_cents += unit_cents * quantity
                    items.append({"productId": product["id"], "name": product["name"], "unit": product["unit"], "quantity": quantity, "unitPrice": unit_cents / 100, "lineTotal": unit_cents * quantity / 100, "emoji": product["emoji"]})
                order = {
                    "id": f"LL{int(datetime.now().timestamp() * 1000) % 100000000:08d}{secrets.token_hex(2).upper()}",
                    "shopId": shop["id"], "customerName": name, "phone": phone, "address": address,
                    "guest": f"访客-{secrets.token_hex(4).upper()}", "items": items,
                    "subtotal": subtotal_cents / 100, "total": subtotal_cents / 100,
                    "paymentStatus": "awaiting_transfer", "fulfillmentStatus": "new", "createdAt": now_iso(),
                }
                DB["orders"].insert(0, order)
                save_database()
                notification = notify_wechat_order(order, shop)
                return self.send_json(201, {"order": order, "notification": notification})

        if path.startswith("/api/orders/") and path.endswith("/report-payment"):
            order_id = path.split("/")[3]
            with LOCK:
                order = order_by_id(order_id)
                if not order:
                    return self.send_json(404, {"error": "订单不存在"})
                if order["paymentStatus"] == "awaiting_transfer":
                    order["paymentStatus"] = "awaiting_confirmation"
                    order["reportedPaidAt"] = now_iso()
                    save_database()
                return self.send_json(200, {"order": order})

        if path.startswith("/api/admin/") and not self.require_merchant():
            return

        if path == "/api/admin/products":
            product = clean_product(payload)
            if not product["name"] or product["price"] <= 0:
                return self.send_json(400, {"error": "商品名称和有效价格为必填项"})
            if not payload.get("imageDataUrl"):
                return self.send_json(400, {"error": "请先上传商品图片"})
            with LOCK:
                try:
                    if payload.get("imageDataUrl"):
                        product["imageUrl"] = save_product_image(payload["imageDataUrl"])
                except (ValueError, binascii.Error):
                    return self.send_json(400, {"error": "商品图片无效或超过 650KB，请重新选择"})
                self.merchant_shop["products"].insert(0, product)
                save_database()
            return self.send_json(201, {"product": product})

        if path == "/api/admin/shop/test-notification":
            with LOCK:
                if not self.merchant_shop.get("wechatWebhook"):
                    return self.send_json(400, {"error": "请先保存企业微信群机器人 Webhook"})
                test_order = {
                    "id": "测试通知", "guest": "演示访客", "customerName": "通知测试",
                    "phone": "-", "address": "这是一条后台测试通知。",
                    "items": [{"name": "微信通知设置成功", "quantity": 1, "lineTotal": 0.0}], "total": 0.0,
                }
                result = notify_wechat_order(test_order, self.merchant_shop)
            if result["sent"]:
                return self.send_json(200, {"ok": True})
            return self.send_json(502, {"error": "微信未确认收到通知，请检查 Webhook 后重试"})

        if path.startswith("/api/admin/orders/"):
            parts = path.strip("/").split("/")
            if len(parts) != 5 or parts[4] not in ("ship", "confirm-payment"):
                return self.send_json(404, {"error": "后台接口不存在"})
            order_id, action = parts[3], parts[4]
            with LOCK:
                order = order_by_id(order_id)
                if not order:
                    return self.send_json(404, {"error": "订单不存在"})
                if order.get("shopId") != self.merchant_shop["id"]:
                    return self.send_json(404, {"error": "订单不存在"})
                if action == "ship":
                    if order["paymentStatus"] != "paid":
                        return self.send_json(409, {"error": "收款确认后才能发货"})
                    order["fulfillmentStatus"] = "shipped"
                    order["shippedAt"] = now_iso()
                else:
                    if order["paymentStatus"] not in ("awaiting_transfer", "awaiting_confirmation"):
                        return self.send_json(409, {"error": "该订单当前不能确认收款"})
                    for item in order["items"]:
                        product = next((p for p in self.merchant_shop["products"] if p["id"] == item["productId"]), None)
                        if not product or product["stock"] < item["quantity"]:
                            return self.send_json(409, {"error": f"{item['name']} 库存不足，请先联系顾客处理"})
                    for item in order["items"]:
                        product = next(p for p in self.merchant_shop["products"] if p["id"] == item["productId"])
                        product["stock"] -= item["quantity"]
                    order["paymentStatus"] = "paid"
                    order["paidAt"] = now_iso()
                save_database()
                return self.send_json(200, {"order": order})

        return self.send_json(404, {"error": "接口不存在"})

    def do_PATCH(self):
        path = unquote(urlparse(self.path).path)
        if not self.require_merchant():
            return
        try:
            payload = self.read_json()
        except (ValueError, json.JSONDecodeError, UnicodeDecodeError):
            return self.send_json(400, {"error": "请求格式无效"})

        if path.startswith("/api/admin/products/"):
            product_id = path.rsplit("/", 1)[-1]
            with LOCK:
                existing = next((p for p in self.merchant_shop["products"] if p["id"] == product_id), None)
                if not existing:
                    return self.send_json(404, {"error": "商品不存在"})
                updated = clean_product({**existing, **payload}, product_id)
                if not updated["name"] or updated["price"] <= 0:
                    return self.send_json(400, {"error": "商品名称和有效价格为必填项"})
                try:
                    if payload.get("imageDataUrl"):
                        updated["imageUrl"] = save_product_image(payload["imageDataUrl"])
                except (ValueError, binascii.Error):
                    return self.send_json(400, {"error": "商品图片无效或超过 650KB，请重新选择"})
                existing.update(updated)
                save_database()
                return self.send_json(200, {"product": existing})

        if path == "/api/admin/shop":
            with LOCK:
                for field, limit in (("name", 80), ("tagline", 120), ("address", 120)):
                    if payload.get(field):
                        self.merchant_shop[field] = str(payload[field]).strip()[:limit]
                qr = payload.get("paymentQrDataUrl")
                if isinstance(qr, str):
                    valid_prefix = ("data:image/png;base64,", "data:image/jpeg;base64,", "data:image/webp;base64,")
                    if len(qr) > 900_000 or (qr and (not qr.startswith(valid_prefix) or any(c not in "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=,;:" for c in qr))):
                        return self.send_json(400, {"error": "请上传小于 650KB 的 PNG、JPG 或 WebP 收款码图片"})
                    self.merchant_shop["paymentQrDataUrl"] = qr
                webhook = payload.get("wechatWebhook")
                if isinstance(webhook, str):
                    webhook = webhook.strip()
                    if webhook and (len(webhook) > 500 or not webhook.startswith("https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=")):
                        return self.send_json(400, {"error": "请粘贴企业微信群机器人的完整 Webhook 地址"})
                    self.merchant_shop["wechatWebhook"] = webhook
                save_database()
                return self.send_json(200, {"shop": public_shop(self.merchant_shop), "wechatConfigured": bool(self.merchant_shop.get("wechatWebhook"))})
        return self.send_json(404, {"error": "后台接口不存在"})

    def do_DELETE(self):
        path = unquote(urlparse(self.path).path)
        if not self.require_merchant():
            return
        if path.startswith("/api/admin/products/"):
            product_id = path.rsplit("/", 1)[-1]
            with LOCK:
                self.merchant_shop["products"] = [p for p in self.merchant_shop["products"] if p["id"] != product_id]
                save_database()
            return self.send_json(200, {"ok": True})
        return self.send_json(404, {"error": "后台接口不存在"})


def main():
    load_database()
    server = ThreadingHTTPServer(("0.0.0.0", PORT), MarketHandler)
    print(f"小日子鲜选已启动：http://localhost:{PORT}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n服务已停止")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
