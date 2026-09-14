"""Python API 测试公共配置。

配置从进程环境或显式/约定位置的 ``.env`` overlay 读取。office 共享测试环境可按
负责人要求直接加载私有主仓内受版本控制的 ``config/python-office.env.example``；
开发机个性化覆盖仍可放在仓库外的 private 目录。
"""
import os
import re
import socket as _socket
from pathlib import Path


# office / home 指向真实内网环境；可由 MAGIC_TEST_CONFIG_FILE 显式指定受控配置，
# 也可从仓库外 private 目录读取个性化覆盖。local 指向 docker-compose.test.yml
# 拉起的本地容器，所以其 overlay 可放在仓库内 config/python-local.env。
_ALLOWED_PROFILES = {"office", "home", "local"}
_LOCAL_PROFILE = "local"
_ENV = os.environ.get("MAGIC_TEST_ENV", "office").strip().lower()
if _ENV not in _ALLOWED_PROFILES:
    _ENV = "office"

_REPO_ROOT = Path(__file__).resolve().parents[1]
_ENV_KEY_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


def _private_config_candidates():
    explicit = os.environ.get("MAGIC_TEST_CONFIG_FILE")
    if explicit:
        return [Path(explicit).expanduser()]

    candidates = []
    private_root = os.environ.get("MAGIC_DB_PRIVATE_ROOT")
    if private_root:
        candidates.append(Path(private_root).expanduser() / "config" / f"python-{_ENV}.env")

    sibling = _REPO_ROOT.parent / "magic-db-ai-private" / "config" / f"python-{_ENV}.env"
    if sibling not in candidates:
        candidates.append(sibling)

    # local profile 的 overlay 允许留在仓库内：里面只有 127.0.0.1 和一次性容器口令。
    # 放在最后，仓库外的显式配置优先。
    if _ENV == _LOCAL_PROFILE:
        in_repo = _REPO_ROOT / "config" / f"python-{_LOCAL_PROFILE}.env"
        if in_repo not in candidates:
            candidates.append(in_repo)
    return candidates


def _parse_env_value(raw_value):
    value = raw_value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in {'"', "'"}:
        return value[1:-1]
    for index, char in enumerate(value):
        if char == "#" and index > 0 and value[index - 1].isspace():
            return value[:index].rstrip()
    return value


def _load_env_overlay(path):
    """读取简单 KEY=VALUE 文件，并且绝不覆盖进程中已经存在的变量。"""
    values = {}
    with path.open("r", encoding="utf-8-sig") as stream:
        for line_number, raw_line in enumerate(stream, 1):
            line = raw_line.strip()
            if not line or line.startswith("#"):
                continue
            if line.startswith("export "):
                line = line[7:].lstrip()
            if "=" not in line:
                raise ValueError(f"私有测试配置第 {line_number} 行缺少 '='")
            key, raw_value = line.split("=", 1)
            key = key.strip()
            if not _ENV_KEY_RE.fullmatch(key):
                raise ValueError(f"私有测试配置第 {line_number} 行变量名无效")
            values[key] = _parse_env_value(raw_value)

    for key, value in values.items():
        os.environ.setdefault(key, value)
    return values


PRIVATE_CONFIG_REQUESTED_FILE = None
PRIVATE_CONFIG_FILE = None
PRIVATE_CONFIG_KEYS = frozenset()
for _candidate in _private_config_candidates():
    if PRIVATE_CONFIG_REQUESTED_FILE is None:
        PRIVATE_CONFIG_REQUESTED_FILE = str(_candidate)
    if _candidate.is_file():
        _loaded_values = _load_env_overlay(_candidate)
        PRIVATE_CONFIG_FILE = str(_candidate)
        PRIVATE_CONFIG_KEYS = frozenset(_loaded_values)
        break
PRIVATE_CONFIG_LOADED = PRIVATE_CONFIG_FILE is not None


