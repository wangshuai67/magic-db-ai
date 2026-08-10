"""
完整回归测试 + AI 功能测试
包含：数据库连接、元数据查询、AI NL2SQL、AI SQL解释
"""
import json
import sys
import os
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from tests.utils import api_get, api_post
from tests.config import BASE_URL, MYSQL_DS_ID


def test_ai_providers():
    """测试 AI 提供商列表"""
    print("\n" + "=" * 60)
    print("AI 功能测试 - 1. 获取 AI 提供商列表")
    print("=" * 60)

    try:
        result = api_get('/api/ai/providers', {})
        if result.get('code') == 200:
            providers = result.get('data', [])
            print(f"[OK] 可用提供商: {len(providers)} 个")
            for p in providers:
                print(f"  - {p.get('name')}: {p.get('model')}")
            return True
        else:
            print(f"[FAIL] 获取失败: {result.get('message')}")
            return False
    except Exception as e:
        print(f"[ERROR] 异常: {e}")
        return False


def test_nl2sql_sync():
    """测试 NL2SQL（同步）"""
    print("\n" + "=" * 60)
    print("AI 功能测试 - 2. NL2SQL 生成（同步）")
    print("=" * 60)

    test_cases = [
        "查询所有用户",
        "统计每个城市的用户数量",
        "查询年龄大于25岁的用户姓名和邮箱"
    ]

    success = 0
    for i, prompt in enumerate(test_cases, 1):
        print(f"\n测试用例 {i}: {prompt}")
        try:
            result = api_post('/api/ai/generate-sql', {
                'prompt': prompt,
                'dataSourceId': MYSQL_DS_ID
            })
            if result.get('code') == 200:
                sql = result.get('data', {}).get('sql', '')
                print(f"[OK] 生成 SQL: {sql[:100]}...")
                success += 1
            else:
                print(f"[FAIL] 生成失败: {result.get('message')}")
        except Exception as e:
            print(f"[ERROR] 异常: {e}")

    print(f"\n同步 NL2SQL 测试: {success}/{len(test_cases)} 通过")
    return success == len(test_cases)


def test_nl2sql_stream():
    """测试 NL2SQL（SSE 流式）"""
    print("\n" + "=" * 60)
    print("AI 功能测试 - 3. NL2SQL 生成（SSE 流式）")
    print("=" * 60)

    prompt = "查询最近7天注册的用户"
    print(f"测试用例: {prompt}")

    try:
        import requests
        url = f"{BASE_URL}/api/ai/generate-sql/stream"
        data = {
            'prompt': prompt,
            'dataSourceId': MYSQL_DS_ID
        }

        response = requests.post(url, json=data, stream=True, timeout=30)

        if response.status_code == 200:
            print("[OK] SSE 流式响应:")
            chunks = []
            for line in response.iter_lines():
                if line:
                    line_str = line.decode('utf-8')
                    if line_str.startswith('data: '):
                        chunk = line_str[6:]
                        if chunk != '[DONE]':
                            chunks.append(chunk)
                            print(f"  {chunk}", end='', flush=True)
            print()
            print(f"[OK] 接收到 {len(chunks)} 个数据块")
            return True
        else:
            print(f"[FAIL] HTTP {response.status_code}")
            return False
    except Exception as e:
        print(f"[ERROR] 异常: {e}")
        return False


def test_explain_sql_sync():
    """测试 SQL 解释（同步）"""
    print("\n" + "=" * 60)
    print("AI 功能测试 - 4. SQL 解释（同步）")
    print("=" * 60)

    test_sql = "SELECT u.name, COUNT(o.id) as order_count FROM users u LEFT JOIN orders o ON u.id = o.user_id GROUP BY u.id"
    print(f"测试 SQL: {test_sql[:80]}...")

    try:
        result = api_post('/api/ai/explain-sql', {
            'sql': test_sql,
            'dataSourceId': MYSQL_DS_ID
        })
        if result.get('code') == 200:
            explanation = result.get('data', {}).get('explanation', '')
            print(f"[OK] 解释内容: {explanation[:200]}...")
            return True
        else:
            print(f"[FAIL] 解释失败: {result.get('message')}")
            return False
    except Exception as e:
        print(f"[ERROR] 异常: {e}")
        return False


