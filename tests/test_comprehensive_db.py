"""
数据库综合功能测试
为每种数据库类型测试：创建库、创建表、创建视图、创建存储过程、创建函数、保存查询等
"""
import json
import sys
import os
from datetime import datetime

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from tests.utils import api_get, api_post
from tests.config import BASE_URL


# 数据库类型与测试 SQL 映射
DB_TEST_SQLS = {
    'MYSQL': {
        'create_database': "CREATE DATABASE IF NOT EXISTS test_magic_db DEFAULT CHARACTER SET utf8mb4",
        'drop_database': "DROP DATABASE IF EXISTS test_magic_db",
        'create_table': """
            CREATE TABLE IF NOT EXISTS test_users (
                id INT PRIMARY KEY AUTO_INCREMENT,
                name VARCHAR(100) NOT NULL,
                email VARCHAR(255) UNIQUE,
                age INT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        """,
        'insert_data': """
            INSERT INTO test_users (name, email, age) VALUES
            ('张三', 'zhangsan@test.com', 28),
            ('李四', 'lisi@test.com', 32),
            ('王五', 'wangwu@test.com', 25)
        """,
        'create_view': """
            CREATE OR REPLACE VIEW test_users_view AS
            SELECT id, name, email FROM test_users WHERE age > 25
        """,
        'create_procedure': """
            CREATE PROCEDURE test_get_user_count()
            BEGIN
                SELECT COUNT(*) as total FROM test_users;
            END
        """,
        'create_function': """
            CREATE FUNCTION test_get_user_name(user_id INT)
            RETURNS VARCHAR(100)
            DETERMINISTIC
            BEGIN
                DECLARE user_name VARCHAR(100);
                SELECT name INTO user_name FROM test_users WHERE id = user_id;
                RETURN user_name;
            END
        """,
        'query_data': "SELECT * FROM test_users ORDER BY id",
        'drop_view': "DROP VIEW IF EXISTS test_users_view",
        'drop_procedure': "DROP PROCEDURE IF EXISTS test_get_user_count",
        'drop_function': "DROP FUNCTION IF EXISTS test_get_user_name",
        'drop_table': "DROP TABLE IF EXISTS test_users"
    },
    'POSTGRESQL': {
        'create_database': "CREATE DATABASE test_magic_db",
        'drop_database': "DROP DATABASE IF EXISTS test_magic_db",
        'create_table': """
            CREATE TABLE IF NOT EXISTS test_users (
                id SERIAL PRIMARY KEY,
                name VARCHAR(100) NOT NULL,
                email VARCHAR(255) UNIQUE,
                age INTEGER,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        """,
        'insert_data': """
            INSERT INTO test_users (name, email, age) VALUES
            ('张三', 'zhangsan@test.com', 28),
            ('李四', 'lisi@test.com', 32),
            ('王五', 'wangwu@test.com', 25)
        """,
        'create_view': """
            CREATE OR REPLACE VIEW test_users_view AS
            SELECT id, name, email FROM test_users WHERE age > 25
        """,
        'create_function': """
            CREATE OR REPLACE FUNCTION test_get_user_count()
            RETURNS INTEGER AS $$
            BEGIN
                RETURN (SELECT COUNT(*) FROM test_users);
            END;
            $$ LANGUAGE plpgsql
        """,
        'query_data': "SELECT * FROM test_users ORDER BY id",
        'drop_view': "DROP VIEW IF EXISTS test_users_view",
        'drop_function': "DROP FUNCTION IF EXISTS test_get_user_count()",
        'drop_table': "DROP TABLE IF EXISTS test_users"
    },
    'MARIADB': {
        # MariaDB 与 MySQL 语法基本相同
        'create_database': "CREATE DATABASE IF NOT EXISTS test_magic_db DEFAULT CHARACTER SET utf8mb4",
        'drop_database': "DROP DATABASE IF EXISTS test_magic_db",
        'create_table': """
            CREATE TABLE IF NOT EXISTS test_users (
                id INT PRIMARY KEY AUTO_INCREMENT,
                name VARCHAR(100) NOT NULL,
                email VARCHAR(255) UNIQUE,
                age INT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        """,
        'insert_data': """
            INSERT INTO test_users (name, email, age) VALUES
            ('张三', 'zhangsan@test.com', 28),
            ('李四', 'lisi@test.com', 32),
            ('王五', 'wangwu@test.com', 25)
        """,
        'create_view': """
            CREATE OR REPLACE VIEW test_users_view AS
            SELECT id, name, email FROM test_users WHERE age > 25
        """,
        'query_data': "SELECT * FROM test_users ORDER BY id",
        'drop_view': "DROP VIEW IF EXISTS test_users_view",
        'drop_table': "DROP TABLE IF EXISTS test_users"
    },
    'SQLSERVER': {
        'create_database': "CREATE DATABASE test_magic_db",
        'drop_database': "DROP DATABASE IF EXISTS test_magic_db",
        'create_table': """
            IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'test_users')
            CREATE TABLE test_users (
                id INT PRIMARY KEY IDENTITY(1,1),
                name NVARCHAR(100) NOT NULL,
                email NVARCHAR(255) UNIQUE,
                age INT,
                created_at DATETIME DEFAULT GETDATE()
            )
        """,
        'insert_data': """
            INSERT INTO test_users (name, email, age) VALUES
            (N'张三', 'zhangsan@test.com', 28),
            (N'李四', 'lisi@test.com', 32),
            (N'王五', 'wangwu@test.com', 25)
        """,
        'create_view': """
            CREATE OR ALTER VIEW test_users_view AS
            SELECT id, name, email FROM test_users WHERE age > 25
        """,
        'create_procedure': """
            CREATE OR ALTER PROCEDURE test_get_user_count
            AS
            BEGIN
                SELECT COUNT(*) as total FROM test_users
            END
        """,
        'query_data': "SELECT * FROM test_users ORDER BY id",
        'drop_view': "DROP VIEW IF EXISTS test_users_view",
        'drop_procedure': "DROP PROCEDURE IF EXISTS test_get_user_count",
        'drop_table': "DROP TABLE IF EXISTS test_users"
    },
    'CLICKHOUSE': {
        'create_database': "CREATE DATABASE IF NOT EXISTS test_magic_db",
        'drop_database': "DROP DATABASE IF EXISTS test_magic_db",
        'create_table': """
            CREATE TABLE IF NOT EXISTS test_users (
                id UInt32,
                name String,
                email String,
                age UInt8,
                created_at DateTime DEFAULT now()
            ) ENGINE = MergeTree()
            ORDER BY id
        """,
        'insert_data': """
            INSERT INTO test_users (id, name, email, age) VALUES
            (1, '张三', 'zhangsan@test.com', 28),
            (2, '李四', 'lisi@test.com', 32),
            (3, '王五', 'wangwu@test.com', 25)
        """,
        'create_view': """
            CREATE OR REPLACE VIEW test_users_view AS
            SELECT id, name, email FROM test_users WHERE age > 25
        """,
        'query_data': "SELECT * FROM test_users ORDER BY id",
        'drop_view': "DROP VIEW IF EXISTS test_users_view",
        'drop_table': "DROP TABLE IF EXISTS test_users"
    },
    'STARROCKS': {
        'create_database': "CREATE DATABASE IF NOT EXISTS test_magic_db",
        'drop_database': "DROP DATABASE IF EXISTS test_magic_db",
        'create_table': """
            CREATE TABLE IF NOT EXISTS test_users (
                id INT,
                name VARCHAR(100),
                email VARCHAR(255),
                age INT,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            ) DUPLICATE KEY(id)
            DISTRIBUTED BY HASH(id) BUCKETS 1
        """,
        'insert_data': """
            INSERT INTO test_users (id, name, email, age) VALUES
            (1, '张三', 'zhangsan@test.com', 28),
            (2, '李四', 'lisi@test.com', 32),
            (3, '王五', 'wangwu@test.com', 25)
        """,
        'create_view': """
            CREATE OR REPLACE VIEW test_users_view AS
            SELECT id, name, email FROM test_users WHERE age > 25
        """,
        'query_data': "SELECT * FROM test_users ORDER BY id",
        'drop_view': "DROP VIEW IF EXISTS test_users_view",
        'drop_table': "DROP TABLE IF EXISTS test_users"
    }
}


