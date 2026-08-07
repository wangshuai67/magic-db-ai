-- 演示用元数据：内置 SQLite 示例库（仅在 data_source 表为空时插入，避免每次启动覆盖用户数据/密码）
-- 之前用 MERGE INTO ... KEY (id) 每次启动重写 id=1..15 的记录，未列出的 password 字段会被置 NULL，
-- 导致重启后所有非 SQLite/H2 的数据源密码丢失，必须重新填密码才能连接。

INSERT INTO data_source (id, name, db_type, host, port, database_name, username, url, driver_class, properties, create_time, update_time)
SELECT 1, '演示：SQLite 示例库（内置）', 'SQLITE', NULL, NULL, NULL, NULL,
       'jdbc:sqlite::resource:demo/magic-demo.db', 'org.sqlite.JDBC', NULL,
       CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM data_source);

INSERT INTO sql_history (data_source_id, database_name, sql_content, execution_time, row_count, status, error_message)
SELECT 1, NULL, 'SELECT * FROM product ORDER BY id', 5, 4, 1, NULL
WHERE NOT EXISTS (SELECT 1 FROM sql_history);
INSERT INTO sql_history (data_source_id, database_name, sql_content, execution_time, row_count, status, error_message)
SELECT 1, NULL, 'SELECT c.name, c.city, COUNT(o.id) AS order_cnt FROM customer c LEFT JOIN orders o ON c.id = o.customer_id GROUP BY c.id, c.name, c.city', 8, 3, 1, NULL
WHERE NOT EXISTS (SELECT 1 FROM sql_history WHERE sql_content LIKE 'SELECT c.name%order_cnt%');
INSERT INTO sql_history (data_source_id, database_name, sql_content, execution_time, row_count, status, error_message)
SELECT 1, NULL, 'SELECT o.id, c.name AS customer, p.name AS product, o.qty, o.amount, o.status FROM orders o JOIN customer c ON o.customer_id = c.id JOIN product p ON o.product_id = p.id ORDER BY o.id', 12, 4, 1, NULL
WHERE NOT EXISTS (SELECT 1 FROM sql_history WHERE sql_content LIKE 'SELECT o.id, c.name AS customer%');
INSERT INTO sql_history (data_source_id, database_name, sql_content, execution_time, row_count, status, error_message)
SELECT 1, NULL, 'SELECT category, SUM(price) AS sum_price, COUNT(*) AS cnt FROM product GROUP BY category', 4, 2, 1, NULL
WHERE NOT EXISTS (SELECT 1 FROM sql_history WHERE sql_content LIKE 'SELECT category, SUM(price)%');
INSERT INTO sql_history (data_source_id, database_name, sql_content, execution_time, row_count, status, error_message)
SELECT 1, NULL, 'SELECT * FROM orders WHERE status = ''PAID'' ORDER BY created_at DESC', 3, 2, 1, NULL
WHERE NOT EXISTS (SELECT 1 FROM sql_history WHERE sql_content LIKE 'SELECT * FROM orders WHERE status = ''PAID''%');