def test_explain_sql_stream():
    """测试 SQL 解释（SSE 流式）"""
    print("\n" + "=" * 60)
    print("AI 功能测试 - 5. SQL 解释（SSE 流式）")
    print("=" * 60)

    test_sql = "SELECT * FROM users WHERE age > 25 ORDER BY created_at DESC LIMIT 10"
    print(f"测试 SQL: {test_sql}")

    try:
        import requests
        url = f"{BASE_URL}/api/ai/explain-sql/stream"
        data = {
            'sql': test_sql,
            'dataSourceId': MYSQL_DS_ID
        }

        response = requests.post(url, json=data, stream=True, timeout=30)

        if response.status_code == 200:
            print("[OK] SSE 流式响应:")
            chunks = []
            for line in response.iter_lines():
                if line:
                    line_str = line.decode('utf-8')
                    if line_str.startswith('data: '):
                        chunk = line_str[6:]
                        if chunk != '[DONE]':
                            chunks.append(chunk)
                            print(f"  {chunk}", end='', flush=True)
            print()
            print(f"[OK] 接收到 {len(chunks)} 个数据块")
            return True
        else:
            print(f"[FAIL] HTTP {response.status_code}")
            return False
    except Exception as e:
        print(f"[ERROR] 异常: {e}")
        return False


def run_full_regression():
    """运行完整回归测试"""
    print("\n" + "=" * 60)
    print("运行完整回归测试套件")
    print("=" * 60)

    try:
        import subprocess
        result = subprocess.run(
            ['python', '-m', 'tests.run_all'],
            cwd=os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
            capture_output=True,
            text=True,
            timeout=600
        )

        # 解析输出
        output = result.stdout
        if '通过' in output:
            print("[OK] 回归测试完成")
            # 提取统计信息
            lines = output.split('\n')
            for line in lines:
                if '通过' in line or '失败' in line or '跳过' in line:
                    print(f"  {line.strip()}")
            return True
        else:
            print("[FAIL] 回归测试失败")
            print(output[-500:])  # 打印最后500字符
            return False
    except Exception as e:
        print(f"[ERROR] 异常: {e}")
        return False


def main():
    """主测试流程"""
    print("\n" + "=" * 60)
    print("Magic-DB-AI 完整测试（数据库 + AI）")
    print("=" * 60)
    print(f"后端地址: {BASE_URL}")
    print(f"测试数据源: MySQL (ID: {MYSQL_DS_ID})")

    results = {
        'ai_providers': False,
        'nl2sql_sync': False,
        'nl2sql_stream': False,
        'explain_sync': False,
        'explain_stream': False,
        'regression': False
    }

    try:
        # 1. AI 提供商测试
        results['ai_providers'] = test_ai_providers()
        time.sleep(1)

        # 2. NL2SQL 同步测试
        results['nl2sql_sync'] = test_nl2sql_sync()
        time.sleep(1)

        # 3. NL2SQL 流式测试
        results['nl2sql_stream'] = test_nl2sql_stream()
        time.sleep(1)

        # 4. SQL 解释同步测试
        results['explain_sync'] = test_explain_sql_sync()
        time.sleep(1)

        # 5. SQL 解释流式测试
        results['explain_stream'] = test_explain_sql_stream()
        time.sleep(1)

        # 6. 完整回归测试
        print("\n" + "=" * 60)
        print("准备运行完整回归测试（74项测试）...")
        print("=" * 60)
        choice = input("是否运行完整回归测试？(yes/no): ").strip().lower()
        if choice == 'yes':
            results['regression'] = run_full_regression()
        else:
            print("跳过完整回归测试")

        # 汇总结果
        print("\n" + "=" * 60)
        print("测试结果汇总")
        print("=" * 60)

        total = len(results)
        passed = sum(1 for v in results.values() if v)

        print(f"\n总测试项: {total}")
        print(f"通过: {passed}")
        print(f"失败: {total - passed}")
        print(f"通过率: {passed/total*100:.1f}%")

        print("\n详细结果:")
        for name, result in results.items():
            status = "[OK]" if result else "[FAIL]"
            print(f"  {status} {name}")

        print("\n" + "=" * 60)
        print("测试完成")
        print("=" * 60)

    except KeyboardInterrupt:
        print("\n\n测试被用户中断")
    except Exception as e:
        print(f"\n\n测试异常: {e}")
        import traceback
        traceback.print_exc()


if __name__ == '__main__':
    main()
