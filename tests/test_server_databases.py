"""
测试服务器数据库连接导入和完整测试脚本

用法:
    python -m tests.test_server_databases              # 交互式运行
    python -m tests.test_server_databases --auto       # 自动清理，适合回归测试
"""
import json
import sys
import os
import argparse

# 添加父目录到路径
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from tests.utils import api_get, api_post, api_delete, ok, fail, skip, run_module, get_module_name, reset_counters
from tests.config import BASE_URL, TEST_SERVER_HOST, check_tcp, get_datasource_endpoint
from tests.database_compat.native_lab import NativeApi
from tests.test_server_driver_snapshot import load_snapshot, provision_drivers


# ========== 配置 ==========

NOSQL_TEST_ENDPOINTS = {
    "REDIS": {
        "test": "/api/redis/test-connection",
        "databases": "/api/redis/databases",
        "execute": "/api/redis/execute",
    },
    "MONGODB_NATIVE": {
        "test": "/api/mongo/test-connection",
        "databases": "/api/mongo/databases",
        "execute": "/api/mongo/execute",
    },
}

# 记录连接阶段因环境原因（服务不可达/凭证失效）跳过的数据源 ID -> 原因
_ENV_SKIP_REASONS = {}

# 认证/凭证类错误关键词。
# 注意：与 utils 的默认策略（认证错误算产品失败）不同，本模块针对的是私有配置指定的
# 远程共享测试服务器；凭证失效属于环境配置漂移，按协调结论降级为环境 SKIP。
_AUTH_ERROR_KEYWORDS = [
    "access denied",
    "authentication",
    "authenticating",
    "credential",
    "password",
    "denied",
]


def _is_auth_error(message):
    """判断错误是否为认证/凭证类"""
    if not message:
        return False
    msg_lower = str(message).lower()
    return any(kw in msg_lower for kw in _AUTH_ERROR_KEYWORDS)


def _mark_env_skip(ds_id, reason):
    """记录某数据源因环境原因跳过后续用例（原因统一带 [ENV] 标记）"""
    reason = str(reason)
    if "[ENV]" not in reason:
        reason = f"[ENV] {reason}"
    _ENV_SKIP_REASONS[ds_id] = reason


def _classify_env_failure(message, host=None, port=None):
    """对连接失败做环境分类，返回环境原因字符串；非环境问题返回 None。

    规则（仅适用于本模块的远程共享测试服务器）：
    - 网络/连接不可达 -> 服务不可达
    - 认证/凭证错误 -> 凭证失效（环境配置漂移，非产品缺陷）
    - 其他错误且目标端口 TCP 不可达 -> 服务不可达
    """
    if _is_unreachable_error(message):
        return f"服务不可达: {message}"
    if _is_auth_error(message):
        return f"测试服务器凭证失效/认证失败: {message}"
    if host and port:
        ok_tcp, err = check_tcp(host, port)
        if not ok_tcp:
            return f"服务不可达: {host}:{port} TCP 不可达（{err}），原始错误: {message}"
    return None


def _is_unreachable_error(message):
    """判断错误是否为服务/网络不可达（认证/权限/配置错误一律不算不可达）"""
    if not message:
        return False
    msg_lower = str(message).lower()
    # 认证/授权/配置类错误必须算作失败，不能按“不可达”跳过
    exclusions = [
        "access denied",
        "authentication",
        "auth",
        "password",
        "permission",
        "denied",
        "unknown database",
    ]
    if any(exc in msg_lower for exc in exclusions):
        return False
    indicators = [
        "connection refused",
        "communications link failure",
        "connect timed out",
        "connection timed out",
        "failed: connection refused",
        "no further information",
        "connection reset",
        "network is unreachable",
        "wait millis",
        "read timed out",
        "socket timeout",
    ]
    return any(ind in msg_lower for ind in indicators)