def _anchor_path_vars_to_repo_root():
    """把 overlay 里的相对路径变量锚到仓库根，而不是当前工作目录。

    config/python-local.env 里写的是仓库内相对路径（提交进仓库的文件不能写绝对
    路径），但读取方（例如 12_multi_db）只做 expanduser，相对路径会跟着 CWD 走。
    在这里统一转成绝对路径，`python -m tests.run_all` 换目录跑也能命中。
    """
    for name in ("MAGIC_TEST_MULTI_DB_CONFIG_FILE", "MAGIC_TEST_DATABASES_FILE",
                 "MAGIC_TEST_SERVER_DATABASES_FILE"):
        raw = os.environ.get(name)
        if not raw:
            continue
        expanded = Path(os.path.expanduser(raw))
        if expanded.is_absolute():
            continue
        os.environ[name] = str((_REPO_ROOT / expanded).resolve())


_anchor_path_vars_to_repo_root()


def _env(*names, default=""):
    for name in names:
        value = os.environ.get(name)
        if value is not None:
            return value
    return default


def _int_env(*names, default=None):
    value = _env(*names, default="")
    if value == "":
        return default
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def real_db_configured():
    """返回当前进程是否显式加载了真实数据库测试配置。"""
    if PRIVATE_CONFIG_LOADED:
        return True
    markers = (
        "MAGIC_TEST_MYSQL_DS_ID",
        "MAGIC_TEST_MYSQL_HOST",
        "MAGIC_TEST_TEST_SERVER_HOST",
        "MAGIC_TEST_SERVER_HOST",
        "MAGIC_TEST_DATABASES_FILE",
        "MAGIC_TEST_SERVER_DATABASES_FILE",
        "MAGIC_TEST_MULTI_DB_CONFIG_FILE",
        "MAGIC_TEST_KAFKA_BOOTSTRAP_SERVERS",
    )
    return any(os.environ.get(name) for name in markers)


def real_db_unavailable_reason():
    if real_db_configured():
        return ""
    reason = (
        "未加载私有测试配置；请设置 MAGIC_TEST_CONFIG_FILE，或在 "
        "MAGIC_DB_PRIVATE_ROOT/config 下提供对应 profile 的 env 文件"
    )
    # 公开仓没有私有 overlay，默认 office profile 只会报"缺文件"，看不出还有零配置的路。
    # local profile 的 env 就在仓库里，附带 docker compose 起的一次性容器，直接指过去。
    if _ENV != _LOCAL_PROFILE and (_REPO_ROOT / "config" / f"python-{_LOCAL_PROFILE}.env").exists():
        reason += (
            "；本仓库自带 local profile：先 docker compose -f docker-compose.test.yml up -d，"
            f"再用 --env {_LOCAL_PROFILE} 运行（无需任何私有配置）"
        )
    return reason


BASE_URL = _env("MAGIC_TEST_BASE_URL", default="http://localhost:18080")
TIMEOUT = _int_env("MAGIC_TEST_TIMEOUT", default=30)
TEST_SERVER_HOST = _env("MAGIC_TEST_TEST_SERVER_HOST", "MAGIC_TEST_SERVER_HOST")

MYSQL_DS_ID = _int_env("MAGIC_TEST_MYSQL_DS_ID")
MYSQL_HOST = _env("MAGIC_TEST_MYSQL_HOST", default=TEST_SERVER_HOST)
MYSQL_PORT = _int_env("MAGIC_TEST_MYSQL_PORT", default=3306)
MYSQL_DB = _env("MAGIC_TEST_MYSQL_DATABASE")
MYSQL_USER = _env("MAGIC_TEST_MYSQL_USERNAME", "MAGIC_TEST_MYSQL_USER")
MYSQL_PASS = _env("MAGIC_TEST_MYSQL_PASSWORD", "MAGIC_TEST_MYSQL_PASS")
MYSQL_TABLE = None

POSTGRESQL_DS_ID = _int_env("MAGIC_TEST_POSTGRESQL_DS_ID")
POSTGRESQL_HOST = _env("MAGIC_TEST_POSTGRESQL_HOST", default=TEST_SERVER_HOST)
POSTGRESQL_PORT = _int_env("MAGIC_TEST_POSTGRESQL_PORT", default=5432)
POSTGRESQL_DB = _env("MAGIC_TEST_POSTGRESQL_DATABASE")
POSTGRESQL_USER = _env("MAGIC_TEST_POSTGRESQL_USERNAME", "MAGIC_TEST_POSTGRESQL_USER")
POSTGRESQL_PASS = _env("MAGIC_TEST_POSTGRESQL_PASSWORD", "MAGIC_TEST_POSTGRESQL_PASS")

