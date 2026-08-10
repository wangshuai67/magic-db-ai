"""
创建 routine-source 测试所需的数据库对象

在各数据库创建测试存储过程/函数，供 test_routine_source.py 使用
"""
import sys
import os
sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))

from tests.utils import api_post, ok, fail
from tests.config import MYSQL_DS_ID, MYSQL_DB

def create_mysql_test_objects():
    """在 MySQL 创建测试存储过程（带 DEFINER）"""
    print("\n[setup] 创建 MySQL 测试对象")

    if MYSQL_DS_ID is None:
        print("  SKIP: 未配置 MySQL 数据源")
        return

    # 删除旧对象（如果存在）
    drop_sqls = [
        "DROP PROCEDURE IF EXISTS test_proc",
        "DROP FUNCTION IF EXISTS test_func",
    ]

    for sql in drop_sqls:
        try:
            api_post("/api/sql/execute", body={
                "dataSourceId": MYSQL_DS_ID,
                "database": MYSQL_DB or "testdata",
                "sql": sql,
                "maxRows": 1
            })
        except Exception:
            pass  # 可能不存在，忽略

    # 创建带 DEFINER 的存储过程
    create_proc = """
    CREATE DEFINER=`root`@`localhost` PROCEDURE test_proc()
    BEGIN
        SELECT 1 AS result;
    END
    """

    create_func = """
    CREATE DEFINER=`root`@`localhost` FUNCTION test_func(x INT)
    RETURNS INT
    DETERMINISTIC
    BEGIN
        RETURN x * 2;
    END
    """

    try:
        api_post("/api/sql/execute", body={
            "dataSourceId": MYSQL_DS_ID,
            "database": MYSQL_DB or "testdata",
            "sql": create_proc,
            "maxRows": 1
        })
        ok("创建 test_proc 存储过程")
    except Exception as e:
        fail("创建 test_proc", e)

    try:
        api_post("/api/sql/execute", body={
            "dataSourceId": MYSQL_DS_ID,
            "database": MYSQL_DB or "testdata",
            "sql": create_func,
            "maxRows": 1
        })
        ok("创建 test_func 函数")
    except Exception as e:
        fail("创建 test_func", e)


def create_postgres_test_objects():
    """在 PostgreSQL 创建测试函数（含重载）"""
    print("\n[setup] 创建 PostgreSQL 测试对象（需先创建数据源）")
    print("  SKIP: PostgreSQL 数据源 ID 未配置")
    # TODO: 创建数据源后补充


if __name__ == "__main__":
    create_mysql_test_objects()
    create_postgres_test_objects()
