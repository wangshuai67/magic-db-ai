"""元数据缓存清除"""
from tests.config import get_mysql_ds_id
from tests.utils import api_post, ok, fail, run_module, get_module_name


def test_all():
    mod = get_module_name()

    try:
        datasource_id = get_mysql_ds_id() or 0
        api_post("/api/metadata/cache/evict", params={"dataSourceId": datasource_id})
        ok("元数据缓存清除", f"dataSourceId={datasource_id}")
    except Exception as e:
        fail("元数据缓存清除", e, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("元数据 - 缓存", test_all))
