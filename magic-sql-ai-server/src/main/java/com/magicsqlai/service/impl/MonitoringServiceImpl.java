package com.magicsqlai.service.impl;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.enums.DbTypeEnum;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.MonitoringService;
import com.magicsqlai.vo.ProcessListItem;
import com.magicsqlai.vo.ServerStatusVO;
import com.magicsqlai.vo.SlowQueryItem;
import lombok.RequiredArgsConstructor;
import org.springframework.dao.DataAccessException;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.sql.Connection;
import java.sql.SQLException;
import java.util.*;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
public class MonitoringServiceImpl implements MonitoringService {

    /**
     * Oracle 活动会话列表。列顺序必须与 queryProcessList 的 8 个位置参数一致：
     * id / user / host / db / command / time / state / info。
     * 用 SID 当 id（v$session 里唯一），Kill 时再按 SID 回查 SERIAL# 拼 'sid,serial#'。
     * 排除后台进程（type='BACKGROUND'）和自身会话，口径与 MySQL/PG/SQL Server 一致。
     */
    /**
     * join 条件必须带 child_number：v$sql 是按子游标存的，同一个 sql_id 在
     * Oracle XE 实测同一 sql_id 最多会有多个子游标，只按 sql_id 关联会把那条会话
     * 放大成 9 行，进程列表里出现重复会话。s.sql_child_number 指向该会话正在
     * 执行的那个子游标，配上它才是一对一。
     */
    private static final String ORACLE_PROCESS_LIST_SQL =
            "SELECT TO_CHAR(s.sid), NVL(s.username, ''), " +
                    "NVL(s.machine, '') || CASE WHEN s.program IS NULL THEN '' ELSE ' / ' || s.program END, " +
                    "NVL(SYS_CONTEXT('USERENV', 'DB_NAME'), ''), NVL(s.status, ''), " +
                    "TO_CHAR(NVL(s.last_call_et, 0)), NVL(s.state, ''), NVL(q.sql_text, '') " +
                    "FROM v$session s LEFT JOIN v$sql q " +
                    "ON q.sql_id = s.sql_id AND q.child_number = s.sql_child_number " +
                    "WHERE s.type <> 'BACKGROUND' AND s.sid <> SYS_CONTEXT('USERENV', 'SID') " +
                    "ORDER BY NVL(s.last_call_et, 0) DESC";

    private final DataSourceMapper dataSourceMapper;
    private final DataSourcePasswordCrypto passwordCrypto;

    @Override
    public ServerStatusVO getServerStatus(Long dataSourceId, String databaseName) throws SQLException {
        DataSource ds = getDataSource(dataSourceId);
        JdbcTemplate jt = getJdbcTemplate(ds);
        String dbType = canonicalDbType(ds);

        ServerStatusVO vo = new ServerStatusVO();
        vo.setDbType(ds.getDbType());
        vo.setHost(ds.getHost());
        vo.setPort(ds.getPort());

        List<ServerStatusVO.MetricItem> metrics = new ArrayList<>();

        if (isSQLite(dbType)) {
            throw new BusinessException("SQLite 不支持服务器级状态监控");
        } else if (isMySQLFamily(dbType)) {
            collectMySQLStatus(jt, metrics);
        } else if (isPGFamily(dbType)) {
            collectPGStatus(jt, databaseName, metrics);
        } else if (isSqlServer(dbType)) {
            collectSqlServerStatus(jt, metrics);
        } else if (isOracleFamily(dbType)) {
            collectOracleStatus(jt, metrics);
        } else {
            collectGenericStatus(jt, dbType, metrics);
        }

        if (metrics.isEmpty() || metrics.stream().allMatch(metric -> "?".equals(metric.getValue()))) {
            throw new BusinessException("服务器状态不可用，请检查数据库连接和监控权限");
        }
        vo.setMetrics(metrics);
        return vo;
    }

