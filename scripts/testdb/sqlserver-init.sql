-- SQL Server 测试库初始化。表结构与其他库对齐。
--
-- 注意：mssql 官方镜像**没有** /docker-entrypoint-initdb.d 机制，
-- 所以这个文件不会被自动执行。容器 healthy 之后手动跑一次：
--
--   docker exec -i magic-test-sqlserver /opt/mssql-tools18/bin/sqlcmd \
--     -S 127.0.0.1 -U sa -P 'Sample_Magic_2026' -C -b -i /dev/stdin < scripts/testdb/sqlserver-init.sql
--
-- Windows PowerShell 下用：
--   Get-Content scripts\testdb\sqlserver-init.sql -Raw | docker exec -i magic-test-sqlserver `
--     /opt/mssql-tools18/bin/sqlcmd -S 127.0.0.1 -U sa -P 'Sample_Magic_2026' -C -b
--
-- scripts/testdb/seed-sqlserver.ps1 封装了上面这条命令，直接跑那个更省事。

IF DB_ID('magic_test') IS NULL
    CREATE DATABASE magic_test;
GO

USE magic_test;
GO

IF OBJECT_ID('dbo.magic_users', 'U') IS NULL
CREATE TABLE dbo.magic_users (
    id          INT IDENTITY(1,1) PRIMARY KEY,
    username    NVARCHAR(64)  NOT NULL UNIQUE,
    email       NVARCHAR(128) NOT NULL,
    age         INT NULL,
    is_active   BIT           NOT NULL CONSTRAINT df_magic_users_active DEFAULT 1,
    created_at  DATETIME2     NOT NULL CONSTRAINT df_magic_users_created DEFAULT SYSDATETIME()
);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'idx_magic_users_age')
    CREATE INDEX idx_magic_users_age ON dbo.magic_users (age);
GO

IF OBJECT_ID('dbo.magic_orders', 'U') IS NULL
CREATE TABLE dbo.magic_orders (
    id          INT IDENTITY(1,1) PRIMARY KEY,
    user_id     INT            NOT NULL,
    order_no    NVARCHAR(32)   NOT NULL UNIQUE,
    amount      DECIMAL(12, 2) NOT NULL,
    status      NVARCHAR(16)   NOT NULL,
    created_at  DATETIME2      NOT NULL CONSTRAINT df_magic_orders_created DEFAULT SYSDATETIME(),
    CONSTRAINT fk_magic_orders_user FOREIGN KEY (user_id) REFERENCES dbo.magic_users (id)
);
GO

IF NOT EXISTS (SELECT 1 FROM dbo.magic_users)
BEGIN
    INSERT INTO dbo.magic_users (username, email, age, is_active) VALUES
        (N'alice', N'alice@example.com',    30, 1),
        (N'bob',   N'bob@example.com',      25, 1),
        (N'carol', N'carol@example.com',    41, 0),
        (N'dave',  N'dave@example.com',     36, 1),
        (N'erin',  N'erin@example.com',     28, 1),
        (N'张三',  N'zhangsan@example.com', 33, 1),
        (N'李四',  N'lisi@example.com',     47, 1);

    INSERT INTO dbo.magic_orders (user_id, order_no, amount, status) VALUES
        (1, N'MO-20260101-0001',  99.00, N'PAID'),
        (1, N'MO-20260101-0002', 158.50, N'PENDING'),
        (2, N'MO-20260102-0003', 320.00, N'PAID'),
        (3, N'MO-20260103-0004',  12.90, N'CANCELLED'),
        (4, N'MO-20260104-0005', 999.99, N'PAID'),
        (6, N'MO-20260105-0006',  66.60, N'PAID');
END
GO

CREATE OR ALTER VIEW dbo.v_magic_user_orders AS
SELECT u.id AS user_id, u.username, COUNT(o.id) AS order_count, ISNULL(SUM(o.amount), 0) AS total_amount
FROM dbo.magic_users u
LEFT JOIN dbo.magic_orders o ON o.user_id = u.id
GROUP BY u.id, u.username;
GO
