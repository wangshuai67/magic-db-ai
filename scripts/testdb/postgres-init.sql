-- PostgreSQL 测试库初始化。表结构与 mysql-init.sql 对齐。
-- 由 docker-compose.test.yml 挂到 /docker-entrypoint-initdb.d/，首次启动时自动执行。
-- 建在 public schema 下（后端 PG 元数据默认就看 public）。

CREATE TABLE IF NOT EXISTS magic_users (
    id          SERIAL PRIMARY KEY,
    username    VARCHAR(64)  NOT NULL UNIQUE,
    email       VARCHAR(128) NOT NULL,
    age         INTEGER,
    is_active   BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at  TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_magic_users_age ON magic_users (age);

COMMENT ON TABLE magic_users IS '测试用户表';
COMMENT ON COLUMN magic_users.username IS '登录名';

CREATE TABLE IF NOT EXISTS magic_orders (
    id          SERIAL PRIMARY KEY,
    user_id     INTEGER        NOT NULL REFERENCES magic_users (id),
    order_no    VARCHAR(32)    NOT NULL UNIQUE,
    amount      NUMERIC(12, 2) NOT NULL,
    status      VARCHAR(16)    NOT NULL,
    created_at  TIMESTAMP      NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_magic_orders_user ON magic_orders (user_id);

COMMENT ON TABLE magic_orders IS '测试订单表';

INSERT INTO magic_users (username, email, age, is_active) VALUES
    ('alice',   'alice@example.com',    30, TRUE),
    ('bob',     'bob@example.com',      25, TRUE),
    ('carol',   'carol@example.com',    41, FALSE),
    ('dave',    'dave@example.com',     36, TRUE),
    ('erin',    'erin@example.com',     28, TRUE),
    ('张三',    'zhangsan@example.com', 33, TRUE),
    ('李四',    'lisi@example.com',     47, TRUE)
ON CONFLICT (username) DO NOTHING;

INSERT INTO magic_orders (user_id, order_no, amount, status) VALUES
    (1, 'MO-20260101-0001',  99.00, 'PAID'),
    (1, 'MO-20260101-0002', 158.50, 'PENDING'),
    (2, 'MO-20260102-0003', 320.00, 'PAID'),
    (3, 'MO-20260103-0004',  12.90, 'CANCELLED'),
    (4, 'MO-20260104-0005', 999.99, 'PAID'),
    (6, 'MO-20260105-0006',  66.60, 'PAID')
ON CONFLICT (order_no) DO NOTHING;

CREATE OR REPLACE VIEW v_magic_user_orders AS
SELECT u.id AS user_id, u.username, COUNT(o.id) AS order_count, COALESCE(SUM(o.amount), 0) AS total_amount
FROM magic_users u
LEFT JOIN magic_orders o ON o.user_id = u.id
GROUP BY u.id, u.username;