-- 内置 SQL 代码片段（MERGE 防重复，覆盖除用户自定义字段外的内容）
MERGE INTO sql_snippet (id, title, content, category, tags, sort_order, deleted) KEY (id) VALUES
(1,  '按时间窗口查询', 'WHERE created_at >= CURRENT_DATE - INTERVAL ''7'' DAY\n  AND created_at < CURRENT_DATE', '查询条件', '日期,时间', 10, 0),
(2,  '分页查询（MySQL）', 'SELECT *\nFROM table_name\nWHERE 1=1\nLIMIT 20 OFFSET 0;', '查询条件', '分页,MySQL', 20, 0),
(3,  '分页查询（PostgreSQL）', 'SELECT *\nFROM table_name\nWHERE 1=1\nLIMIT 20 OFFSET 0;', '查询条件', '分页,PostgreSQL', 21, 0),
(4,  'EXISTS 子查询', 'WHERE EXISTS (\n  SELECT 1 FROM related_table r\n  WHERE r.parent_id = t.id\n)', '查询条件', 'EXISTS,子查询', 30, 0),
(5,  'NOT EXISTS 排除', 'WHERE NOT EXISTS (\n  SELECT 1 FROM excluded_table e\n  WHERE e.id = t.id\n)', '查询条件', 'NOT EXISTS,排除', 31, 0),
(6,  'IN 子查询', 'WHERE id IN (\n  SELECT foreign_id FROM child_table\n  WHERE status = ''ACTIVE''\n)', '查询条件', 'IN,子查询', 32, 0),
(7,  'BETWEEN 日期范围', 'WHERE order_date BETWEEN ''2024-01-01'' AND ''2024-12-31''', '查询条件', '日期,范围', 33, 0),
(8,  '模糊搜索', 'WHERE name LIKE CONCAT(''%'', :keyword, ''%'')\n   OR code LIKE CONCAT(''%'', :keyword, ''%'')', '查询条件', 'LIKE,搜索', 34, 0),
(9,  'LEFT JOIN 模板', 'SELECT a.*, b.col_name\nFROM table_a a\nLEFT JOIN table_b b ON a.id = b.a_id', '多表查询', 'JOIN,LEFT JOIN', 40, 0),
(10, 'INNER JOIN 多表关联', 'SELECT a.name, b.order_no, c.product_name\nFROM customers a\nINNER JOIN orders b ON a.id = b.customer_id\nINNER JOIN order_items c ON b.id = c.order_id', '多表查询', 'JOIN,INNER JOIN,多表', 41, 0),
(11, '自连接（上下级）', 'SELECT e.name AS employee, m.name AS manager\nFROM employees e\nLEFT JOIN employees m ON e.manager_id = m.id', '多表查询', '自连接,层级', 42, 0),
(12, 'CROSS JOIN 笛卡尔积', 'SELECT a.name, b.name\nFROM table_a a\nCROSS JOIN table_b b', '多表查询', 'CROSS JOIN,笛卡尔积', 43, 0),
(13, '聚合统计', 'SELECT category,\n       COUNT(*) AS total,\n       SUM(amount) AS sum_amount,\n       AVG(amount) AS avg_amount,\n       MIN(amount) AS min_amount,\n       MAX(amount) AS max_amount\nFROM orders\nGROUP BY category', '聚合分析', 'GROUP BY,聚合,统计', 50, 0),
(14, '分组 TOP N', 'SELECT * FROM (\n  SELECT *,\n         ROW_NUMBER() OVER (PARTITION BY category ORDER BY amount DESC) AS rn\n  FROM orders\n) t\nWHERE rn <= 3', '聚合分析', 'ROW_NUMBER,TOP N,窗口函数', 51, 0),
(15, '分组筛选 HAVING', 'SELECT department, COUNT(*) AS cnt\nFROM employees\nGROUP BY department\nHAVING COUNT(*) > 5\nORDER BY cnt DESC', '聚合分析', 'HAVING,GROUP BY', 52, 0),
(16, '累计求和', 'SELECT date,\n       amount,\n       SUM(amount) OVER (ORDER BY date) AS running_total\nFROM daily_sales', '聚合分析', '窗口函数,累计,求和', 53, 0),
(17, '环比增长率', 'SELECT date,\n       amount,\n       LAG(amount) OVER (ORDER BY date) AS prev_amount,\n       ROUND((amount - LAG(amount) OVER (ORDER BY date))\n             / NULLIF(LAG(amount) OVER (ORDER BY date), 0) * 100, 2) AS growth_pct\nFROM daily_sales', '聚合分析', 'LAG,环比,增长率,窗口函数', 54, 0),
(18, 'INSERT INTO SELECT', 'INSERT INTO target_table (col1, col2, col3)\nSELECT col1, col2, col3\nFROM source_table\nWHERE status = ''ACTIVE'';', '数据操作', 'INSERT,SELECT', 60, 0),
(19, '批量 INSERT', 'INSERT INTO table_name (col1, col2, col3) VALUES\n  (''val1'', ''val2'', ''val3''),\n  (''val4'', ''val5'', ''val6''),\n  (''val7'', ''val8'', ''val9'');', '数据操作', 'INSERT,批量', 61, 0),
(20, 'UPDATE JOIN 关联更新', 'UPDATE target_table t\nJOIN source_table s ON t.id = s.id\nSET t.col1 = s.col1,\n    t.updated_at = NOW()', '数据操作', 'UPDATE,JOIN', 62, 0),
(21, 'DELETE 关联删除', 'DELETE t FROM target_table t\nINNER JOIN exclude_list e ON t.id = e.ref_id', '数据操作', 'DELETE,JOIN', 63, 0),
(22, 'UPSERT（MySQL）', 'INSERT INTO table_name (id, name, value)\nVALUES (1, ''test'', 100)\nON DUPLICATE KEY UPDATE\n  name = VALUES(name),\n  value = VALUES(value);', '数据操作', 'UPSERT,MySQL,ON DUPLICATE KEY', 64, 0),
(23, 'MERGE（Oracle/SQL Server）', 'MERGE INTO target_table t\nUSING source_table s ON (t.id = s.id)\nWHEN MATCHED THEN\n  UPDATE SET t.col1 = s.col1\nWHEN NOT MATCHED THEN\n  INSERT (id, col1) VALUES (s.id, s.col1);', '数据操作', 'MERGE,Oracle,SQL Server', 65, 0),
(24, '创建表', 'CREATE TABLE users (\n  id          BIGINT AUTO_INCREMENT PRIMARY KEY,\n  username    VARCHAR(50) NOT NULL UNIQUE,\n  email       VARCHAR(100),\n  status      TINYINT DEFAULT 1,\n  created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP,\n  updated_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP\n);', 'DDL', 'CREATE TABLE,建表', 70, 0),
(25, '添加列', 'ALTER TABLE table_name\n  ADD COLUMN new_column VARCHAR(100) DEFAULT NULL\n  AFTER existing_column;', 'DDL', 'ALTER TABLE,添加列', 71, 0),
(26, '创建索引', 'CREATE INDEX idx_table_name_column\n  ON table_name (column_name);', 'DDL', 'CREATE INDEX,索引', 72, 0),
(27, '创建视图', 'CREATE OR REPLACE VIEW v_order_summary AS\nSELECT\n  c.name AS customer,\n  COUNT(o.id) AS order_count,\n  SUM(o.amount) AS total_amount\nFROM customers c\nLEFT JOIN orders o ON c.id = o.customer_id\nGROUP BY c.id, c.name;', 'DDL', 'CREATE VIEW,视图', 73, 0),
(28, 'CTE 递归查询', 'WITH RECURSIVE org_tree AS (\n  SELECT id, name, parent_id, 1 AS level\n  FROM departments\n  WHERE parent_id IS NULL\n  UNION ALL\n  SELECT d.id, d.name, d.parent_id, ot.level + 1\n  FROM departments d\n  INNER JOIN org_tree ot ON d.parent_id = ot.id\n)\nSELECT * FROM org_tree ORDER BY level, name;', '高级查询', 'CTE,递归,层级', 80, 0),
(29, 'PIVOT 行转列', 'SELECT name,\n  MAX(CASE WHEN quarter = 1 THEN revenue ELSE 0 END) AS q1,\n  MAX(CASE WHEN quarter = 2 THEN revenue ELSE 0 END) AS q2,\n  MAX(CASE WHEN quarter = 3 THEN revenue ELSE 0 END) AS q3,\n  MAX(CASE WHEN quarter = 4 THEN revenue ELSE 0 END) AS q4\nFROM sales_data\nGROUP BY name;', '高级查询', 'PIVOT,行转列', 81, 0),
(30, 'UNPIVOT 列转行', 'SELECT name, ''Q1'' AS quarter, q1 AS revenue FROM quarterly_sales\nUNION ALL\nSELECT name, ''Q2'', q2 FROM quarterly_sales\nUNION ALL\nSELECT name, ''Q3'', q3 FROM quarterly_sales\nUNION ALL\nSELECT name, ''Q4'', q4 FROM quarterly_sales', '高级查询', 'UNPIVOT,列转行', 82, 0),
(31, '去重查询', 'SELECT * FROM table_name\nWHERE id IN (\n  SELECT MIN(id)\n  FROM table_name\n  GROUP BY unique_key1, unique_key2\n)', '高级查询', '去重,DISTINCT', 83, 0),
(32, '查找重复数据', 'SELECT col1, col2, COUNT(*) AS dup_count\nFROM table_name\nGROUP BY col1, col2\nHAVING COUNT(*) > 1\nORDER BY dup_count DESC', '高级查询', '重复,GROUP BY', 84, 0),
(33, '随机取样', 'SELECT * FROM table_name\nORDER BY RAND()\nLIMIT 100', '高级查询', '随机,取样,RAND', 85, 0),
(34, 'NULL 处理', 'SELECT\n  COALESCE(phone, ''N/A'') AS phone,\n  IFNULL(email, ''未设置'') AS email,\n  NULLIF(score, 0) AS score_non_zero\nFROM users', '查询条件', 'NULL,COALESCE,IFNULL', 35, 0),
(35, 'CASE 条件表达式', 'SELECT name,\n  CASE\n    WHEN score >= 90 THEN ''优秀''\n    WHEN score >= 80 THEN ''良好''\n    WHEN score >= 60 THEN ''及格''\n    ELSE ''不及格''\n  END AS grade\nFROM students', '查询条件', 'CASE,条件', 36, 0);

-- AI 供应商预设配置已迁移到 AiProviderSeedInitializer（Java）。
-- 原先这里用 MERGE ... KEY(id)，而 Electron 档位 spring.sql.init.mode=always，
-- 导致每次启动都把用户改过的 model / is_default / enabled 覆盖回种子值。
-- 现在改为「缺失才插入、已存在不覆盖」，供应商平台信息统一由 AiProviderCatalog 维护。

