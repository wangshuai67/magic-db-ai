-- ClickHouse 测试库初始化。表结构与其他库大致对齐，但按 ClickHouse 的模型来：
-- 没有自增主键、没有外键、没有 UNIQUE 约束，用 MergeTree + ORDER BY 代替。
-- 由 docker-compose.test.yml 挂到 /docker-entrypoint-initdb.d/，首次启动时自动执行。

CREATE TABLE IF NOT EXISTS magic_test.magic_users
(
    id          UInt32,
    username    String,
    email       String,
    age         Nullable(Int32),
    is_active   UInt8   DEFAULT 1,
    created_at  DateTime DEFAULT now()
)
ENGINE = MergeTree
ORDER BY id
COMMENT '测试用户表';

CREATE TABLE IF NOT EXISTS magic_test.magic_orders
(
    id          UInt32,
    user_id     UInt32,
    order_no    String,
    amount      Decimal(12, 2),
    status      String,
    created_at  DateTime DEFAULT now()
)
ENGINE = MergeTree
ORDER BY (user_id, id)
COMMENT '测试订单表';

INSERT INTO magic_test.magic_users (id, username, email, age, is_active) VALUES
    (1, 'alice', 'alice@example.com',    30, 1),
    (2, 'bob',   'bob@example.com',      25, 1),
    (3, 'carol', 'carol@example.com',    41, 0),
    (4, 'dave',  'dave@example.com',     36, 1),
    (5, 'erin',  'erin@example.com',     28, 1),
    (6, '张三',  'zhangsan@example.com', 33, 1),
    (7, '李四',  'lisi@example.com',     47, 1);

INSERT INTO magic_test.magic_orders (id, user_id, order_no, amount, status) VALUES
    (1, 1, 'MO-20260101-0001',  99.00, 'PAID'),
    (2, 1, 'MO-20260101-0002', 158.50, 'PENDING'),
    (3, 2, 'MO-20260102-0003', 320.00, 'PAID'),
    (4, 3, 'MO-20260103-0004',  12.90, 'CANCELLED'),
    (5, 4, 'MO-20260104-0005', 999.99, 'PAID'),
    (6, 6, 'MO-20260105-0006',  66.60, 'PAID');

CREATE VIEW IF NOT EXISTS magic_test.v_magic_user_orders AS
SELECT u.id AS user_id, u.username, count(o.id) AS order_count, sum(o.amount) AS total_amount
FROM magic_test.magic_users AS u
LEFT JOIN magic_test.magic_orders AS o ON o.user_id = u.id
GROUP BY u.id, u.username;