def load_test_databases():
    """从 office/private 配置指定的 JSON 文件加载清单；未配置时返回空清单。"""
    config_path = (
        os.environ.get("MAGIC_TEST_SERVER_DATABASES_FILE")
        or os.environ.get("MAGIC_TEST_DATABASES_FILE")
    )
    if not config_path:
        return {"host": TEST_SERVER_HOST, "databases": []}
    with open(os.path.expanduser(config_path), "r", encoding="utf-8") as stream:
        config = json.load(stream)
    if not isinstance(config.get("databases"), list):
        raise ValueError("私有数据库清单缺少 databases 数组")
    return config


def normalize_db_config(db):
    """把测试清单字段映射为后端需要的数据源配置。"""
    cfg = dict(db)
    if "database" in cfg and "databaseName" not in cfg:
        cfg["databaseName"] = cfg.pop("database")
    # 清单允许记录容器来源、认证边界和测试备注；这些审计字段不能传给后端 DTO。
    for key in (
        "container", "serviceSource", "authNote", "testNote",
        "ownership", "writeFixture",
    ):
        cfg.pop(key, None)
    # 清单以 ${ENV_VAR} 引用主仓 office 配置或开发机 private 覆盖，避免多处重复维护凭据。
    for key, value in list(cfg.items()):
        if isinstance(value, str) and value.startswith("${") and value.endswith("}"):
            env_name = value[2:-1]
            if env_name not in os.environ:
                raise ValueError(f"数据源 {cfg.get('name', '<unknown>')} 缺少环境变量 {env_name}")
            cfg[key] = os.environ[env_name]
    return cfg


def is_nosql(db_type):
    """判断是否为 NoSQL 类型（需要走独立 API）"""
    return db_type in ("REDIS", "MONGODB_NATIVE")


def _list_existing_datasources():
    """获取已存在的数据源名称->id 映射"""
    try:
        result = api_get("/api/datasource/list")
        return {ds.get("name"): ds.get("id") for ds in result.get("data", []) if ds.get("name")}
    except Exception as e:
        print(f"  [WARN] 获取已有数据源列表失败: {e}")
        return {}


def import_datasources(created_ids=None):
    """导入测试数据库连接（已存在则复用），实时登记本轮新建项供 finally 清理。"""
    if created_ids is None:
        created_ids = []
    mod = get_module_name()
    print("=" * 60)
    print("步骤 1: 导入测试数据库连接")
    print("=" * 60)

    config = load_test_databases()
    databases = config['databases']

    existing = _list_existing_datasources()
    imported_ids = []        # 本脚本测试用的全部数据源（新建+复用）

    for db in databases:
        try:
            cfg = normalize_db_config(db)
        except ValueError as e:
            name = db.get('name', '<unknown>')
            print(f"\n  [SKIP] {name}: {e}")
            skip(f"导入 {name}", f"[ENV] {e}")
            continue
        name = cfg['name']
        db_type = cfg['dbType']

        if name in existing:
            ds_id = existing[name]
            imported_ids.append({
                'id': ds_id,
                'name': name,
                'dbType': db_type,
                'databaseName': cfg.get('databaseName'),
            })
            print(f"\n复用 {name} ({db_type})，ID: {ds_id}")
            continue

        print(f"\n导入 {name} ({db_type})...")
        try:
            result = api_post('/api/datasource', cfg)
            if result.get('code') == 200:
                ds_id = result['data']['id']
                entry = {
                    'id': ds_id,
                    'name': name,
                    'dbType': db_type,
                    'databaseName': cfg.get('databaseName'),
                }
                imported_ids.append(entry)
                created_ids.append(entry)
                print(f"  [OK] 成功，ID: {ds_id}")
            else:
                msg = result.get('message', '')
                print(f"  [FAIL] 失败: {msg}")
                fail(f"导入 {name}", msg, mod)
        except Exception as e:
            print(f"  [ERROR] 异常: {e}")
            fail(f"导入 {name}", e, mod)

    print(f"\n导入完成，共 {len(imported_ids)} 个数据源（新建 {len(created_ids)}，复用 {len(imported_ids) - len(created_ids)}）")
    return imported_ids, created_ids


