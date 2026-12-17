
-- 商家配送费设置
-- 旧店铺默认配送费为 0，避免升级后改变原有订单体验。

ALTER TABLE shops ADD COLUMN deliveryTier1Limit REAL NOT NULL DEFAULT 0;
ALTER TABLE shops ADD COLUMN deliveryTier1Fee REAL NOT NULL DEFAULT 0;

ALTER TABLE shops ADD COLUMN deliveryTier2Limit REAL NOT NULL DEFAULT 0;
ALTER TABLE shops ADD COLUMN deliveryTier2Fee REAL NOT NULL DEFAULT 0;

-- 订单配送费快照，防止商家修改规则后影响历史订单
ALTER TABLE orders ADD COLUMN deliveryFee REAL NOT NULL DEFAULT 0;