MARIADB_DS_ID = _int_env("MAGIC_TEST_MARIADB_DS_ID")
MARIADB_HOST = _env("MAGIC_TEST_MARIADB_HOST", default=TEST_SERVER_HOST)
MARIADB_PORT = _int_env("MAGIC_TEST_MARIADB_PORT", default=3306)
MARIADB_DB = _env("MAGIC_TEST_MARIADB_DATABASE")
MARIADB_USER = _env("MAGIC_TEST_MARIADB_USERNAME", "MAGIC_TEST_MARIADB_USER")
MARIADB_PASS = _env("MAGIC_TEST_MARIADB_PASSWORD", "MAGIC_TEST_MARIADB_PASS")

CLICKHOUSE_DS_ID = _int_env("MAGIC_TEST_CLICKHOUSE_DS_ID", "MAGIC_TEST_CK_DS_ID")
CLICKHOUSE_HOST = _env("MAGIC_TEST_CLICKHOUSE_HOST", "MAGIC_TEST_CK_HOST", default=TEST_SERVER_HOST)
CLICKHOUSE_TCP_PORT = _int_env("MAGIC_TEST_CLICKHOUSE_TCP_PORT", default=9000)
CLICKHOUSE_PORT = _int_env("MAGIC_TEST_CLICKHOUSE_PORT", "MAGIC_TEST_CK_PORT", default=8123)
CLICKHOUSE_USER = _env("MAGIC_TEST_CLICKHOUSE_USERNAME", "MAGIC_TEST_CLICKHOUSE_USER", "MAGIC_TEST_CK_USER")
CLICKHOUSE_PASS = _env("MAGIC_TEST_CLICKHOUSE_PASSWORD", "MAGIC_TEST_CLICKHOUSE_PASS", "MAGIC_TEST_CK_PASS")
CK_DS_ID = CLICKHOUSE_DS_ID
CK_HOST = CLICKHOUSE_HOST
CK_PORT = CLICKHOUSE_PORT
CK_USER = CLICKHOUSE_USER
CK_PASS = CLICKHOUSE_PASS
CK_DB = None
CK_TABLE = None

OCEANBASE_DS_ID = _int_env("MAGIC_TEST_OCEANBASE_DS_ID")
OCEANBASE_HOST = _env("MAGIC_TEST_OCEANBASE_HOST", default=TEST_SERVER_HOST)
OCEANBASE_PORT = _int_env("MAGIC_TEST_OCEANBASE_PORT", default=2881)
OCEANBASE_DB = _env("MAGIC_TEST_OCEANBASE_DATABASE")
OCEANBASE_USER = _env("MAGIC_TEST_OCEANBASE_USERNAME", "MAGIC_TEST_OCEANBASE_USER")
OCEANBASE_PASS = _env("MAGIC_TEST_OCEANBASE_PASSWORD", "MAGIC_TEST_OCEANBASE_PASS")

SQLSERVER_DS_ID = _int_env("MAGIC_TEST_SQLSERVER_DS_ID")
SQLSERVER_HOST = _env("MAGIC_TEST_SQLSERVER_HOST", default=TEST_SERVER_HOST)
SQLSERVER_PORT = _int_env("MAGIC_TEST_SQLSERVER_PORT", default=1433)
SQLSERVER_DB = _env("MAGIC_TEST_SQLSERVER_DATABASE")
SQLSERVER_USER = _env("MAGIC_TEST_SQLSERVER_USERNAME", "MAGIC_TEST_SQLSERVER_USER")
SQLSERVER_PASS = _env("MAGIC_TEST_SQLSERVER_PASSWORD", "MAGIC_TEST_SQLSERVER_PASS")

