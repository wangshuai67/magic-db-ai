-- H2 测试数据库初始化脚本
-- 适用于 MagicDB Studio 测试

CREATE TABLE IF NOT EXISTS users (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(50) NOT NULL UNIQUE,
  email VARCHAR(100),
  status TINYINT DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS categories (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(50) NOT NULL,
  description VARCHAR(200)
);

CREATE TABLE IF NOT EXISTS products (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  category_id BIGINT,
  price DECIMAL(10,2) NOT NULL,
  stock INT DEFAULT 0,
  status TINYINT DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (category_id) REFERENCES categories(id)
);

CREATE TABLE IF NOT EXISTS orders (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT NOT NULL,
  total_amount DECIMAL(12,2) DEFAULT 0,
  status VARCHAR(20) DEFAULT 'PENDING',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS order_items (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  order_id BIGINT NOT NULL,
  product_id BIGINT NOT NULL,
  quantity INT NOT NULL,
  unit_price DECIMAL(10,2) NOT NULL,
  FOREIGN KEY (order_id) REFERENCES orders(id),
  FOREIGN KEY (product_id) REFERENCES products(id)
);

-- 测试数据：分类
INSERT INTO categories (id, name, description) VALUES
(1, '电子产品', '手机、电脑、配件等'),
(2, '图书', '各类书籍'),
(3, '服装', '男装、女装、童装'),
(4, '食品', '零食、饮料、生鲜');

-- 测试数据：用户
INSERT INTO users (id, username, email, status, created_at) VALUES
(1, 'alice', 'alice@example.com', 1, '2024-01-15 10:00:00'),
(2, 'bob', 'bob@example.com', 1, '2024-02-20 14:30:00'),
(3, 'charlie', 'charlie@example.com', 0, '2024-03-10 09:15:00'),
(4, 'diana', 'diana@example.com', 1, '2024-04-05 16:45:00');

-- 测试数据：商品
INSERT INTO products (id, name, category_id, price, stock, status, created_at) VALUES
(1, 'iPhone 15 Pro', 1, 8999.00, 100, 1, '2024-01-01'),
(2, 'MacBook Air M3', 1, 10499.00, 50, 1, '2024-01-01'),
(3, '《深入理解计算机系统》', 2, 139.00, 200, 1, '2024-02-01'),
(4, '《设计模式》', 2, 89.00, 150, 1, '2024-02-01'),
(5, '纯棉T恤', 3, 99.00, 300, 1, '2024-03-01'),
(6, '牛仔裤', 3, 299.00, 120, 1, '2024-03-01'),
(7, '薯片', 4, 9.90, 500, 1, '2024-04-01'),
(8, '可乐', 4, 3.50, 1000, 1, '2024-04-01');

-- 测试数据：订单
INSERT INTO orders (id, user_id, total_amount, status, created_at) VALUES
(1, 1, 8999.00, 'PAID', '2024-05-01 10:00:00'),
(2, 1, 228.00, 'PAID', '2024-05-02 11:30:00'),
(3, 2, 10499.00, 'SHIPPED', '2024-05-03 09:00:00'),
(4, 2, 398.00, 'PENDING', '2024-05-04 15:20:00'),
(5, 4, 108.90, 'PAID', '2024-05-05 18:00:00');

-- 测试数据：订单明细
INSERT INTO order_items (id, order_id, product_id, quantity, unit_price) VALUES
(1, 1, 1, 1, 8999.00),
(2, 2, 3, 1, 139.00),
(3, 2, 4, 1, 89.00),
(4, 3, 2, 1, 10499.00),
(5, 4, 5, 1, 99.00),
(6, 4, 6, 1, 299.00),
(7, 5, 5, 1, 99.00),
(8, 5, 7, 1, 9.90);