    @Override
    public List<ProcessListItem> getProcessList(Long dataSourceId) throws SQLException {
        DataSource ds = getDataSource(dataSourceId);
        JdbcTemplate jt = getJdbcTemplate(ds);
        String dbType = canonicalDbType(ds);

        if (isSQLite(dbType)) {
            throw new BusinessException("SQLite 不支持活动进程监控");
        } else if (isMySQLFamily(dbType)) {
            return queryProcessList(jt, "SELECT Id, User, Host, db, Command, Time, State, Info FROM information_schema.processlist ORDER BY Time DESC");
        } else if (isPGFamily(dbType)) {
            return queryProcessList(jt, "SELECT pid::text, usename, COALESCE(client_addr::text, '') || CASE WHEN client_port IS NULL THEN '' ELSE ':' || client_port::text END, datname, state, " +
                    "COALESCE(EXTRACT(EPOCH FROM now() - query_start), 0)::text, state, query " +
                    "FROM pg_stat_activity WHERE pid <> pg_backend_pid() ORDER BY query_start");
        } else if (isSqlServer(dbType)) {
            return queryProcessList(jt, "SELECT CAST(s.session_id AS varchar(20)), COALESCE(s.login_name, ''), COALESCE(s.host_name, ''), " +
                    "COALESCE(DB_NAME(r.database_id), ''), COALESCE(r.command, s.status), " +
                    "CAST(COALESCE(r.total_elapsed_time, 0) / 1000 AS varchar(20)), COALESCE(r.status, s.status), COALESCE(t.text, '') " +
                    "FROM sys.dm_exec_sessions s LEFT JOIN sys.dm_exec_requests r ON r.session_id = s.session_id " +
                    "OUTER APPLY sys.dm_exec_sql_text(r.sql_handle) t " +
                    "WHERE s.is_user_process = 1 AND s.session_id <> @@SPID ORDER BY COALESCE(r.total_elapsed_time, 0) DESC");
        } else if (isOracleFamily(dbType)) {
            return queryProcessList(jt, ORACLE_PROCESS_LIST_SQL);
        }
        throw new BusinessException(dbType + " 暂不支持活动进程监控");
    }

    @Override
    public boolean killProcess(Long dataSourceId, String processId) throws SQLException {
        DataSource ds = getDataSource(dataSourceId);
        JdbcTemplate jt = getJdbcTemplate(ds);
        String dbType = canonicalDbType(ds);

        final long numericProcessId;
        try {
            numericProcessId = Long.parseLong(processId);
        } catch (NumberFormatException e) {
            throw new BusinessException("无效的进程 ID: " + processId);
        }

        if (isSQLite(dbType)) {
            throw new BusinessException("SQLite 不支持终止数据库进程");
        } else if (isMySQLFamily(dbType)) {
            return killMySqlProcess(jt, numericProcessId);
        } else if (isPGFamily(dbType)) {
            // 只能用 pg_terminate_backend，不能先试 pg_cancel_backend：
            // cancel 只中断当前查询，backend 进程还在，pid 依旧留在 pg_stat_activity
            // （state 变 idle），于是「Kill 进程」点完那行还在列表里，用户会以为没生效。
            // 而且 cancel_backend 只要 pid 合法、权限够就返回 true，几乎必定为真，
            // 原来写在后面的 terminate 分支实际是死代码——PG 这条路径从来没真正终止过会话。
            // MySQL / SQL Server 的 KILL 和 Oracle 的 ALTER SYSTEM KILL SESSION 都是销毁会话，
            // 同一个按钮必须是同一个语义。
            // 必须显式 CAST 成 INTEGER：pg_terminate_backend 只声明了 integer 重载，
            // 而这里的 pid 是 Java long，JDBC 绑成 bigint，PG 解析不到函数，直接报
            // 「function pg_terminate_backend(bigint) does not exist」。
            // PostgreSQL 实测：不带 CAST 时 kill-process 返回 500，
            // 长查询照跑满 60s。pg_cancel_backend 同样只有 integer 重载，所以这个缺陷
            // 与走 cancel 还是 terminate 无关——PG 的 Kill 一直是坏的。
            Boolean terminated = jt.queryForObject(
                    "SELECT pg_terminate_backend(CAST(? AS INTEGER))", Boolean.class, numericProcessId);
            return Boolean.TRUE.equals(terminated);
        } else if (isSqlServer(dbType)) {
            jt.execute("KILL " + numericProcessId);
            return true;
        } else if (isOracleFamily(dbType)) {
            return killOracleSession(jt, numericProcessId);
        }
        throw new BusinessException(dbType + " 暂不支持终止数据库进程");
    }

