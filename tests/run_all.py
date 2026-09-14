"""一键运行全部回归测试并生成报告。

用法:
    py -m tests.run_all                       # office profile
    py -m tests.run_all --env home            # home profile
    MAGIC_TEST_ENV=home py -m tests.run_all   # 等价写法

真实数据库测试需通过仓库外 profile 配置，并按需显式设置 ENABLE_REAL_DB_TESTS=1。

退出码:
    0 - 全部通过（无失败、无跳过）
    1 - 有失败用例
    2 - 无通过用例（全跳过或全失败）
    3 - 有跳过用例（但有至少一个通过，无失败）
"""
import importlib
import os
import sys


MODULES = [
    ("00 环境初始化","tests.12_multi_db.test_multi_db"),  # 配置私有多库清单后导入；否则跳过
    ("00 测试服务器数据库", "tests.test_server_databases"),  # 配置私有数据库清单后执行；否则跳过
    ("01 连接管理", "tests.01_connection.test_datasource"),
    ("01 连接CRUD", "tests.01_connection.test_datasource_crud"),
    ("01 驱动中心", "tests.01_connection.test_driver_center"),
    ("01 数据库类型目录", "tests.01_connection.test_db_type_catalog"),
    ("01 批量操作", "tests.01_connection.test_batch_operations"),
    ("01 加密备份", "tests.01_connection.test_connection_backup"),
    ("01 连接导入", "tests.01_connection.test_import"),
    ("02 SQL执行",   "tests.02_workspace.test_sql_execute"),
    ("02 SQL安全",   "tests.02_workspace.test_sql_safety"),
    ("02 响应结构",  "tests.02_workspace.test_response_structure"),
    ("02 执行历史",  "tests.02_workspace.test_sql_history"),
    ("02 执行计划",  "tests.02_workspace.test_explain_plan"),
    ("02 数据表格编辑", "tests.02_workspace.test_table_edit"),
    ("02 Oracle分页方言", "tests.02_workspace.test_oracle_pagination"),
    ("02 Oracle综合测试", "tests.test_oracle_comprehensive"),
    ("02 Oracle高级特性", "tests.test_oracle_advanced_features"),
    ("02 Oracle边界场景", "tests.test_oracle_boundary_scenarios"),
    ("02 SQL Server综合测试", "tests.test_sqlserver_comprehensive"),
    ("02 SQL Server高级特性", "tests.test_sqlserver_advanced_features"),
    ("02 SQL Server边界场景", "tests.test_sqlserver_boundary_scenarios"),
    ("02 SQL Server分页方言", "tests.test_sqlserver_pagination"),
    ("03 数据库列表","tests.03_metadata.test_databases"),
    ("03 表/视图",   "tests.03_metadata.test_tables"),
    ("03 表详情",    "tests.03_metadata.test_table_detail"),
    ("03 SchemaHint","tests.03_metadata.test_schema_hint"),
    ("03 DDL导出",   "tests.03_metadata.test_ddl_export"),
    ("03 元数据验证","tests.03_metadata.test_metadata_validation"),
    ("03 缓存",      "tests.03_metadata.test_cache"),
    ("03 数据字典",  "tests.03_metadata.test_data_dictionary"),
    ("04 AI提供商",  "tests.04_ai.test_providers"),
    ("04 NL2SQL",    "tests.04_ai.test_generate_sql"),
    ("04 SQL解释",   "tests.04_ai.test_explain_sql"),
    ("04 AI流式验证","tests.04_ai.test_ai_streaming"),
    ("04 AI风险分析","tests.04_ai.test_risk_check"),
    ("04 AI索引建议","tests.04_ai.test_index_suggest"),
    ("04 AI执行计划","tests.04_ai.test_exec_plan_ai"),
    ("04 AI结果集","tests.04_ai.test_result_ai"),
    ("04 AI表结构","tests.04_ai.test_table_ai_features"),
    ("04 AI设计表流式","tests.04_ai.test_design_table_stream"),
    ("04 AI内联补全","tests.04_ai.test_inline_completion"),
    ("04 Agent Runtime","tests.04_ai.test_agent_runtime"),
    ("05 结构对比",  "tests.05_data_tools.test_schema_compare"),
    ("05 结构同步",  "tests.05_data_tools.test_sync"),
    ("05 结构同步-real", "tests.05_data_tools.test_data_sync"),
    ("05 数据对比",  "tests.05_data_tools.test_data_compare"),
    ("05 数据对比-real", "tests.05_data_tools.test_data_compare_real"),
    ("05 数据迁移",  "tests.05_data_tools.test_data_transfer"),
    ("05 数据迁移-real", "tests.05_data_tools.test_data_transfer_real"),
    ("05 数据导入",  "tests.05_data_tools.test_import_data"),
    ("05 数据工具执行", "tests.05_data_tools.test_data_tools_execute"),
    ("05 数据生成器", "tests.05_data_tools.test_data_generator"),
    ("05 大数据导出", "tests.05_data_tools.test_big_data_export"),
    ("06 监控",      "tests.06_monitoring.test_monitor"),
    ("07 备份",      "tests.07_backup.test_backup"),
    ("07 SQLite备份", "tests.07_backup.test_backup_sqlite"),
    ("07 多库备份",   "tests.07_backup.test_backup_multidb"),
    ("07 Schema变更历史", "tests.07_sql_history.test_schema_change_history"),
    ("08 SQL片段",   "tests.08_snippets.test_snippets"),
    ("09 配置档案",  "tests.09_profiles.test_profiles"),
    ("10 工具记录",  "tests.10_tool_records.test_tool_records"),
    ("11 SQL安全设置","tests.11_settings.test_sql_safety"),
    ("11 通用设置",  "tests.11_settings.test_settings"),
    ("11 网络代理设置", "tests.11_settings.test_network_proxy"),
    ("13 BI仪表盘",  "tests.13_bi_askdata.test_dashboard"),
    ("13 用户认证", "tests.13_auth.test_auth"),
    ("14 审计日志", "tests.14_audit_log.test_audit_log"),
    ("15 保存查询", "tests.15_saved_queries.test_saved_queries"),
    ("16 AI 提供商配置", "tests.16_ai_provider.test_ai_provider"),
    ("17 数据导出", "tests.17_data_export.test_data_export"),
    ("18 Kafka 集成", "tests.18_kafka.test_kafka"),
    ("19 触发器删除", "tests.19_trigger_drop.test_trigger_drop"),
    ("20 系统代理检测", "tests.20_system_proxy.test_system_proxy"),
    ("13 SQL兼容性改写","tests.13_xinchuang.test_sql_rewrite"),
    ("13 迁移兼容性评估","tests.13_xinchuang.test_migration_assessment"),
    ("13 迁移执行","tests.13_xinchuang.test_migration_execute"),
    ("13 迁移校验","tests.13_xinchuang.test_migration_validate"),
]