ORACLE_DS_ID = _int_env("MAGIC_TEST_ORACLE_DS_ID")
ORACLE_HOST = _env("MAGIC_TEST_ORACLE_HOST", default=TEST_SERVER_HOST)
ORACLE_PORT = _int_env("MAGIC_TEST_ORACLE_PORT", default=1521)
ORACLE_DB = _env("MAGIC_TEST_ORACLE_DATABASE")
ORACLE_USER = _env("MAGIC_TEST_ORACLE_USERNAME", "MAGIC_TEST_ORACLE_USER")
ORACLE_PASS = _env("MAGIC_TEST_ORACLE_PASSWORD", "MAGIC_TEST_ORACLE_PASS")

DM_DS_ID = _int_env("MAGIC_TEST_DM_DS_ID")
DM_HOST = _env("MAGIC_TEST_DM_HOST", default=TEST_SERVER_HOST)
DM_PORT = _int_env("MAGIC_TEST_DM_PORT", default=5236)
DM_DB = _env("MAGIC_TEST_DM_DATABASE")
DM_USER = _env("MAGIC_TEST_DM_USERNAME", "MAGIC_TEST_DM_USER")
DM_PASS = _env("MAGIC_TEST_DM_PASSWORD", "MAGIC_TEST_DM_PASS")

KINGBASE_DS_ID = _int_env("MAGIC_TEST_KINGBASE_DS_ID")
KINGBASE_HOST = _env("MAGIC_TEST_KINGBASE_HOST", default=TEST_SERVER_HOST)
KINGBASE_PORT = _int_env("MAGIC_TEST_KINGBASE_PORT", default=54321)
KINGBASE_DB = _env("MAGIC_TEST_KINGBASE_DATABASE")
KINGBASE_USER = _env("MAGIC_TEST_KINGBASE_USERNAME", "MAGIC_TEST_KINGBASE_USER")
KINGBASE_PASS = _env("MAGIC_TEST_KINGBASE_PASSWORD", "MAGIC_TEST_KINGBASE_PASS")

HIGHGO_DS_ID = _int_env("MAGIC_TEST_HIGHGO_DS_ID")
HIGHGO_HOST = _env("MAGIC_TEST_HIGHGO_HOST", default=TEST_SERVER_HOST)
HIGHGO_PORT = _int_env("MAGIC_TEST_HIGHGO_PORT", default=5866)
HIGHGO_DB = _env("MAGIC_TEST_HIGHGO_DATABASE")
HIGHGO_USER = _env("MAGIC_TEST_HIGHGO_USERNAME", "MAGIC_TEST_HIGHGO_USER")
HIGHGO_PASS = _env("MAGIC_TEST_HIGHGO_PASSWORD", "MAGIC_TEST_HIGHGO_PASS")

TIDB_DS_ID = _int_env("MAGIC_TEST_TIDB_DS_ID")
TIDB_HOST = _env("MAGIC_TEST_TIDB_HOST", default=TEST_SERVER_HOST)
TIDB_PORT = _int_env("MAGIC_TEST_TIDB_PORT", default=4000)
TIDB_DB = _env("MAGIC_TEST_TIDB_DATABASE")
TIDB_USER = _env("MAGIC_TEST_TIDB_USERNAME", "MAGIC_TEST_TIDB_USER")
TIDB_PASS = _env("MAGIC_TEST_TIDB_PASSWORD", "MAGIC_TEST_TIDB_PASS")

OSCAR_DS_ID = _int_env("MAGIC_TEST_OSCAR_DS_ID")
OSCAR_HOST = _env("MAGIC_TEST_OSCAR_HOST", default=TEST_SERVER_HOST)
OSCAR_PORT = _int_env("MAGIC_TEST_OSCAR_PORT", default=2003)
OSCAR_DB = _env("MAGIC_TEST_OSCAR_DATABASE")
OSCAR_USER = _env("MAGIC_TEST_OSCAR_USERNAME", "MAGIC_TEST_OSCAR_USER")
OSCAR_PASS = _env("MAGIC_TEST_OSCAR_PASSWORD", "MAGIC_TEST_OSCAR_PASS")