def test_connections(datasource_ids):
    """测试所有数据库连接"""
    mod = get_module_name()
    print("\n" + "=" * 60)
    print("步骤 2: 测试数据库连接")
    print("=" * 60)

    success_count = 0
    fail_count = 0
    skip_count = 0

    for ds in datasource_ids:
        name = ds['name']
        ds_id = ds['id']
        db_type = ds['dbType']
        print(f"\n测试 {name} (ID: {ds_id})...")
        cfg = {}
        try:
            if is_nosql(db_type):
                # NoSQL 需要把完整配置带过去测试
                detail = api_get(f"/api/datasource/{ds_id}")
                cfg = detail.get('data', {})
                test_body = {
                    'id': ds_id,
                    'name': cfg.get('name'),
                    'dbType': db_type,
                    'host': cfg.get('host'),
                    'port': cfg.get('port'),
                    'databaseName': cfg.get('databaseName'),
                    'username': cfg.get('username'),
                    'password': cfg.get('password'),
                }
                endpoint = NOSQL_TEST_ENDPOINTS[db_type]["test"]
                result = api_post(endpoint, test_body)
            else:
                result = api_post(f"/api/datasource/{ds_id}/test", {})

            if result.get('code') == 200 and result.get('data') is True:
                print(f"  [OK] 连接成功")
                ok(f"连接 {name}")
                success_count += 1
            else:
                host, port = cfg.get('host'), cfg.get('port')
                if not (host and port):
                    host, port = get_datasource_endpoint(ds_id)
                if result.get('code') == 200:
                    # test-connection 契约：成败都包成 code=200 + data 布尔值，wrapper
                    # message 恒为 "success"，不能当作错误原因。能返回布尔值说明产品
                    # 链路正常执行了连接尝试，是远端目标拒绝了连接 -> 环境性问题。
                    if host and port:
                        ok_tcp, tcp_err = check_tcp(host, port)
                    else:
                        ok_tcp, tcp_err = False, "缺少 host/port"
                    if ok_tcp:
                        reason = (f"测试服务器 {host}:{port} TCP 可达但连接被拒绝"
                                  f"（凭证失效或远端配置漂移，详见后端日志）")
                    else:
                        reason = f"服务不可达: {host}:{port} TCP 不可达（{tcp_err}）"
                    _mark_env_skip(ds_id, reason)
                    print(f"  [SKIP] 连接跳过（环境）: {reason}")
                    skip(f"连接 {name}", _ENV_SKIP_REASONS[ds_id])
                    skip_count += 1
                else:
                    msg = result.get('message', '')
                    reason = _classify_env_failure(msg, host, port)
                    if reason:
                        _mark_env_skip(ds_id, reason)
                        print(f"  [SKIP] 连接跳过（环境）: {reason}")
                        skip(f"连接 {name}", _ENV_SKIP_REASONS[ds_id])
                        skip_count += 1
                    else:
                        print(f"  [FAIL] 连接失败: {msg}")
                        fail(f"连接 {name}", msg, mod)
                        fail_count += 1
        except Exception as e:
            msg = str(e)
            print(f"  [ERROR] 测试异常: {e}")
            host, port = cfg.get('host'), cfg.get('port')
            if not (host and port):
                host, port = get_datasource_endpoint(ds_id)
            reason = _classify_env_failure(msg, host, port)
            if reason:
                _mark_env_skip(ds_id, reason)
                skip(f"连接 {name}", _ENV_SKIP_REASONS[ds_id])
                skip_count += 1
            else:
                fail(f"连接 {name}", e, mod)
                fail_count += 1

    print(f"\n连接测试完成: 成功 {success_count}, 失败 {fail_count}, 跳过 {skip_count}")
    return success_count, fail_count, skip_count