    /**
     * Oracle 要求 KILL SESSION 同时给出 SID 和 SERIAL#，而前端进程列表只回传 SID，
     * 所以先按 SID 回查 SERIAL#。查不到即会话已结束，走与 MySQL 一致的"已结束或不存在"文案。
     */
    private boolean killOracleSession(JdbcTemplate jt, long sid) {
        Long serial;
        try {
            serial = jt.queryForObject(
                    "SELECT serial# FROM v$session WHERE sid = ?",
                    Long.class,
                    sid
            );
        } catch (EmptyResultDataAccessException notFound) {
            throw new BusinessException("进程 " + sid + " 已结束或不存在", notFound);
        } catch (DataAccessException lookupError) {
            throw new BusinessException(
                    "终止进程 " + sid + " 的结果无法确认，请刷新进程列表后重试",
                    lookupError
            );
        }
        if (serial == null) {
            throw new BusinessException("进程 " + sid + " 已结束或不存在");
        }

        try {
            jt.execute("ALTER SYSTEM KILL SESSION '" + sid + "," + serial + "' IMMEDIATE");
            return true;
        } catch (DataAccessException killError) {
            String messages = exceptionMessageChain(killError).toLowerCase(Locale.ROOT);
            // ORA-00031「标记要终止的会话」是成功信号，不是错误：Oracle 无法立刻杀
            // （会话正在回滚或阻塞在网络操作上）时会先打标记，随后异步终止，
            // 目标会话最终会拿到 ORA-00028 your session has been killed。
            // Oracle XE 实测：IMMEDIATE 杀一条跑着的长查询必定返回
            // ORA-00031，而长查询侧确实收到 ORA-00028、SID 的 serial# 也递增了。
            // 归到"已结束或不存在"会让用户看到失败提示，以为没杀掉。
            if (messages.contains("ora-00031")) {
                return true;
            }
            // ORA-00030「用户会话 ID 不存在」才是目标真的已经不在了
            if (messages.contains("ora-00030")) {
                throw new BusinessException("进程 " + sid + " 已结束或不存在", killError);
            }
            throw new BusinessException(
                    "终止进程 " + sid + " 失败，请刷新进程列表后重试",
                    killError
            );
        }
    }

    private boolean killMySqlProcess(JdbcTemplate jt, long processId) {
        try {
            jt.execute("KILL " + processId);
            return true;
        } catch (DataAccessException killError) {
            String messages = exceptionMessageChain(killError).toLowerCase(Locale.ROOT);

            if (messages.contains("query execution was interrupted")) {
                try {
                    Integer count = jt.queryForObject(
                            "SELECT COUNT(*) FROM information_schema.processlist WHERE Id = ?",
                            Integer.class,
                            processId
                    );
                    if (count == null || count == 0) {
                        return true;
                    }
                    throw new BusinessException(
                            "终止进程 " + processId + " 未成功，目标进程仍在运行，请刷新进程列表后重试",
                            killError
                    );
                } catch (BusinessException e) {
                    throw e;
                } catch (DataAccessException verificationError) {
                    killError.addSuppressed(verificationError);
                    throw new BusinessException(
                            "终止进程 " + processId + " 的结果无法确认，请刷新进程列表后重试",
                            killError
                    );
                }
            }

            if (messages.contains("unknown thread id") || messages.contains("no such thread")) {
                throw new BusinessException("进程 " + processId + " 已结束或不存在", killError);
            }

            throw new BusinessException(
                    "终止进程 " + processId + " 失败，请刷新进程列表后重试",
                    killError
            );
        }
    }

    private String exceptionMessageChain(Throwable error) {
        StringJoiner messages = new StringJoiner(" | ");
        Set<Throwable> visited = Collections.newSetFromMap(new IdentityHashMap<>());
        Throwable current = error;
        while (current != null && visited.add(current)) {
            if (current.getMessage() != null && !current.getMessage().isBlank()) {
                messages.add(current.getMessage());
            }
            current = current.getCause();
        }
        return messages.toString();
    }

    @Override
    public Map<String, String> getVariables(Long dataSourceId, String like) throws SQLException {
        DataSource ds = getDataSource(dataSourceId);
        JdbcTemplate jt = getJdbcTemplate(ds);
        String dbType = canonicalDbType(ds);

        String sql;
        if (isMySQLFamily(dbType)) {
            sql = like != null && !like.isBlank()
                    ? "SHOW VARIABLES LIKE '%" + like.replace("'", "''") + "%'"
                    : "SHOW VARIABLES";
        } else if (isPGFamily(dbType)) {
            sql = like != null && !like.isBlank()
                    ? "SELECT name, setting FROM pg_settings WHERE name ILIKE '%" + like.replace("'", "''") + "%' ORDER BY name"
                    : "SELECT name, setting FROM pg_settings ORDER BY name";
        } else if (isSqlServer(dbType)) {
            sql = like != null && !like.isBlank()
                    ? "SELECT name, CAST(value_in_use AS varchar(4000)) FROM sys.configurations WHERE name LIKE '%" + like.replace("'", "''") + "%' ORDER BY name"
                    : "SELECT name, CAST(value_in_use AS varchar(4000)) FROM sys.configurations ORDER BY name";
        } else if (isOracleFamily(dbType)) {
            sql = like != null && !like.isBlank()
                    ? "SELECT name, NVL(value, '') FROM v$parameter WHERE LOWER(name) LIKE '%" + like.replace("'", "''").toLowerCase(Locale.ROOT) + "%' ORDER BY name"
                    : "SELECT name, NVL(value, '') FROM v$parameter ORDER BY name";
        } else if (isSQLite(dbType)) {
            throw new BusinessException("SQLite 不支持服务器变量查询");
        } else {
            throw new BusinessException(dbType + " 暂不支持服务器变量查询");
        }

        return jt.execute((Connection conn) -> {
            Map<String, String> result = new LinkedHashMap<>();
            try (var stmt = conn.createStatement();
                 var rs = stmt.executeQuery(sql)) {
                while (rs.next()) {
                    result.put(rs.getString(1), rs.getString(2));
                }
            }
            return result;
        });
    }