OPENGAUSS_DS_ID = _int_env("MAGIC_TEST_OPENGAUSS_DS_ID")
OPENGAUSS_HOST = _env("MAGIC_TEST_OPENGAUSS_HOST", default=TEST_SERVER_HOST)
OPENGAUSS_PORT = _int_env("MAGIC_TEST_OPENGAUSS_PORT", default=5432)
OPENGAUSS_DB = _env("MAGIC_TEST_OPENGAUSS_DATABASE")
OPENGAUSS_USER = _env("MAGIC_TEST_OPENGAUSS_USERNAME", "MAGIC_TEST_OPENGAUSS_USER")
OPENGAUSS_PASS = _env("MAGIC_TEST_OPENGAUSS_PASSWORD", "MAGIC_TEST_OPENGAUSS_PASS")

GBASE8S_DS_ID = _int_env("MAGIC_TEST_GBASE8S_DS_ID")
GBASE8S_HOST = _env("MAGIC_TEST_GBASE8S_HOST", default=TEST_SERVER_HOST)
GBASE8S_PORT = _int_env("MAGIC_TEST_GBASE8S_PORT", default=9088)
GBASE8S_DB = _env("MAGIC_TEST_GBASE8S_DATABASE")
GBASE8S_USER = _env("MAGIC_TEST_GBASE8S_USERNAME", "MAGIC_TEST_GBASE8S_USER")
GBASE8S_PASS = _env("MAGIC_TEST_GBASE8S_PASSWORD", "MAGIC_TEST_GBASE8S_PASS")

MONGODB_DS_ID = _int_env("MAGIC_TEST_MONGODB_DS_ID")
MONGODB_HOST = _env("MAGIC_TEST_MONGODB_HOST", default=TEST_SERVER_HOST)
MONGODB_PORT = _int_env("MAGIC_TEST_MONGODB_PORT", default=27017)
MONGODB_DB = _env("MAGIC_TEST_MONGODB_DATABASE")
MONGODB_USER = _env("MAGIC_TEST_MONGODB_USERNAME", "MAGIC_TEST_MONGODB_USER")
MONGODB_PASS = _env("MAGIC_TEST_MONGODB_PASSWORD", "MAGIC_TEST_MONGODB_PASS")

STARROCKS_DS_ID = _int_env("MAGIC_TEST_STARROCKS_DS_ID")
STARROCKS_HOST = _env("MAGIC_TEST_STARROCKS_HOST", default=TEST_SERVER_HOST)
STARROCKS_PORT = _int_env("MAGIC_TEST_STARROCKS_PORT", default=9030)
STARROCKS_DB = _env("MAGIC_TEST_STARROCKS_DATABASE")
STARROCKS_USER = _env("MAGIC_TEST_STARROCKS_USERNAME", "MAGIC_TEST_STARROCKS_USER")
STARROCKS_PASS = _env("MAGIC_TEST_STARROCKS_PASSWORD", "MAGIC_TEST_STARROCKS_PASS")

REDIS_HOST = _env("MAGIC_TEST_REDIS_HOST", default=TEST_SERVER_HOST)
REDIS_PORT = _int_env("MAGIC_TEST_REDIS_PORT", default=6379)
REDIS_PASS = _env("MAGIC_TEST_REDIS_PASSWORD", "MAGIC_TEST_REDIS_PASS")

DEEPSEEK_API_KEY = os.environ.get("DEEPSEEK_API_KEY", "")
DEEPSEEK_BASE_URL = _env("DEEPSEEK_BASE_URL", default="https://api.deepseek.com/v1")


_DS_AVAILABILITY = {}
_DS_AVAIL_REASON = {}
if not real_db_configured():
    _DS_AVAIL_REASON[None] = real_db_unavailable_reason()


def check_datasource_available(ds_id, timeout=10):
    """检测指定数据源是否可连通，结果缓存；失败原因可用 datasource_unavailable_reason() 查询"""
    if ds_id is None:
        return False
    if ds_id in _DS_AVAILABILITY:
        return _DS_AVAILABILITY[ds_id]
    reason = ""
    try:
        import requests
        r = requests.post(f"{BASE_URL}/api/datasource/{ds_id}/test", timeout=timeout)
        data = r.json()
        available = data.get("code") == 200 and data.get("data") is True
        if not available:
            reason = str(data.get("message") or f"code={data.get('code')}")
    except Exception as e:
        available = False
        reason = f"{type(e).__name__}: {e}"
    _DS_AVAILABILITY[ds_id] = available
    _DS_AVAIL_REASON[ds_id] = reason
    return available