def execute_sql(datasource_id, database, sql, description):
    """执行 SQL 并返回结果"""
    print(f"  {description}...")
    try:
        result = api_post('/api/sql/execute', {
            'sql': sql,
            'dataSourceId': datasource_id,
            'database': database
        })

        if result.get('code') == 200:
            print(f"    [OK] 成功")
            return True
        else:
            msg = result.get('message', '')
            print(f"    [FAIL] 失败: {msg[:100]}")
            return False
    except Exception as e:
        print(f"    [ERROR] 异常: {str(e)[:100]}")
        return False


def test_database_comprehensive(datasource_id, db_type, db_name):
    """综合测试单个数据库"""
    print("\n" + "=" * 60)
    print(f"测试数据库: {db_name} ({db_type})")
    print("=" * 60)

    if db_type not in DB_TEST_SQLS:
        print(f"[SKIP] 暂不支持 {db_type} 类型的测试")
        return {'total': 0, 'passed': 0, 'failed': 0}

    sqls = DB_TEST_SQLS[db_type]
    results = []

    # 1. 创建测试数据库
    if 'create_database' in sqls:
        success = execute_sql(datasource_id, db_name, sqls['create_database'], "创建测试数据库")
        results.append(('创建数据库', success))

    # 2. 创建表
    if 'create_table' in sqls:
        success = execute_sql(datasource_id, 'test_magic_db', sqls['create_table'], "创建测试表")
        results.append(('创建表', success))

    # 3. 插入数据
    if 'insert_data' in sqls:
        success = execute_sql(datasource_id, 'test_magic_db', sqls['insert_data'], "插入测试数据")
        results.append(('插入数据', success))

    # 4. 查询数据
    if 'query_data' in sqls:
        success = execute_sql(datasource_id, 'test_magic_db', sqls['query_data'], "查询数据")
        results.append(('查询数据', success))

    # 5. 创建视图
    if 'create_view' in sqls:
        success = execute_sql(datasource_id, 'test_magic_db', sqls['create_view'], "创建视图")
        results.append(('创建视图', success))

    # 6. 创建存储过程
    if 'create_procedure' in sqls:
        success = execute_sql(datasource_id, 'test_magic_db', sqls['create_procedure'], "创建存储过程")
        results.append(('创建存储过程', success))

    # 7. 创建函数
    if 'create_function' in sqls:
        success = execute_sql(datasource_id, 'test_magic_db', sqls['create_function'], "创建函数")
        results.append(('创建函数', success))

    # 清理：删除测试对象
    print("\n  清理测试对象...")
    if 'drop_view' in sqls:
        execute_sql(datasource_id, 'test_magic_db', sqls['drop_view'], "删除视图")
    if 'drop_procedure' in sqls:
        execute_sql(datasource_id, 'test_magic_db', sqls['drop_procedure'], "删除存储过程")
    if 'drop_function' in sqls:
        execute_sql(datasource_id, 'test_magic_db', sqls['drop_function'], "删除函数")
    if 'drop_table' in sqls:
        execute_sql(datasource_id, 'test_magic_db', sqls['drop_table'], "删除表")
    if 'drop_database' in sqls:
        execute_sql(datasource_id, db_name, sqls['drop_database'], "删除测试数据库")

    # 统计结果
    total = len(results)
    passed = sum(1 for _, r in results if r)
    failed = total - passed

    print(f"\n  测试结果: {passed}/{total} 通过")

    return {
        'total': total,
        'passed': passed,
        'failed': failed,
        'details': results
    }