    @Override
    public List<SlowQueryItem> getSlowQueries(Long dataSourceId, String databaseName, int limit) throws SQLException {
        DataSource ds = getDataSource(dataSourceId);
        JdbcTemplate jt = getJdbcTemplate(ds);
        String dbType = canonicalDbType(ds);

        if (isMySQLFamily(dbType)) {
            StringBuilder sb = new StringBuilder("SELECT DIGEST_TEXT, MAX_TIMER_WAIT/1000000000 AS exec_ms, SUM_ROWS_EXAMINED, SUM_ROWS_SENT, " +
                    "SCHEMA_NAME, FIRST_SEEN FROM performance_schema.events_statements_summary_by_digest " +
                    "WHERE SCHEMA_NAME IS NOT NULL");
            if (databaseName != null && !databaseName.isBlank()) {
                sb.append(" AND SCHEMA_NAME = '").append(databaseName.replace("'", "''")).append("'");
            }
            sb.append(" ORDER BY MAX_TIMER_WAIT DESC LIMIT ").append(limit);
            final String mysqlSql = sb.toString();

            return jt.execute((Connection conn) -> {
                List<SlowQueryItem> items = new ArrayList<>();
                try (var stmt = conn.createStatement();
                     var rs = stmt.executeQuery(mysqlSql)) {
                    while (rs.next()) {
                        SlowQueryItem item = new SlowQueryItem();
                        item.setSqlText(truncate(rs.getString(1), 500));
                        item.setExecutionTimeMs(String.format("%.2f", rs.getDouble(2)));
                        item.setRowsExamined(rs.getString(3));
                        item.setRowsSent(rs.getString(4));
                        item.setSchema(rs.getString(5));
                        item.setStartTime(rs.getString(6));
                        items.add(item);
                    }
            } catch (Exception e) {
                if (isPermissionDenied(e)) {
                    throw new BusinessException("读取 MySQL 慢查询需要 performance_schema 查询权限，请联系管理员授权后重试", e);
                }
                // performance_schema 可能未启用；权限、连接和其他 SQL 错误不能伪装成空结果。
                throw new BusinessException("读取 MySQL 慢查询失败，请检查 performance_schema 配置: " + rootMessage(e), e);
            }
            return items;
            });
        } else if (isPGFamily(dbType)) {
            StringBuilder sb2 = new StringBuilder("SELECT query, total_exec_time::text, rows, " +
                    "0::text AS rows_sent, datname, 'N/A' " +
                    "FROM pg_stat_statements JOIN pg_database ON pg_stat_statements.dbid = pg_database.oid");
            if (databaseName != null && !databaseName.isBlank()) {
                sb2.append(" WHERE datname = '").append(databaseName.replace("'", "''")).append("'");
            }
            sb2.append(" ORDER BY total_exec_time DESC LIMIT ").append(limit);
            final String pgSql = sb2.toString();

            try {
                return jt.execute((Connection conn) -> {
                    List<SlowQueryItem> items = new ArrayList<>();
                    try (var stmt = conn.createStatement();
                         var rs = stmt.executeQuery(pgSql)) {
                        while (rs.next()) {
                            SlowQueryItem item = new SlowQueryItem();
                            item.setSqlText(truncate(rs.getString(1), 500));
                            item.setExecutionTimeMs(String.format("%.2f", rs.getDouble(2)));
                            item.setRowsExamined(rs.getString(3));
                            item.setRowsSent(rs.getString(4));
                            item.setSchema(rs.getString(5));
                            item.setStartTime(rs.getString(6));
                            items.add(item);
                        }
                    }
                    return items;
                });
            } catch (Exception e) {
                if (isPermissionDenied(e)) {
                    throw new BusinessException("读取 PostgreSQL 慢查询需要 pg_stat_statements 查询权限，请联系管理员授权后重试", e);
                }
                if (isMissingPgStatsExtension(e)) {
                    // 扩展未安装时保留兼容降级，但不掩盖权限、连接或其他 SQL 错误。
                    return Collections.emptyList();
                }
                throw new BusinessException("读取 PostgreSQL 慢查询失败，请检查 pg_stat_statements 配置: " + rootMessage(e), e);
            }
        } else if (isSqlServer(dbType)) {
            int safeLimit = Math.max(1, Math.min(limit, 200));
            String sqlServerSql = "SELECT TOP (" + safeLimit + ") COALESCE(t.text, ''), " +
                    "CAST(qs.max_elapsed_time / 1000.0 AS varchar(40)), CAST(qs.total_logical_reads AS varchar(40)), " +
                    "CAST(qs.total_rows AS varchar(40)), COALESCE(DB_NAME(t.dbid), ''), " +
                    "CONVERT(varchar(30), qs.last_execution_time, 126) " +
                    "FROM sys.dm_exec_query_stats qs CROSS APPLY sys.dm_exec_sql_text(qs.sql_handle) t " +
                    "ORDER BY qs.max_elapsed_time DESC";
            return jt.execute((Connection conn) -> {
                List<SlowQueryItem> items = new ArrayList<>();
                try (var stmt = conn.createStatement(); var rs = stmt.executeQuery(sqlServerSql)) {
                    while (rs.next()) {
                        SlowQueryItem item = new SlowQueryItem();
                        item.setSqlText(truncate(rs.getString(1), 500));
                        item.setExecutionTimeMs(rs.getString(2));
                        item.setRowsExamined(rs.getString(3));
                        item.setRowsSent(rs.getString(4));
                        item.setSchema(rs.getString(5));
                        item.setStartTime(rs.getString(6));
                        items.add(item);
                    }
                }
                return items;
            });
        } else if (isOracleFamily(dbType)) {
            int safeLimit = Math.max(1, Math.min(limit, 200));
            // v$sql.elapsed_time 单位是微秒，除 1000 得毫秒，与其他方言的 executionTimeMs 口径统一。
            // Oracle 没有"库"维度，databaseName 落到 parsing_schema_name 上过滤。
            StringBuilder inner = new StringBuilder(
                    "SELECT NVL(sql_text, ''), TO_CHAR(ROUND(elapsed_time / 1000, 2)), " +
                            "TO_CHAR(NVL(buffer_gets, 0)), TO_CHAR(NVL(rows_processed, 0)), " +
                            "NVL(parsing_schema_name, ''), TO_CHAR(last_active_time, 'YYYY-MM-DD\"T\"HH24:MI:SS') " +
                            "FROM v$sql");
            if (databaseName != null && !databaseName.isBlank()) {
                inner.append(" WHERE parsing_schema_name = '")
                        .append(databaseName.replace("'", "''").toUpperCase(Locale.ROOT))
                        .append("'");
            }
            inner.append(" ORDER BY elapsed_time DESC");
            final String oracleSql = "SELECT * FROM (" + inner + ") WHERE ROWNUM <= " + safeLimit;

            return jt.execute((Connection conn) -> {
                List<SlowQueryItem> items = new ArrayList<>();
                try (var stmt = conn.createStatement(); var rs = stmt.executeQuery(oracleSql)) {
                    while (rs.next()) {
                        SlowQueryItem item = new SlowQueryItem();
                        item.setSqlText(truncate(rs.getString(1), 500));
                        item.setExecutionTimeMs(rs.getString(2));
                        item.setRowsExamined(rs.getString(3));
                        item.setRowsSent(rs.getString(4));
                        item.setSchema(rs.getString(5));
                        item.setStartTime(rs.getString(6));
                        items.add(item);
                    }
                } catch (Exception e) {
                    if (isPermissionDenied(e) || rootMessage(e).contains("ORA-00942")) {
                        throw new BusinessException("读取 Oracle 慢查询需要 v$sql 访问权限，请联系管理员授权后重试", e);
                    }
                    throw new BusinessException("读取 Oracle 慢查询失败: " + rootMessage(e), e);
                }
                return items;
            });
        } else if (isSQLite(dbType)) {
            throw new BusinessException("SQLite 不支持慢查询监控");
        }
        throw new BusinessException(dbType + " 暂不支持慢查询监控");
    }