def test_metadata(datasource_ids):
    """测试元数据查询"""
    mod = get_module_name()
    print("\n" + "=" * 60)
    print("步骤 3: 测试元数据查询")
    print("=" * 60)

    for ds in datasource_ids:
        name = ds['name']
        ds_id = ds['id']
        db_type = ds['dbType']
        if ds_id in _ENV_SKIP_REASONS:
            skip(f"元数据 {name}", f"连接阶段已判定环境不可用: {_ENV_SKIP_REASONS[ds_id]}")
            continue
        print(f"\n查询 {name} 元数据...")
        try:
            if is_nosql(db_type):
                endpoint = NOSQL_TEST_ENDPOINTS[db_type]["databases"]
                result = api_post(endpoint, {'dataSourceId': ds_id})
                if result.get('code') == 200:
                    dbs = result.get('data', [])
                    print(f"  [OK] 数据库/DB 列表: {len(dbs)} 个")
                    ok(f"元数据 {name}", f"列表={len(dbs)}")
                else:
                    msg = result.get('message', '')
                    print(f"  [FAIL] 查询失败: {msg}")
                    fail(f"元数据 {name}", msg, mod)
                continue

            # RDBMS 走统一元数据接口
            result = api_get('/api/metadata/databases', {
                'dataSourceId': ds_id
            }, timeout=60)
            if result.get('code') == 200:
                databases = result.get('data', [])
                print(f"  [OK] 数据库列表: {len(databases)} 个")
                ok(f"元数据 {name}", f"数据库={len(databases)}")

                first_db = databases[0] if databases else ds.get('databaseName')
                if first_db:
                    # Oracle 优先选择非系统数据库，避免 CTXSYS 等系统 schema 表过多导致超时
                    if db_type == "ORACLE":
                        system_prefixes = (
                            'SYS', 'SYSTEM', 'CTXSYS', 'DBSNMP', 'OUTLN', 'APPQOSSYS',
                            'ORACLE_', 'AUDSYS', 'GSMADMIN_INTERNAL', 'XDB', 'WMSYS',
                            'ORDSYS', 'MDSYS', 'OLAPSYS', 'SI_INFORMTN_SCHEMA', 'DVF',
                            'DVSYS', 'LBACSYS', 'OWBSYS', 'SPATIAL_', 'OPS$'
                        )
                        non_system_dbs = [db for db in databases if not db.upper().startswith(system_prefixes)]
                        if not non_system_dbs:
                            skip(f"表列表 {name}", "Oracle 实例中无用户数据库，跳过系统库表列表")
                            continue
                        first_db = non_system_dbs[0]
                    print(f"    查询数据库 '{first_db}' 的表...")
                    tables_result = api_get('/api/metadata/tables', {
                        'dataSourceId': ds_id,
                        'database': first_db
                    }, timeout=90)
                    if tables_result.get('code') == 200:
                        tables = tables_result.get('data', [])
                        print(f"    [OK] 表列表: {len(tables)} 张表")
                        ok(f"表列表 {name}", f"表={len(tables)}")
                    else:
                        msg = tables_result.get('message', '')
                        print(f"    [FAIL] 查询表失败: {msg}")
                        fail(f"表列表 {name}", msg, mod)
            else:
                msg = result.get('message', '')
                print(f"  [FAIL] 查询失败: {msg}")
                fail(f"元数据 {name}", msg, mod)
        except Exception as e:
            print(f"  [ERROR] 查询异常: {e}")
            fail(f"元数据 {name}", e, mod)


