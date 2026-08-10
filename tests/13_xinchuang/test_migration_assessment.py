"""信创专区 — 迁移兼容性评估 /api/migration/assess

在线用例需要一个可达的 MySQL 源库（要扫 information_schema.COLUMNS 才有报告内容），
环境不满足时按项目约定标 [ENV] 跳过，不计为失败。这些的脱环境覆盖在后端单测
MigrationAssessmentServiceImplTest 里（mock 掉 DynamicDataSource + JdbcTemplate，
22 项，覆盖报告骨架/异构映射/类型聚合/版本感知/降级留痕/meta/建议分类）。

除报告骨架外，在线用例还锁定四项前端直接消费的契约：
  - meta：导出报告的标题与文件名来源
  - partial + scanWarnings：空报告能否自证"不是没问题，是没扫到"
  - typeIssues.affectedColumns/truncated：类型问题能否下钻到 表.列
  - objectIssues.category + recommendations.targetSection：建议能否跳回证据

参数校验用例只验 400，不依赖在线数据源，任何环境都跑。
"""
import tests.config as cfg
from tests.config import *
from tests.config import check_mysql_available
from tests.utils import api_post, ok, fail, skip, run_module, get_module_name


def _assess(tgt_type, tgt_version=None, ds_id=None, db=None):
    body = {
        # 走 cfg.* 而不是 import * 的快照：check_mysql_available() 可能已把
        # 失效的 MYSQL_DS_ID 换成自动发现到的新 ID。
        "sourceConnectionId": ds_id or cfg.MYSQL_DS_ID,
        "sourceDatabase": db or cfg.MYSQL_DB,
        "targetDbType": tgt_type,
    }
    if tgt_version:
        body["targetVersion"] = tgt_version
    return api_post("/api/migration/assess", body).get("data", {})


RISK_LEVELS = ("LOW", "MEDIUM", "HIGH", "CRITICAL")

_ENV_REASON = "[ENV] MySQL 源库不可达；等效覆盖见 MigrationAssessmentServiceImplTest"