    // --- MySQL status collection ---
    private void collectMySQLStatus(JdbcTemplate jt, List<ServerStatusVO.MetricItem> metrics) {
        Map<String, String> status = queryKeyValue(jt, "SHOW GLOBAL STATUS");
        Map<String, String> vars = queryKeyValue(jt, "SHOW GLOBAL VARIABLES");

        addMetric(metrics, "active_connections", "活动连接", status.getOrDefault("Threads_connected", "?"), "");
        addMetric(metrics, "max_connections", "最大连接数", vars.getOrDefault("max_connections", "?"), "");
        addMetric(metrics, "threads_running", "运行线程", status.getOrDefault("Threads_running", "?"), "");
        // QPS / TPS：Queries、Com_commit 是自启动累计计数,不是速率。直接挂 "/s" 会显示成
        // 48 亿/s 之类的错值,须除以 Uptime 得到平均速率。
        addMetric(metrics, "queries_per_sec", "QPS(平均)",
                perSecond(status.get("Queries"), status.get("Uptime")), "/s");
        addMetric(metrics, "tps", "TPS(平均)",
                perSecond(status.get("Com_commit"), status.get("Uptime")), "/s");
        addMetric(metrics, "slow_queries", "慢查询数", status.getOrDefault("Slow_queries", "?"), "");
        addMetric(metrics, "bytes_received", "接收流量", formatBytes(parseDouble(status.getOrDefault("Bytes_received", "0"))), "");
        addMetric(metrics, "bytes_sent", "发送流量", formatBytes(parseDouble(status.getOrDefault("Bytes_sent", "0"))), "");
        addMetric(metrics, "buffer_pool_usage", "Buffer Pool 命中率",
                String.format("%.1f%%", calcHitRate(status.get("Innodb_buffer_pool_read_requests"), status.get("Innodb_buffer_pool_reads"))), "");
        addMetric(metrics, "uptime", "运行时间", formatUptime(parseLong(status.getOrDefault("Uptime", "0"))), "");
    }

