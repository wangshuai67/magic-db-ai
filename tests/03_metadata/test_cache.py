"""元数据缓存清除"""
from tests.config import MYSQL_DS_ID
from tests.utils import api_post, ok, fail, run_module, get_module_name


def test_all():
    mod = get_module_name()

    try:
        api_post("/api/metadata/cache/evict", params={"dataSourceId": MYSQL_DS_ID})
        ok("元数据缓存清除", f"dataSourceId={MYSQL_DS_ID}")
    except Exception as e:
        fail("元数据缓存清除", e, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("元数据 - 缓存", test_all))