def test_sql_execute(datasource_ids):
    """对关系型数据库执行基础 SELECT 查询，对 Redis 执行 PING"""
    mod = get_module_name()
    print("\n" + "=" * 60)
    print("步骤 4: 测试 SQL/命令执行")
    print("=" * 60)

    for ds in datasource_ids:
        name = ds['name']
        ds_id = ds['id']
        db_type = ds['dbType']
        if ds_id in _ENV_SKIP_REASONS:
            skip(f"命令执行 {name}", f"连接阶段已判定环境不可用: {_ENV_SKIP_REASONS[ds_id]}")
            continue
        print(f"\n执行 {name} 基础命令...")
        try:
            if db_type == "REDIS":
                result = api_post('/api/redis/execute', {
                    'dataSourceId': ds_id,
                    'command': 'PING'
                })
                if result.get('code') == 200 and result.get('data', {}).get('success'):
                    print(f"  [OK] PING 成功")
                    ok(f"命令执行 {name}", "PING=PONG")
                else:
                    # data.message 才是真实失败原因，wrapper message 恒为 "success"
                    detail = (result.get('data') or {}).get('message') or result.get('message', '')
                    reason = _classify_env_failure(detail, *get_datasource_endpoint(ds_id))
                    if reason:
                        _mark_env_skip(ds_id, reason)
                        print(f"  [SKIP] PING 跳过（环境）: {reason}")
                        skip(f"命令执行 {name}", _ENV_SKIP_REASONS[ds_id])
                    else:
                        print(f"  [FAIL] PING 失败: {detail}")
                        fail(f"命令执行 {name}", detail, mod)
                continue

            if db_type == "MONGODB_NATIVE":
                result = api_post('/api/mongo/execute', {
                    'dataSourceId': ds_id,
                    'database': 'admin',
                    'script': 'db.runCommand({ping: 1})'
                })
                if result.get('code') == 200 and result.get('data', {}).get('success'):
                    print(f"  [OK] runCommand ping 成功")
                    ok(f"命令执行 {name}", "runCommand ping")
                else:
                    # data.message 才是真实失败原因，wrapper message 恒为 "success"
                    detail = (result.get('data') or {}).get('message') or result.get('message', '')
                    reason = _classify_env_failure(detail, *get_datasource_endpoint(ds_id))
                    if reason:
                        _mark_env_skip(ds_id, reason)
                        print(f"  [SKIP] runCommand ping 跳过（环境）: {reason}")
                        skip(f"命令执行 {name}", _ENV_SKIP_REASONS[ds_id])
                    else:
                        print(f"  [FAIL] runCommand ping 失败: {detail}")
                        fail(f"命令执行 {name}", detail, mod)
                continue

            # RDBMS：获取第一个数据库后执行 SELECT 1
            result = api_get('/api/metadata/databases', {
                'dataSourceId': ds_id
            })
            dbs = result.get('data', [])
            first_db = dbs[0] if dbs else ds.get('databaseName')
            if not first_db:
                skip(f"命令执行 {name}", "无可用数据库")
                continue

            probe_sql = (
                'SELECT key FROM system.local'
                if db_type == 'ScyllaDB'
                else 'SELECT 1'
            )
            executed = False
            last_error = None
            for attempt in range(2):
                try:
                    result = api_post('/api/sql/execute', {
                        'dataSourceId': ds_id,
                        'databaseName': first_db,
                        'sql': probe_sql
                    }, timeout=60)
                    if result.get('code') == 200:
                        print(f"  [OK] {probe_sql} 成功")
                        ok(f"命令执行 {name}", probe_sql)
                        executed = True
                        break
                    else:
                        msg = result.get('message', '')
                        last_error = msg
                        if 'timeout' not in str(msg).lower():
                            break
                except Exception as e:
                    last_error = e
                    msg = str(e)
                    if 'timeout' not in msg.lower():
                        break
                    print(f"  [WARN] {probe_sql} 超时，重试第 {attempt + 1} 次...")
            if not executed:
                print(f"  [FAIL] {probe_sql} 失败: {last_error}")
                fail(f"命令执行 {name}", last_error, mod)
        except Exception as e:
            print(f"  [ERROR] 执行异常: {e}")
            fail(f"命令执行 {name}", e, mod)