def datasource_unavailable_reason(ds_id):
    """返回 check_datasource_available 失败时记录的原因（未检测过返回空串）"""
    return _DS_AVAIL_REASON.get(ds_id, "")


def detect_datasources():
    """运行时检测可用的数据源，更新各数据库的 DS_ID。"""
    global MYSQL_DS_ID, MYSQL_HOST, MYSQL_PORT, MYSQL_DB, MYSQL_USER
    global CK_DS_ID, CLICKHOUSE_DS_ID, POSTGRESQL_DS_ID, MARIADB_DS_ID, SQLSERVER_DS_ID
    global OCEANBASE_DS_ID, MONGODB_DS_ID, STARROCKS_DS_ID, ORACLE_DS_ID
    global TIDB_DS_ID, OPENGAUSS_DS_ID, DM_DS_ID, KINGBASE_DS_ID, GBASE8S_DS_ID

    if not real_db_configured():
        return False

    try:
        import requests
        response = requests.get(f"{BASE_URL}/api/datasource/list", timeout=10)
        data = response.json()
        mysql_candidates = []
        for ds in data.get("data", []):
            db_type = str(ds.get("dbType", "")).upper()
            if db_type == "MYSQL":
                mysql_candidates.append(ds)
            elif db_type == "CLICKHOUSE":
                CK_DS_ID = CLICKHOUSE_DS_ID = ds["id"]
            elif db_type == "POSTGRESQL":
                POSTGRESQL_DS_ID = ds["id"]
            elif db_type == "MARIADB":
                MARIADB_DS_ID = ds["id"]
            elif db_type == "SQLSERVER":
                SQLSERVER_DS_ID = ds["id"]
            elif db_type == "OCEANBASE":
                OCEANBASE_DS_ID = ds["id"]
            elif db_type in ("MONGODB", "MONGODB_NATIVE"):
                MONGODB_DS_ID = ds["id"]
            elif db_type == "STARROCKS":
                STARROCKS_DS_ID = ds["id"]
            elif db_type == "ORACLE":
                ORACLE_DS_ID = ds["id"]
            elif db_type == "TIDB":
                TIDB_DS_ID = ds["id"]
            elif db_type == "OPENGAUSS":
                OPENGAUSS_DS_ID = ds["id"]
            elif db_type == "DM":
                DM_DS_ID = ds["id"]
            elif db_type in ("KINGBASE", "KINGBASE_ES", "KINGBASEES"):
                KINGBASE_DS_ID = ds["id"]
            elif db_type == "GBASE8S":
                GBASE8S_DS_ID = ds["id"]

        if mysql_candidates:
            selected = next((ds for ds in mysql_candidates if ds.get("id") == MYSQL_DS_ID), None)
            if selected is None:
                selected = next(
                    (
                        ds for ds in mysql_candidates
                        if ds.get("host") == MYSQL_HOST
                        and ds.get("port") == MYSQL_PORT
                        and ds.get("databaseName") == MYSQL_DB
                        and ds.get("username") == MYSQL_USER
                    ),
                    None,
                )
            if selected is None:
                selected = next(
                    (
                        ds for ds in mysql_candidates
                        if "e2e" not in str(ds.get("name", "")).lower()
                        and "temp" not in str(ds.get("name", "")).lower()
                    ),
                    mysql_candidates[0],
                )
            ordered = [selected] + [ds for ds in mysql_candidates if ds is not selected]
            for candidate in ordered:
                if check_datasource_available(candidate["id"]):
                    selected = candidate
                    break
            else:
                print("警告: 所有 MySQL 候选数据源均不可达，相关测试将跳过")
            MYSQL_DS_ID = selected["id"]
            MYSQL_HOST = selected.get("host") or MYSQL_HOST
            MYSQL_PORT = selected.get("port") or MYSQL_PORT
            MYSQL_DB = selected.get("databaseName") or MYSQL_DB
            MYSQL_USER = selected.get("username") or MYSQL_USER
        return True
    except Exception as e:
        print(f"检测数据源失败: {e}")
        return False