    // --- PostgreSQL status collection ---
    private void collectPGStatus(JdbcTemplate jt, String databaseName, List<ServerStatusVO.MetricItem> metrics) {
        Map<String, String> settings = queryKeyValue(jt, "SELECT name, setting FROM pg_settings");

        addMetric(metrics, "active_connections", "活动连接",
                querySingleValue(jt, "SELECT count(*) FROM pg_stat_activity WHERE state = 'active'"), "");
        addMetric(metrics, "max_connections", "最大连接数", settings.getOrDefault("max_connections", "?"), "");
        addMetric(metrics, "idle_connections", "空闲连接",
                querySingleValue(jt, "SELECT count(*) FROM pg_stat_activity WHERE state = 'idle'"), "");
        addMetric(metrics, "total_connections", "总连接数",
                querySingleValue(jt, "SELECT count(*) FROM pg_stat_activity"), "");
        addMetric(metrics, "databases", "数据库数",
                querySingleValue(jt, "SELECT count(*) FROM pg_database WHERE datistemplate = false"), "");
        addMetric(metrics, "shared_buffers", "共享缓冲区", settings.getOrDefault("shared_buffers", "?"), "");
        addMetric(metrics, "effective_cache_size", "有效缓存", settings.getOrDefault("effective_cache_size", "?"), "");
        addMetric(metrics, "version", "版本",
                querySingleValue(jt, "SELECT version()"), "");
        addMetric(metrics, "uptime", "启动时间",
                querySingleValue(jt, "SELECT pg_postmaster_start_time()"), "");
    }

    private void collectSqlServerStatus(JdbcTemplate jt, List<ServerStatusVO.MetricItem> metrics) {
        addMetric(metrics, "active_connections", "用户会话", querySingleValue(jt,
                "SELECT count(*) FROM sys.dm_exec_sessions WHERE is_user_process = 1"), "");
        addMetric(metrics, "running_requests", "运行请求", querySingleValue(jt,
                "SELECT count(*) FROM sys.dm_exec_requests WHERE session_id <> @@SPID"), "");
        addMetric(metrics, "max_connections", "最大连接数", querySingleValue(jt, "SELECT @@MAX_CONNECTIONS"), "");
        addMetric(metrics, "databases", "数据库数", querySingleValue(jt,
                "SELECT count(*) FROM sys.databases WHERE state = 0"), "");
        addMetric(metrics, "version", "数据库版本", querySingleValue(jt, "SELECT @@VERSION"), "");
        addMetric(metrics, "uptime", "启动时间", querySingleValue(jt,
                "SELECT CONVERT(varchar(30), sqlserver_start_time, 126) FROM sys.dm_os_sys_info"), "");
    }