# 核心 API 冒烟模块不得在 0 个通过用例或全跳过时让 runner 返回成功。
CRITICAL_MODULES = frozenset({
    "tests.01_connection.test_datasource",
    "tests.02_workspace.test_sql_execute",
    "tests.13_bi_askdata.test_dashboard",
})


def _configure_environment(argv):
    """解析 runner 参数并返回 (环境名, 移除 --env 后的参数)。"""
    env_arg = None
    remaining = []
    index = 0
    while index < len(argv):
        arg = argv[index]
        if arg.startswith("--env="):
            env_arg = arg.split("=", 1)[1]
        elif arg == "--env":
            if index + 1 < len(argv) and not argv[index + 1].startswith("-"):
                index += 1
                env_arg = argv[index]
            else:
                env_arg = "home"
        else:
            remaining.append(arg)
        index += 1

    if env_arg:
        os.environ["MAGIC_TEST_ENV"] = env_arg
    elif "MAGIC_TEST_ENV" not in os.environ:
        os.environ["MAGIC_TEST_ENV"] = "office"

    # ENABLE_REAL_DB_TESTS 只能由调用方或仓库外私有配置显式开启。
    return os.environ["MAGIC_TEST_ENV"], remaining


def load_test_module(module_name):
    """导入测试模块并校验统一的 callable test_all 契约。"""
    module = importlib.import_module(module_name)
    test_all = getattr(module, "test_all", None)
    if not callable(test_all):
        raise TypeError(f"{module_name} 缺少 callable test_all")
    return module, test_all


def _collect_records(label, target, records):
    for _, name, detail in records:
        target.append((label, name, detail))