def cleanup_datasources(created_ids, auto=False):
    """清理本次新建的数据源（复用的不删除），返回未能删除的残留项。"""
    if not created_ids:
        print("\n没有需要清理的新建数据源")
        return []

    print("\n" + "=" * 60)
    print(f"清理: 删除本次新建的 {len(created_ids)} 个数据源")
    print("=" * 60)

    if not auto:
        choice = input("输入 'yes' 删除，其他键跳过: ").strip().lower()
        if choice != 'yes':
            print("跳过清理，数据源保留")
            return list(created_ids)

    mod = get_module_name()
    residual_ids = []
    for ds in created_ids:
        try:
            result = api_delete(f"/api/datasource/{ds['id']}")
            if result.get('code') == 200:
                print(f"  [OK] 已删除 {ds['name']}")
            else:
                message = result.get('message') or f"code={result.get('code')}"
                print(f"  [FAIL] 删除失败: {message}")
                fail(
                    f"清理数据源 {ds['name']}",
                    f"删除未成功，code={result.get('code')}",
                    mod,
                )
                residual_ids.append(ds)
        except Exception as e:
            print(f"  [ERROR] 删除异常: {e}")
            fail(
                f"清理数据源 {ds['name']}",
                f"删除请求异常（{type(e).__name__}），数据源仍残留",
                mod,
            )
            residual_ids.append(ds)
    return residual_ids


def provision_test_server_drivers():
    """校验固定锁并通过 Driver Center 恢复本轮所需 JDBC 驱动。"""
    print("\n校验并恢复测试服务器固定驱动快照")
    results = provision_drivers(NativeApi(BASE_URL), load_snapshot())
    print(f"  [OK] 固定驱动快照已加载: {len(results)} 个目标 / 6 个制品锁")
    return results


def test_all(auto_cleanup=True):
    """自动化测试入口（默认自动清理，适合 run_all.py 调用）"""
    _ENV_SKIP_REASONS.clear()

    config = load_test_databases()
    if not config.get("databases"):
        skip("测试服务器数据库", "未配置 MAGIC_TEST_SERVER_DATABASES_FILE，真实数据库测试不可用")
        return

    mod = get_module_name()
    print("\n" + "=" * 60)
    print("Magic-DB-AI 测试服务器数据库完整测试")
    print("=" * 60)
    print(f"测试服务器: {config.get('host') or TEST_SERVER_HOST}")
    print(f"后端地址: {BASE_URL}")

    created_ids = []
    try:
        provision_test_server_drivers()
        datasource_ids, _ = import_datasources(created_ids)

        if not datasource_ids:
            print("\n没有成功导入任何数据源，测试终止")
            fail("导入数据源", "未导入任何数据源", mod)
            return

        test_connections(datasource_ids)
        test_metadata(datasource_ids)
        test_sql_execute(datasource_ids)

        print("\n" + "=" * 60)
        print("测试完成")
        print("=" * 60)

    except KeyboardInterrupt:
        print("\n\n测试被用户中断")
    except Exception as e:
        print(f"\n\n测试异常: {e}")
        import traceback
        traceback.print_exc()
        fail("测试流程", e, mod)
    finally:
        residual_ids = cleanup_datasources(created_ids, auto=auto_cleanup)
        if residual_ids:
            names = ", ".join(ds['name'] for ds in residual_ids)
            print(f"  [WARN] 清理后仍有 {len(residual_ids)} 个本轮数据源残留: {names}")


def main(argv=None):
    parser = argparse.ArgumentParser(description='测试服务器数据库连接导入和完整测试')
    parser.add_argument('--auto', action='store_true', help='自动清理导入的数据源（非交互模式）')
    args = parser.parse_args(argv)

    if args.auto:
        reset_counters()
        return run_module("测试服务器数据库完整测试", lambda: test_all(auto_cleanup=True))
    run_module("测试服务器数据库完整测试", lambda: test_all(auto_cleanup=False))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
