"""连接导入（Navicat/DBeaver/DataGrip）— 导入接口会真实创建数据源,断言结果并清理"""
import os
from tests.config import *
from tests.utils import api_get, api_post, api_post_file, api_delete, ok, fail, skip, run_module, get_module_name

DATA_DIR = os.path.join(os.path.dirname(os.path.dirname(__file__)), "data")


def _check_and_cleanup(result, expect_name, mod, label):
    """断言导入成功且名称在 names 中;随后按名称清理创建的数据源"""
    success = result.get("success", 0)
    names = result.get("names") or []
    errors = result.get("errors") or []
    created_ok = success >= 1 and expect_name in names
    # 清理:按名称找到刚创建的数据源并删除
    try:
        listing = api_get("/api/datasource/list")
        for ds in listing.get("data") or []:
            if ds.get("name") == expect_name:
                api_delete(f"/api/datasource/{ds['id']}")
    except Exception:
        pass
    if created_ok:
        ok(label, f"success={success}, name={expect_name}")
        return True
    fail(label, f"success={success}, names={names}, errors={errors}", mod)
    return False


def test_all():
    mod = get_module_name()

    # 1. Navicat 导入 — tests/data/navicat_sample.ncx(合成夹具,无真实凭据)
    ncx_path = os.path.join(DATA_DIR, "navicat_sample.ncx")
    if os.path.exists(ncx_path):
        try:
            data = api_post_file("/api/datasource/import/navicat", ncx_path)
            _check_and_cleanup(data["data"], "test_navicat_import", mod, "Navicat 连接导入")
        except Exception as e:
            fail("Navicat 连接导入", e, mod)
    else:
        skip("Navicat 连接导入", "缺少测试文件 navicat_sample.ncx")

    # 2. DBeaver 导入 — tests/data/dbeaver_sample.dbp(合成 zip 夹具)
    dbp_path = os.path.join(DATA_DIR, "dbeaver_sample.dbp")
    if os.path.exists(dbp_path):
        try:
            data = api_post_file("/api/datasource/import/dbeaver", dbp_path)
            _check_and_cleanup(data["data"], "test_dbeaver_import", mod, "DBeaver 连接导入")
        except Exception as e:
            fail("DBeaver 连接导入", e, mod)
    else:
        skip("DBeaver 连接导入", "缺少测试文件 dbeaver_sample.dbp")

    # 3. DataGrip 导入（需要 DataGrip 导出文本，包含 #DataSourceSettings# 头）
    # DataGrip 导出格式为 XML 文本，每个连接以 #BEGIN# 开头，后面跟 XML
    # 注意:后端解析器要求每个连接的 XML 在 #BEGIN# 后的「同一行」内
    datagrip_text = (
        "#DataSourceSettings#\n"
        "#BEGIN#\n"
        '<data-source name="test_datagrip_import" uuid="test-uuid-001">'
        '<database-info dbms="MYSQL" />'
        '<jdbc-url>jdbc:mysql://127.0.0.1:3306/test</jdbc-url>'
        '<user-name>root</user-name>'
        '<jdbc-driver>com.mysql.cj.jdbc.Driver</jdbc-driver>'
        '</data-source>\n'
    )
    try:
        data = api_post("/api/datasource/import/datagrip", {"text": datagrip_text})
        _check_and_cleanup(data["data"], "test_datagrip_import", mod, "DataGrip 连接导入")
    except Exception as e:
        fail("DataGrip 连接导入", e, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("连接管理 - 导入", test_all))