def test_all():
    mod = get_module_name()
    mysql_ready = check_mysql_available()

    if not mysql_ready:
        skip("MySQL→DM 评估报告骨架", _ENV_REASON)
        skip("报告 meta 完整可用于导出", _ENV_REASON)
        skip("partial/scanWarnings 自洽", _ENV_REASON)
        skip("类型问题带列级下钻", _ENV_REASON)
        skip("对象问题带分类", _ENV_REASON)
        skip("建议措施可定位到证据", _ENV_REASON)
        skip("MySQL→Oracle 异构评估", _ENV_REASON)
        skip("MySQL→Kingbase 评估", _ENV_REASON)
        skip("版本感知 DM8 vs DM7", _ENV_REASON)
        _test_validation_only(mod)
        return

    # 1. MySQL → DM 评估，核对报告骨架
    try:
        d = _assess("DM", "8.1")
        assert d.get("overallRisk") in RISK_LEVELS, f"风险级别非法: {d.get('overallRisk')}"
        for f in ("typeIssues", "objectIssues", "recommendations"):
            assert isinstance(d.get(f), list), f"{f} 应为 list: {type(d.get(f))}"
        ok("MySQL→DM 评估报告骨架",
           f"risk={d['overallRisk']} type={len(d['typeIssues'])} obj={len(d['objectIssues'])}")
    except Exception as e:
        fail("MySQL→DM 评估报告骨架", e, mod)

    # 1b. 导出报告靠 meta 生成标题和文件名，缺字段前端会退化成"迁移评估报告.html"
    try:
        d = _assess("DM", "8.1")
        meta = d.get("meta")
        assert isinstance(meta, dict), f"meta 应为对象: {type(meta)}"
        for f in ("sourceName", "sourceDbType", "sourceDatabase", "targetDbType",
                  "assessedAt", "tableCount", "columnCount"):
            assert meta.get(f) is not None, f"meta.{f} 缺失: {meta}"
        assert meta["targetDbType"] == "DM", f"meta.targetDbType 应回显目标库: {meta['targetDbType']}"
        assert meta.get("targetVersion") == "8.1", f"meta.targetVersion 应回显版本: {meta.get('targetVersion')}"
        assert isinstance(meta["tableCount"], int) and meta["tableCount"] >= 0
        assert isinstance(meta["columnCount"], int) and meta["columnCount"] >= 0
        ok("报告 meta 完整可用于导出",
           f"{meta['sourceDbType']}→{meta['targetDbType']} 表={meta['tableCount']} 列={meta['columnCount']}")
    except Exception as e:
        fail("报告 meta 完整可用于导出", e, mod)

    # 1c. partial/scanWarnings 是"空报告不等于没问题"的唯一凭据，必须始终在契约里
    try:
        d = _assess("DM", "8.1")
        assert "partial" in d, "报告缺 partial 字段，空报告将无法自证是否降级"
        assert isinstance(d["partial"], bool), f"partial 应为 bool: {type(d['partial'])}"
        warnings = d.get("scanWarnings")
        assert isinstance(warnings, list), f"scanWarnings 应为 list: {type(warnings)}"
        # 两者必须一致：标了 partial 就要说清哪里降级；没降级就不该留告警
        if d["partial"]:
            assert warnings, "partial=true 但没给出任何降级原因"
        else:
            assert not warnings, f"partial=false 却带着告警: {warnings}"
        ok("partial/scanWarnings 自洽", f"partial={d['partial']} warnings={len(warnings)}")
    except Exception as e:
        fail("partial/scanWarnings 自洽", e, mod)

    # 1d. 类型问题要能落到具体 表.列，否则用户拿不到可执行清单
    try:
        d = _assess("DM", "8.1")
        issues = d.get("typeIssues") or []
        if not issues:
            skip("类型问题带列级下钻", "[ENV] 该源库未产生类型兼容性问题")
        else:
            for it in issues:
                assert it.get("risk") in RISK_LEVELS, f"类型风险非法: {it.get('risk')}"
                assert isinstance(it.get("affectedCount"), int), f"affectedCount 应为 int: {it}"
                cols = it.get("affectedColumns")
                assert cols is None or isinstance(cols, list), f"affectedColumns 应为 list: {it}"
                if cols:
                    assert all("." in c for c in cols), f"affectedColumns 应为 表.列 形式: {cols}"
                    # 截断时 affectedCount 必须大于样本数，否则用户会误判规模
                    if it.get("truncated"):
                        assert it["affectedCount"] > len(cols), \
                            f"truncated=true 但 affectedCount({it['affectedCount']}) 未超过样本数({len(cols)})"
                    else:
                        assert it["affectedCount"] == len(cols), \
                            f"未截断时样本数应等于影响列数: {it['affectedCount']} vs {len(cols)}"
                tc = it.get("affectedTableCount")
                assert tc is None or (isinstance(tc, int) and tc >= 0), f"affectedTableCount 非法: {it}"
            sample = issues[0]
            ok("类型问题带列级下钻",
               f"{len(issues)} 项，示例 {sample['sourceType']}→{sample['targetType']} "
               f"影响 {sample['affectedCount']} 列/{sample.get('affectedTableCount')} 表")
    except Exception as e:
        fail("类型问题带列级下钻", e, mod)

    # 1e. 对象问题要区分"库内对象"和"目标库版本能力"，两者的处置方向完全不同
    try:
        d = _assess("DM", "7.6")
        issues = d.get("objectIssues") or []
        if not issues:
            skip("对象问题带分类", "[ENV] 该源库未产生对象兼容性问题")
        else:
            for it in issues:
                cat = it.get("category")
                assert cat in ("OBJECT", "VERSION_FEATURE"), f"category 非法: {cat} in {it}"
                assert it.get("risk") in RISK_LEVELS, f"对象风险非法: {it.get('risk')}"
                for f in ("objectType", "objectName", "reason", "recommendation"):
                    assert it.get(f), f"对象问题缺 {f}: {it}"
            cats = {}
            for it in issues:
                cats[it["category"]] = cats.get(it["category"], 0) + 1
            ok("对象问题带分类", f"{len(issues)} 项 {cats}")
    except Exception as e:
        fail("对象问题带分类", e, mod)

    # 1f. 建议措施必须能跳回证据章节，且相关项要引用真实对象/类型
    try:
        d = _assess("DM", "8.1")
        recs = d.get("recommendations") or []
        assert recs, "建议措施不应为空（至少有迁移后一致性校验）"
        for r in recs:
            assert r.get("priority") in ("P0", "P1", "P2"), f"优先级非法: {r.get('priority')}"
            assert r.get("title"), f"建议缺标题: {r}"
            assert r.get("detail"), f"建议缺详情: {r}"
            assert r.get("targetSection") in ("types", "objects", "none"), \
                f"targetSection 非法: {r.get('targetSection')}"
            items = r.get("relatedItems")
            assert items is None or isinstance(items, list), f"relatedItems 应为 list: {r}"
            # 指向证据章节的建议必须给出具体相关项，否则跳过去用户还得自己找
            if r.get("targetSection") in ("types", "objects"):
                assert items, f"targetSection={r['targetSection']} 但没给相关项: {r['title']}"
        priorities = sorted({r["priority"] for r in recs})
        ok("建议措施可定位到证据", f"{len(recs)} 条 优先级={priorities}")
    except Exception as e:
        fail("建议措施可定位到证据", e, mod)

    # 2. MySQL → Oracle 异构评估
    try:
        d = _assess("ORACLE", "19c")
        assert d.get("overallRisk") in RISK_LEVELS, f"风险级别非法: {d.get('overallRisk')}"
        ok("MySQL→Oracle 异构评估", f"risk={d['overallRisk']} type={len(d.get('typeIssues') or [])}")
    except Exception as e:
        fail("MySQL→Oracle 异构评估", e, mod)

    # 3. MySQL → Kingbase 评估
    try:
        d = _assess("KINGBASE", "V8R6")
        assert d.get("overallRisk") in RISK_LEVELS, f"风险级别非法: {d.get('overallRisk')}"
        ok("MySQL→Kingbase 评估", f"risk={d['overallRisk']}")
    except Exception as e:
        fail("MySQL→Kingbase 评估", e, mod)

    # 4. 版本感知：DM8 与 DM7 报告应有差异（DM7 不支持 IDENTITY）
    try:
        d8 = _assess("DM", "8.1")
        d7 = _assess("DM", "7.6")
        n8 = len(d8.get("typeIssues") or []) + len(d8.get("objectIssues") or [])
        n7 = len(d7.get("typeIssues") or []) + len(d7.get("objectIssues") or [])
        assert n7 >= n8, f"DM7 兼容性问题不应少于 DM8: DM7={n7} DM8={n8}"
        ok("版本感知 DM8 vs DM7", f"DM8={n8} DM7={n7}")
    except Exception as e:
        fail("版本感知 DM8 vs DM7", e, mod)

    _test_validation_only(mod)


def _test_validation_only(mod):
    """参数校验用例：不依赖在线数据源，两条路径都要跑。"""
    # 5. 无效数据源 ID → 400
    try:
        api_post("/api/migration/assess", {
            "sourceConnectionId": 99999999,
            "sourceDatabase": "test",
            "targetDbType": "DM",
        }, expect_code=400)
        ok("无效数据源ID返回400")
    except Exception as e:
        fail("无效数据源ID返回400", e, mod)

    # 6. 缺 targetDbType → 400
    try:
        api_post("/api/migration/assess", {
            "sourceConnectionId": cfg.MYSQL_DS_ID,
            "sourceDatabase": cfg.MYSQL_DB,
        }, expect_code=400)
        ok("缺targetDbType返回400")
    except Exception as e:
        fail("缺targetDbType返回400", e, mod)


if __name__ == "__main__":
    run_module("13 迁移兼容性评估", test_all)