def detect_active_datasource():
    """检测并返回第一个可用的数据源 ID（优先 MySQL，其次 SQLite，再其他）。"""
    if not real_db_configured():
        return None
    if check_datasource_available(MYSQL_DS_ID):
        return MYSQL_DS_ID
    if check_datasource_available(1):
        return 1
    for ds_id in (
        CK_DS_ID, POSTGRESQL_DS_ID, MARIADB_DS_ID, SQLSERVER_DS_ID,
        OCEANBASE_DS_ID, STARROCKS_DS_ID, ORACLE_DS_ID,
    ):
        if ds_id and check_datasource_available(ds_id):
            return ds_id
    return None


ACTIVE_DS_ID = None


def get_active_ds_id():
    """获取当前可用的数据源 ID。"""
    global ACTIVE_DS_ID
    if ACTIVE_DS_ID is None:
        ACTIVE_DS_ID = detect_active_datasource()
    return ACTIVE_DS_ID


def get_mysql_ds_id():
    """
    取当前生效的 MySQL 数据源 ID。

    测试模块普遍用 `from tests.config import *`，那是按值绑定：
    detect_datasources() 改写的是本模块的全局变量，调用方手里的
    MYSQL_DS_ID 仍是导入那一刻的旧值。需要动态发现后的实时值时应走此函数。
    """
    return globals().get("MYSQL_DS_ID")


def check_mysql_available():
    """
    检测 MySQL 是否可用。

    初始数据源不可用时会执行一次动态发现；没有私有配置时
    detect_datasources() 明确返回不可用，不会探测或启用真实数据库。
    """
    if check_datasource_available(globals().get("MYSQL_DS_ID")):
        return True
    previous = globals().get("MYSQL_DS_ID")
    detect = globals().get("detect_datasources")
    if not callable(detect):
        return False
    detect()
    current = globals().get("MYSQL_DS_ID")
    if current != previous:
        print(f"提示: MySQL 数据源 {previous} 不可用，已自动切换到 {current}")
        return check_datasource_available(current)
    return False


_TCP_CACHE = {}


def check_tcp(host, port, timeout=3):
    """TCP 连通性探测，返回 (ok, reason)。reason 含规范化英文短语便于上层分类。"""
    if not host or port is None:
        return False, "endpoint not configured"
    key = (str(host), int(port))
    if key in _TCP_CACHE:
        return _TCP_CACHE[key]
    sock = None
    try:
        sock = _socket.create_connection((str(host), int(port)), timeout=timeout)
        result = (True, "")
    except ConnectionRefusedError as e:
        result = (False, f"connection refused ({e})")
    except (_socket.timeout, TimeoutError) as e:
        result = (False, f"connect timed out ({type(e).__name__})")
    except _socket.gaierror as e:
        result = (False, f"unknown host ({e})")
    except OSError as e:
        result = (False, f"{type(e).__name__}: {e}")
    finally:
        if sock is not None:
            try:
                sock.close()
            except Exception:
                pass
    _TCP_CACHE[key] = result
    return result


_DS_ENDPOINT_CACHE = {}


def get_datasource_endpoint(ds_id):
    """查询数据源的 (host, port)，结果缓存；查询失败返回 (None, None)。"""
    try:
        ds_id = int(ds_id)
    except (TypeError, ValueError):
        return None, None
    if ds_id in _DS_ENDPOINT_CACHE:
        return _DS_ENDPOINT_CACHE[ds_id]
    endpoint = (None, None)
    try:
        import requests
        response = requests.get(f"{BASE_URL}/api/datasource/{ds_id}", timeout=10)
        data = response.json().get("data") or {}
        if data.get("host") and data.get("port"):
            endpoint = (str(data["host"]), data["port"])
    except Exception:
        pass
    _DS_ENDPOINT_CACHE[ds_id] = endpoint
    return endpoint