    private void collectOracleStatus(JdbcTemplate jt, List<ServerStatusVO.MetricItem> metrics) {
        addMetric(metrics, "active_connections", "活动会话", querySingleValue(jt,
                "SELECT COUNT(*) FROM v$session WHERE type <> 'BACKGROUND' AND status = 'ACTIVE'"), "");
        addMetric(metrics, "total_connections", "总会话数", querySingleValue(jt,
                "SELECT COUNT(*) FROM v$session WHERE type <> 'BACKGROUND'"), "");
        addMetric(metrics, "max_connections", "最大会话数", querySingleValue(jt,
                "SELECT value FROM v$parameter WHERE name = 'sessions'"), "");
        addMetric(metrics, "processes", "最大进程数", querySingleValue(jt,
                "SELECT value FROM v$parameter WHERE name = 'processes'"), "");
        addMetric(metrics, "sga_max_size", "SGA 上限", querySingleValue(jt,
                "SELECT value FROM v$parameter WHERE name = 'sga_max_size'"), "");
        addMetric(metrics, "version", "数据库版本", querySingleValue(jt, "SELECT banner FROM v$version WHERE ROWNUM = 1"), "");
        addMetric(metrics, "uptime", "启动时间", querySingleValue(jt,
                "SELECT TO_CHAR(startup_time, 'YYYY-MM-DD\"T\"HH24:MI:SS') FROM v$instance"), "");
    }

    private void collectGenericStatus(JdbcTemplate jt, String dbType, List<ServerStatusVO.MetricItem> metrics) {
        try {
            addMetric(metrics, "version", "数据库版本", querySingleValue(jt, "SELECT VERSION()"), "");
        } catch (Exception ignored) {}
        addMetric(metrics, "db_type", "类型", dbType, "");
    }

    // --- Helpers ---
    private List<ProcessListItem> queryProcessList(JdbcTemplate jt, String sql) {
        return jt.execute((Connection conn) -> {
            List<ProcessListItem> items = new ArrayList<>();
            try (var stmt = conn.createStatement();
                 var rs = stmt.executeQuery(sql)) {
                while (rs.next()) {
                    ProcessListItem item = new ProcessListItem();
                    item.setId(rs.getString(1));
                    item.setUser(rs.getString(2));
                    item.setHost(rs.getString(3));
                    item.setDb(rs.getString(4));
                    item.setCommand(rs.getString(5));
                    item.setTime(rs.getString(6));
                    item.setState(rs.getString(7));
                    item.setInfo(truncate(rs.getString(8), 500));
                    items.add(item);
                }
            }
            return items;
        });
    }

    private Map<String, String> queryKeyValue(JdbcTemplate jt, String sql) {
        return jt.execute((Connection conn) -> {
            Map<String, String> result = new LinkedHashMap<>();
            try (var stmt = conn.createStatement();
                 var rs = stmt.executeQuery(sql)) {
                while (rs.next()) {
                    result.put(rs.getString(1), rs.getString(2));
                }
            }
            return result;
        });
    }

    private String querySingleValue(JdbcTemplate jt, String sql) {
        try {
            return jt.execute((Connection conn) -> {
                try (var stmt = conn.createStatement();
                     var rs = stmt.executeQuery(sql)) {
                    return rs.next() ? rs.getString(1) : "?";
                }
            });
        } catch (Exception e) {
            return "?";
        }
    }

    private boolean isPermissionDenied(Throwable error) {
        for (Throwable current = error; current != null; current = current.getCause()) {
            if (current instanceof SQLException sqlException && "42501".equals(sqlException.getSQLState())) {
                return true;
            }
            String message = current.getMessage();
            if (message != null && message.toLowerCase(Locale.ROOT).contains("permission denied")) {
                return true;
            }
            if (message != null && message.toLowerCase(Locale.ROOT).contains("access denied")) {
                return true;
            }
            if (message != null && message.contains("ORA-01031")) {
                return true;
            }
        }
        return false;
    }

    private boolean isMissingPgStatsExtension(Throwable error) {
        for (Throwable current = error; current != null; current = current.getCause()) {
            if (current instanceof SQLException sqlException && "42P01".equals(sqlException.getSQLState())) {
                return true;
            }
            String message = current.getMessage();
            if (message == null) continue;
            String normalized = message.toLowerCase(Locale.ROOT);
            if (normalized.contains("pg_stat_statements")
                    && (normalized.contains("does not exist")
                    || normalized.contains("undefined table")
                    || normalized.contains("not installed"))) {
                return true;
            }
        }
        return false;
    }

    private String rootMessage(Throwable error) {
        Throwable root = error;
        while (root.getCause() != null) root = root.getCause();
        return root.getMessage() == null ? root.getClass().getSimpleName() : root.getMessage();
    }

    private DataSource getDataSource(Long id) {
        DataSource ds = dataSourceMapper.selectById(id);
        if (ds == null) throw new BusinessException("数据源不存在: " + id);
        return ds;
    }

