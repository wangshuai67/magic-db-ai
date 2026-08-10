"""
快速验证测试 - 不依赖 MongoDB/TDengine 驱动
测试已有数据库和 AI 功能
"""
import sys
import os

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from tests.utils import api_get, api_post
from tests.config import BASE_URL, MYSQL_DS_ID


def test_basic_connection():
    """测试基础连接"""
    print("\n" + "=" * 60)
    print("1. 基础连接测试")
    print("=" * 60)

    try:
        result = api_get('/api/datasource/list', {})
        if result.get('code') == 200:
            datasources = result.get('data', [])
            print(f"[OK] 数据源列表: {len(datasources)} 个")

            # 显示前5个
            for ds in datasources[:5]:
                print(f"  - ID {ds['id']}: {ds['name']} ({ds['dbType']})")

            return True, len(datasources)
        else:
            print(f"[FAIL] 获取失败: {result.get('message')}")
            return False, 0
    except Exception as e:
        print(f"[ERROR] 异常: {e}")
        return False, 0


def test_mysql_metadata():
    """测试 MySQL 元数据"""
    print("\n" + "=" * 60)
    print("2. MySQL 元数据测试")
    print("=" * 60)

    try:
        # 获取数据库列表
        result = api_get('/api/metadata/databases', {
            'dataSourceId': MYSQL_DS_ID
        })
        if result.get('code') == 200:
            databases = result.get('data', [])
            print(f"[OK] 数据库列表: {len(databases)} 个")

            if databases:
                # 测试第一个数据库的表
                first_db = databases[0]
                print(f"\n查询数据库 '{first_db}' 的表...")

                tables_result = api_get('/api/metadata/tables', {
                    'dataSourceId': MYSQL_DS_ID,
                    'database': first_db
                })

                if tables_result.get('code') == 200:
                    tables = tables_result.get('data', [])
                    print(f"[OK] 表列表: {len(tables)} 张")

                    # 显示前3张表
                    for table in tables[:3]:
                        print(f"  - {table}")

                    return True
                else:
                    print(f"[FAIL] 查询表失败: {tables_result.get('message')}")
                    return False
            else:
                print("[WARN] 没有数据库")
                return True
        else:
            print(f"[FAIL] 查询失败: {result.get('message')}")
            return False
    except Exception as e:
        print(f"[ERROR] 异常: {e}")
        return False


def test_sql_execution():
    """测试 SQL 执行"""
    print("\n" + "=" * 60)
    print("3. SQL 执行测试")
    print("=" * 60)

    # 先获取一个可用的数据库
    try:
        db_result = api_get('/api/metadata/databases', {
            'dataSourceId': MYSQL_DS_ID
        })

        if db_result.get('code') != 200 or not db_result.get('data'):
            print("[SKIP] 没有可用数据库")
            return True

        database = db_result['data'][0]

        # 执行简单查询
        sql = f"SELECT 1 as test_value, 'Hello' as test_string"
        print(f"执行 SQL: {sql}")

        result = api_post('/api/sql/execute', {
            'sql': sql,
            'dataSourceId': MYSQL_DS_ID,
            'database': database
        })

        if result.get('code') == 200:
            data = result.get('data', {})
            rows = data.get('rows', [])
            print(f"[OK] 查询成功，返回 {len(rows)} 行")
            if rows:
                print(f"  结果: {rows[0]}")
            return True
        else:
            print(f"[FAIL] 执行失败: {result.get('message')}")
            return False
    except Exception as e:
        print(f"[ERROR] 异常: {e}")
        return False


def test_ai_providers():
    """测试 AI 提供商"""
    print("\n" + "=" * 60)
    print("4. AI 提供商测试")
    print("=" * 60)

    try:
        result = api_get('/api/ai/providers', {})
        if result.get('code') == 200:
            providers = result.get('data', [])
            print(f"[OK] 可用提供商: {len(providers)} 个")

            for p in providers:
                # 处理可能是字符串或字典的情况
                if isinstance(p, dict):
                    print(f"  - {p.get('name', 'unknown')}: {p.get('model', 'unknown')}")
                else:
                    print(f"  - {p}")

            return True, len(providers)
        else:
            print(f"[FAIL] 获取失败: {result.get('message')}")
            return False, 0
    except Exception as e:
        print(f"[ERROR] 异常: {e}")
        return False, 0