def main():
    """主测试流程"""
    print("\n" + "=" * 60)
    print("数据库综合功能测试")
    print("=" * 60)
    print(f"后端地址: {BASE_URL}")
    print(f"测试时间: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}")

    # 获取所有数据源
    try:
        result = api_get('/api/datasource/list', {})
        if result.get('code') != 200:
            print("[ERROR] 无法获取数据源列表")
            return

        datasources = result.get('data', [])
        print(f"\n找到 {len(datasources)} 个数据源")

    except Exception as e:
        print(f"[ERROR] 异常: {e}")
        return

    # 测试每个数据源
    all_results = []

    for ds in datasources:
        ds_id = ds['id']
        ds_name = ds['name']
        db_type = ds['dbType']

        # 跳过不支持的类型
        if db_type not in DB_TEST_SQLS:
            print(f"\n[SKIP] {ds_name} ({db_type}) - 暂不支持")
            continue

        # 获取第一个数据库
        try:
            db_result = api_get('/api/metadata/databases', {
                'dataSourceId': ds_id
            })

            if db_result.get('code') != 200 or not db_result.get('data'):
                print(f"\n[SKIP] {ds_name} - 无法获取数据库列表")
                continue

            first_db = db_result['data'][0]

            # 执行综合测试
            test_result = test_database_comprehensive(ds_id, db_type, first_db)
            all_results.append({
                'name': ds_name,
                'type': db_type,
                'result': test_result
            })

        except Exception as e:
            print(f"\n[ERROR] {ds_name} 测试异常: {e}")
            continue

    # 汇总所有结果
    print("\n" + "=" * 60)
    print("测试汇总")
    print("=" * 60)

    total_tests = sum(r['result']['total'] for r in all_results)
    total_passed = sum(r['result']['passed'] for r in all_results)
    total_failed = sum(r['result']['failed'] for r in all_results)

    print(f"\n总测试数: {total_tests}")
    print(f"通过: {total_passed}")
    print(f"失败: {total_failed}")
    if total_tests > 0:
        print(f"通过率: {total_passed/total_tests*100:.1f}%")

    print("\n各数据库测试结果:")
    for r in all_results:
        result = r['result']
        status = "[OK]" if result['failed'] == 0 else "[FAIL]"
        print(f"  {status} {r['name']} ({r['type']}): {result['passed']}/{result['total']}")

    print("\n" + "=" * 60)
    print("测试完成")
    print("=" * 60)

    # 保存测试报告
    report_path = f"tests/data/comprehensive_test_report_{datetime.now().strftime('%Y%m%d_%H%M%S')}.json"
    with open(report_path, 'w', encoding='utf-8') as f:
        json.dump({
            'test_time': datetime.now().isoformat(),
            'total_tests': total_tests,
            'total_passed': total_passed,
            'total_failed': total_failed,
            'results': all_results
        }, f, ensure_ascii=False, indent=2)

    print(f"\n测试报告已保存: {report_path}")


if __name__ == '__main__':
    main()
