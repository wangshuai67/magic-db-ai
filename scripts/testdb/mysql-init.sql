-- MySQL / MariaDB 测试库初始化。
-- 由 docker-compose.test.yml 挂到 /docker-entrypoint-initdb.d/，容器首次启动时自动执行。
-- 只在数据卷为空时跑一次；改了这个文件要 down -v 再 up 才会生效。
--
-- 表结构在 6 种数据库间保持一致（magic_users / magic_orders），
-- 方便同一份测试用例跨库跑。数据全是编造的。

CREATE TABLE IF NOT EXISTS magic_users (
    id          INT AUTO_INCREMENT PRIMARY KEY,
    username    VARCHAR(64)  NOT NULL,
    email       VARCHAR(128) NOT NULL,
    age         INT,
    is_active   TINYINT(1)   NOT NULL DEFAULT 1,
    created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_magic_users_username (username),
    KEY idx_magic_users_age (age)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='测试用户表';

CREATE TABLE IF NOT EXISTS magic_orders (
    id          INT AUTO_INCREMENT PRIMARY KEY,
    user_id     INT            NOT NULL,
    order_no    VARCHAR(32)    NOT NULL,
    amount      DECIMAL(12, 2) NOT NULL,
    status      VARCHAR(16)    NOT NULL,
    created_at  DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_magic_orders_no (order_no),
    KEY idx_magic_orders_user (user_id),
    CONSTRAINT fk_magic_orders_user FOREIGN KEY (user_id) REFERENCES magic_users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='测试订单表';

INSERT INTO magic_users (username, email, age, is_active) VALUES
    ('alice',   'alice@example.com',   30, 1),
    ('bob',     'bob@example.com',     25, 1),
    ('carol',   'carol@example.com',   41, 0),
    ('dave',    'dave@example.com',    36, 1),
    ('erin',    'erin@example.com',    28, 1),
    ('张三',    'zhangsan@example.com', 33, 1),
    ('李四',    'lisi@example.com',     47, 1);

INSERT INTO magic_orders (user_id, order_no, amount, status) VALUES
    (1, 'MO-20260101-0001',  99.00, 'PAID'),
    (1, 'MO-20260101-0002', 158.50, 'PENDING'),
    (2, 'MO-20260102-0003', 320.00, 'PAID'),
    (3, 'MO-20260103-0004',  12.90, 'CANCELLED'),
    (4, 'MO-20260104-0005', 999.99, 'PAID'),
    (6, 'MO-20260105-0006',  66.60, 'PAID');

-- 一个视图和一个存储过程，让元数据/对象树测试有非表对象可看
CREATE OR REPLACE VIEW v_magic_user_orders AS
SELECT u.id AS user_id, u.username, COUNT(o.id) AS order_count, COALESCE(SUM(o.amount), 0) AS total_amount
FROM magic_users u
LEFT JOIN magic_orders o ON o.user_id = u.id
GROUP BY u.id, u.username;