def test_nl2sql():
    """测试 NL2SQL"""
    print("\n" + "=" * 60)
    print("5. NL2SQL 测试")
    print("=" * 60)

    prompt = "查询所有数据"
    print(f"测试提示: {prompt}")

    try:
        result = api_post('/api/ai/generate-sql', {
            'description': prompt,
            'dataSourceId': MYSQL_DS_ID
        })

        if result.get('code') == 200:
            data = result.get('data', {})
            sql = data.get('sql', '')
            print(f"[OK] 生成 SQL: {sql}")
            return True
        else:
            msg = result.get('message', '')
            if 'API' in msg or 'key' in msg.lower():
                print(f"[WARN] AI 未配置: {msg}")
                print("  提示: 使用 start-backend-with-ai.ps1 启动后端")
                return None  # 未配置，不算失败
            else:
                print(f"[FAIL] 生成失败: {msg}")
                return False
    except Exception as e:
        print(f"[ERROR] 异常: {e}")
        return False


def test_explain_sql():
    """测试 SQL 解释"""
    print("\n" + "=" * 60)
    print("6. SQL 解释测试")
    print("=" * 60)

    sql = "SELECT * FROM users WHERE age > 25"
    print(f"测试 SQL: {sql}")

    try:
        result = api_post('/api/ai/explain-sql', {
            'sql': sql,
            'dataSourceId': MYSQL_DS_ID
        })

        if result.get('code') == 200:
            data = result.get('data', '')
            explanation = data if isinstance(data, str) else data.get('explanation', '')
            print(f"[OK] 解释: {explanation[:100]}...")
            return True
        else:
            msg = result.get('message', '')
            if 'API' in msg or 'key' in msg.lower():
                print(f"[WARN] AI 未配置: {msg}")
                print("  提示: 使用 start-backend-with-ai.ps1 启动后端")
                return None  # 未配置，不算失败
            else:
                print(f"[FAIL] 解释失败: {msg}")
                return False
    except Exception as e:
        print(f"[ERROR] 异常: {e}")
        return False


def main():
    """主测试流程"""
    print("\n" + "=" * 60)
    print("Magic-DB-AI 快速验证测试")
    print("=" * 60)
    print(f"后端地址: {BASE_URL}")
    print(f"测试数据源: MySQL (ID: {MYSQL_DS_ID})")

    results = []

    # 1. 基础连接
    success, ds_count = test_basic_connection()
    results.append(('基础连接', success))

    if not success:
        print("\n[ERROR] 后端服务不可用，测试终止")
        return

    # 2. MySQL 元数据
    success = test_mysql_metadata()
    results.append(('MySQL元数据', success))

    # 3. SQL 执行
    success = test_sql_execution()
    results.append(('SQL执行', success))

    # 4. AI 提供商
    success, provider_count = test_ai_providers()
    results.append(('AI提供商', success))

    # 5. NL2SQL
    success = test_nl2sql()
    if success is not None:  # None 表示未配置，不计入统计
        results.append(('NL2SQL', success))

    # 6. SQL 解释
    success = test_explain_sql()
    if success is not None:
        results.append(('SQL解释', success))

    # 汇总结果
    print("\n" + "=" * 60)
    print("测试结果汇总")
    print("=" * 60)

    total = len(results)
    passed = sum(1 for _, r in results if r)
    failed = sum(1 for _, r in results if not r)

    print(f"\n总测试项: {total}")
    print(f"通过: {passed}")
    print(f"失败: {failed}")
    print(f"通过率: {passed/total*100:.1f}%")

    print("\n详细结果:")
    for name, result in results:
        status = "[OK]" if result else "[FAIL]"
        print(f"  {status} {name}")

    # 环境信息
    print("\n" + "=" * 60)
    print("环境信息")
    print("=" * 60)
    print(f"数据源总数: {ds_count}")
    print(f"AI 提供商: {provider_count if 'provider_count' in locals() else 0}")

    print("\n" + "=" * 60)
    print("测试完成")
    print("=" * 60)

    if failed == 0:
        print("\n[OK] 所有测试通过！")
    else:
        print(f"\n[FAIL] {failed} 项测试失败，请检查")


if __name__ == '__main__':
    main()