    private JdbcTemplate getJdbcTemplate(DataSource ds) throws SQLException {
        DataSource copy = new DataSource();
        org.springframework.beans.BeanUtils.copyProperties(ds, copy);
        copy.setPassword(passwordCrypto.decryptIfPresent(ds.getPassword()));
        return DynamicDataSource.getJdbcTemplate(copy);
    }

    private void addMetric(List<ServerStatusVO.MetricItem> metrics, String key, String label, String value, String unit) {
        ServerStatusVO.MetricItem item = new ServerStatusVO.MetricItem();
        item.setKey(key);
        item.setLabel(label);
        item.setValue(value != null ? value : "?");
        item.setUnit(unit);
        metrics.add(item);
    }

    private boolean isMySQLFamily(String dbType) {
        return Set.of("MYSQL", "MARIADB", "TIDB", "OCEANBASE", "DORIS", "STARROCKS", "GBASE8A",
                "PERCONA", "MATRIXONE", "GREPTIMEDB", "AURORA_MYSQL").contains(dbType);
    }

    /**
     * 家族分派用枚举规范码比对：持久化的 dbType 可能是显示名
     * （如 "Percona Server for MySQL"），直接 toUpperCase 会错过家族集合。
     * 未注册类型回退原大写值，由调用处按不支持类型报错。
     */
    private String canonicalDbType(DataSource ds) {
        try {
            return DbTypeEnum.fromName(ds.getDbType()).name();
        } catch (IllegalArgumentException unknownType) {
            return ds.getDbType().toUpperCase();
        }
    }

    private boolean isPGFamily(String dbType) {
        return Set.of("POSTGRESQL", "OPENGAUSS", "GAUSSDB", "COCKROACHDB", "KINGBASE", "KINGBASE_ES",
                "TIMESCALEDB", "EDB", "NEON", "SUPABASE", "RISINGWAVE", "MATERIALIZE", "CRATEDB",
                "AURORA_POSTGRESQL").contains(dbType);
    }

    private boolean isSqlServer(String dbType) {
        return Set.of("SQLSERVER", "MSSQL", "AZURESQL", "AZURESYNAPSE", "BABELFISH")
                .contains(dbType.replace("_", "").replace("-", ""));
    }

    private boolean isSQLite(String dbType) {
        return "SQLITE".equals(dbType.replace("_", "").replace("-", ""));
    }

    /**
     * 只放 Oracle 与 OceanBase Oracle 模式。达梦（DM）虽然语法兼容 Oracle，
     * 但 v$ 视图列名有差异（如 V$SESSIONS），未实测前不并入，避免声明未验证的支持。
     */
    private boolean isOracleFamily(String dbType) {
        String normalized = dbType.replace("_", "").replace("-", "");
        return "ORACLE".equals(normalized) || "OCEANBASEORACLE".equals(normalized);
    }

    private String truncate(String s, int max) {
        return s == null ? null : (s.length() > max ? s.substring(0, max) + "…" : s);
    }

    private double parseDouble(String s) {
        try { return Double.parseDouble(s); } catch (Exception e) { return 0; }
    }

    private long parseLong(String s) {
        try { return Long.parseLong(s); } catch (Exception e) { return 0; }
    }

    private double calcHitRate(String requests, String reads) {
        double r = parseDouble(requests);
        double rd = parseDouble(reads);
        return r > 0 ? (1 - rd / r) * 100 : 100;
    }

    /**
     * 把累计计数(counter)换算成自启动以来的平均每秒速率。
     * counter/uptime 任一缺失或 uptime<=0 时返回 "?",避免显示误导性数字。
     */
    String perSecond(String counter, String uptimeSeconds) {
        if (counter == null || uptimeSeconds == null) return "?";
        double c = parseDouble(counter);
        double up = parseDouble(uptimeSeconds);
        if (up <= 0) return "?";
        return String.format("%.2f", c / up);
    }

    private String formatBytes(double bytes) {
        if (bytes < 1024) return String.format("%.0f B", bytes);
        if (bytes < 1024 * 1024) return String.format("%.1f KB", bytes / 1024);
        if (bytes < 1024 * 1024 * 1024) return String.format("%.1f MB", bytes / (1024 * 1024));
        return String.format("%.2f GB", bytes / (1024 * 1024 * 1024));
    }

    private String formatUptime(long seconds) {
        if (seconds < 60) return seconds + " 秒";
        if (seconds < 3600) return (seconds / 60) + " 分 " + (seconds % 60) + " 秒";
        if (seconds < 86400) return (seconds / 3600) + " 时 " + ((seconds % 3600) / 60) + " 分";
        return (seconds / 86400) + " 天 " + ((seconds % 86400) / 3600) + " 时";
    }
}