def main(argv=None, modules=None, critical_modules=None, discover_datasources=True,
         write_report=True):
    """运行注册模块并返回进程退出码；导入本模块本身不会连接后端。"""
    raw_args = list(sys.argv[1:] if argv is None else argv)
    env_name, remaining = _configure_environment(raw_args)
    # tests.utils imports tests.config, so defer it until --env has selected the profile.
    import tests.utils as u
    if argv is None:
        sys.argv[:] = [sys.argv[0], *remaining]

    selected_modules = MODULES if modules is None else list(modules)
    required = CRITICAL_MODULES if critical_modules is None else frozenset(critical_modules)

    # 修正 Windows 控制台中文乱码 / print [Errno 22] 问题。
    for stream in (sys.stdout, sys.stderr):
        try:
            if hasattr(stream, "reconfigure"):
                stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass

    if discover_datasources:
        import tests.config as cfg
        target = cfg.TEST_SERVER_HOST or "未配置真实数据库"
        print(f"\033[96m  测试环境: {env_name} ({target})\033[0m")
        cfg.detect_datasources()
        clickhouse_id = getattr(cfg, "CK_DS_ID", None) or getattr(cfg, "CLICKHOUSE_DS_ID", None)
        if clickhouse_id:
            print(f"\033[96m  ClickHouse 数据源已检测: id={clickhouse_id}\033[0m")
        else:
            print("\033[93m  ClickHouse 数据源未找到，相关测试将跳过\033[0m")

    total_passed = 0
    total_failed = 0
    total_skipped = 0
    module_results = []
    all_fail_records = []
    all_skip_records = []
    all_env_records = []

    for label, module_name in selected_modules:
        u.reset_counters()
        try:
            _, test_all = load_test_module(module_name)
            u.run_module(label, test_all)
            if u.passed == 0 and u.failed == 0 and u.skipped == 0:
                u.fail("模块有效执行", "模块未记录任何用例执行结果，不能判定通过", label)
            elif module_name in required and u.passed == 0 and u.failed == 0:
                u.fail("模块有效执行", "关键模块全部用例跳过，不能判定通过", label)
        except Exception as exc:
            print(f"\033[91m  [ERROR] {label} 模块加载失败: {exc}\033[0m")
            u.fail("模块加载", exc, label)

        total_passed += u.passed
        total_failed += u.failed
        total_skipped += u.skipped
        _collect_records(label, all_fail_records, u.fail_records)
        _collect_records(label, all_skip_records, u.skip_records)
        _collect_records(label, all_env_records, u.env_skip_records)
        module_results.append((label, u.passed, u.failed, u.skipped))

        # The local multi-database bootstrap creates data sources during the first module.
        # Refresh IDs before importing later modules, which bind tests.config values via
        # ``from tests.config import *`` at import time.
        if discover_datasources and module_name == "tests.12_multi_db.test_multi_db":
            cfg.detect_datasources()

    u.passed = total_passed
    u.failed = total_failed
    u.skipped = total_skipped
    u.fail_records = all_fail_records
    u.skip_records = all_skip_records
    u.env_skip_records = all_env_records
    report_file = u.generate_report(module_results) if write_report else None

    print(f"\n{'=' * 60}")
    print(" 回归测试汇总")
    print(f"{'=' * 60}")
    for label, passed, failed, skipped in module_results:
        status_text, status_color = u.module_status(passed, failed, skipped)
        status = f"\033[{status_color}m{status_text}\033[0m"
        print(f"  {label:20s}  {status}")

    if total_failed > 0:
        overall, color = "FAILED", "91"
    elif total_passed == 0 or total_skipped > 0:
        overall, color = "INCOMPLETE", "93"
    else:
        overall, color = "PASSED", "92"
    print(
        f"\n\033[{color}m  {overall} — Total: {total_passed + total_failed + total_skipped}  "
        f"Passed: {total_passed}  Failed: {total_failed}  Skipped: {total_skipped}\033[0m"
    )
    print(f"  其中环境跳过 ENV-SKIP: {len(all_env_records)}（未计入失败，详见报告 ENV-SKIP 分区）")
    if report_file:
        print(f"\n  Report: {report_file}")
    print(f"{'=' * 60}")
    if total_failed > 0:
        return 1
    if total_passed == 0:
        return 2
    if total_skipped > 0:
        # 有跳过时返回 3，让调用方区分"全过"与"部分跳过"
        return 3
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
