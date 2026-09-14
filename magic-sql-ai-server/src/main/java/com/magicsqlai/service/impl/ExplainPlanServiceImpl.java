package com.magicsqlai.service.impl;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.common.DbContextSwitcher;
import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.dto.SqlExecuteDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.ExplainPlanService;
import com.magicsqlai.service.SqlExecutionRegistries;
import com.magicsqlai.service.SqlExecutionRegistry;
import com.magicsqlai.vo.ExplainPlanVO;
import com.magicsqlai.vo.ExplainPlanVO.PlanNode;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Pattern;

@Service
public class ExplainPlanServiceImpl implements ExplainPlanService {

    private static final int DEFAULT_QUERY_TIMEOUT_SECS = 30;
    private static final String SQL_TRIVIA =
            "(?:(?:\\s+)|(?:--[^\\n]*(?:\\n|$))|(?:/\\*[\\s\\S]*?\\*/))*";
    private static final Pattern LEADING_COMMENTS =
            Pattern.compile("^(\\s*(--[^\\n]*\\n|/\\*[\\s\\S]*?\\*/))*\\s*", Pattern.CASE_INSENSITIVE);
    private static final Pattern EXPLAIN_ANALYZE_HEAD = Pattern.compile(
            "^EXPLAIN\\b" + SQL_TRIVIA + "(?:ANALYZE\\b|\\([^)]*\\bANALYZE\\b[^)]*\\))",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern STATIC_EXPLAIN_PREFIX =
            Pattern.compile("^EXPLAIN\\b" + SQL_TRIVIA, Pattern.CASE_INSENSITIVE);

    private final DataSourceMapper dataSourceMapper;
    private final DataSourcePasswordCrypto passwordCrypto;
    private final SqlExecutionRegistry executionRegistry;
    private final ObjectMapper objectMapper = new ObjectMapper();

    @Autowired
    public ExplainPlanServiceImpl(DataSourceMapper dataSourceMapper,
                                  DataSourcePasswordCrypto passwordCrypto) {
        this(dataSourceMapper, passwordCrypto, SqlExecutionRegistries.shared());
    }

    ExplainPlanServiceImpl(DataSourceMapper dataSourceMapper,
                           DataSourcePasswordCrypto passwordCrypto,
                           SqlExecutionRegistry executionRegistry) {
        this.dataSourceMapper = dataSourceMapper;
        this.passwordCrypto = passwordCrypto;
        this.executionRegistry = executionRegistry;
    }

    @Override
    public ExplainPlanVO explain(SqlExecuteDTO dto) {
        String coreSql = normalizeStaticSql(dto.getSql());
        DataSource ds = dataSourceMapper.selectById(dto.getDataSourceId());
        if (ds == null) throw new BusinessException("数据源不存在");

        DataSource decrypted = withDecryptedPassword(ds);
        String targetDb = (dto.getDatabaseName() != null && !dto.getDatabaseName().isBlank())
                ? dto.getDatabaseName() : null;
        JdbcTemplate jdbc;
        try {
            jdbc = DynamicDataSource.getJdbcTemplate(decrypted, targetDb);
        } catch (SQLException e) {
            throw new BusinessException("获取数据源连接失败: " + e.getMessage());
        }

        String dbType = ds.getDbType().toUpperCase(Locale.ROOT);
        int queryTimeoutSecs = dto.getTimeoutSecs() != null && dto.getTimeoutSecs() > 0
                ? dto.getTimeoutSecs() : DEFAULT_QUERY_TIMEOUT_SECS;
        String executionId = dto.getExecutionId() == null || dto.getExecutionId().isBlank()
                ? "explain-" + UUID.randomUUID()
                : dto.getExecutionId().trim();
        SqlExecutionRegistry.Registration registration;
        try {
            registration = executionRegistry.register(executionId, dto.getDataSourceId(), targetDb);
        } catch (IllegalStateException e) {
            throw new BusinessException(409, "该执行标识正在使用中，请勿重复提交同一次执行");
        }

        try (registration) {
            return jdbc.execute((ConnectionCallback<ExplainPlanVO>) connection -> {
                ExplainSession session = new ExplainSession(connection, queryTimeoutSecs, registration);
                String contextSql = DbContextSwitcher.buildContextSwitchSql(
                        dbType, targetDb, dto.getSchemaName());
                if (contextSql != null) {
                    session.execute(contextSql);
                }

                // OCEANBASE_ORACLE uses Oracle driver — route to generic fallback
                if (dbType.contains("MYSQL") || dbType.contains("MARIADB") || dbType.contains("TIDB")
                        || dbType.contains("DORIS") || dbType.contains("STARROCKS")
                        || dbType.contains("PERCONA") || dbType.contains("MATRIXONE")
                        || dbType.contains("GREPTIMEDB")
                        || "OCEANBASE".equals(dbType)) {
                    return explainMySQL(session, coreSql);
                } else if (dbType.contains("POSTGRESQL") || dbType.contains("OPENGAUSS")
                        || dbType.contains("GAUSSDB") || dbType.contains("COCKROACHDB")
                        || dbType.contains("TIMESCALEDB") || dbType.equals("EDB")
                        || dbType.contains("NEON") || dbType.contains("SUPABASE")
                        || dbType.contains("RISINGWAVE") || dbType.contains("MATERIALIZE")
                        || dbType.contains("CRATEDB")) {
                    return explainPostgres(session, coreSql);
                } else if (dbType.contains("SQLITE") || dbType.contains("DUCKDB")) {
                    return explainSQLite(session, coreSql);
                } else if (dbType.contains("ORACLE") || dbType.contains("DM") || dbType.contains("KINGBASE")) {
                    return explainOracle(session, coreSql, dbType);
                } else if (dbType.contains("SQLSERVER") || dbType.contains("AZURE_SQL")
                        || dbType.contains("AZURE_SYNAPSE") || dbType.contains("BABELFISH")) {
                    return explainSqlServer(session, coreSql);
                } else if (dbType.contains("CLICKHOUSE") || dbType.contains("BYCONITY")) {
                    return explainClickHouse(session, coreSql);
                }
                return explainText(session, coreSql);
            });
        }
    }

    private String normalizeStaticSql(String sql) {
        if (sql == null || sql.isBlank()) {
            throw new BusinessException("SQL 为空");
        }
        String headProbe = LEADING_COMMENTS.matcher(sql.trim()).replaceFirst("");
        if (EXPLAIN_ANALYZE_HEAD.matcher(headProbe).find()) {
            throw new BusinessException("禁止 EXPLAIN ANALYZE：执行计划只能使用静态 EXPLAIN");
        }
        String coreSql = STATIC_EXPLAIN_PREFIX.matcher(headProbe).replaceFirst("").trim();
        if (coreSql.isBlank()) {
            throw new BusinessException("EXPLAIN 后缺少查询语句");
        }
        return coreSql.equals(headProbe.trim()) ? sql.trim() : coreSql;
    }

    // ── MySQL: EXPLAIN FORMAT=JSON ──────────────────────────────────────────

    private ExplainPlanVO explainMySQL(ExplainSession session, String sql) {
        ExplainPlanVO vo = new ExplainPlanVO();
        try {
            String json = session.queryForObject("EXPLAIN FORMAT=JSON " + sql, String.class);
            vo.setRawText(json);
            JsonNode root = objectMapper.readTree(json);
            JsonNode qBlock = root.path("query_block");
            AtomicInteger seq = new AtomicInteger(0);
            List<PlanNode> nodes = new ArrayList<>();
            PlanNode rootNode = parseMySQLBlock(qBlock, 0, seq, nodes);
            if (rootNode != null) nodes.add(0, rootNode);
            // flatten tree into depth-annotated list
            List<PlanNode> flat = new ArrayList<>();
            flattenTree(nodes, 0, flat);
            // if JSON structure was unrecognized (empty nodes), fall back to tabular
            if (flat.isEmpty() && json != null && !json.isBlank()) {
                return explainMySQLTabular(session, sql);
            }
            vo.setNodes(flat);
        } catch (Exception e) {
            // fallback to tabular EXPLAIN
            return explainMySQLTabular(session, sql);
        }
        return vo;
    }

    private PlanNode parseMySQLBlock(JsonNode block, int depth, AtomicInteger seq, List<PlanNode> siblings) {
        if (block == null || block.isMissingNode()) return null;

        // nested_loop
        if (block.has("nested_loop")) {
            PlanNode join = new PlanNode();
            join.setId("n" + seq.incrementAndGet());
            join.setOperation("NESTED LOOP JOIN");
            join.setDepth(depth);
            join.setChildren(new ArrayList<>());
            for (JsonNode item : block.get("nested_loop")) {
                PlanNode child = parseMySQLBlock(item.path("table"), depth + 1, seq, join.getChildren());
                if (child != null) join.getChildren().add(child);
            }
            return join;
        }

        // table node
        PlanNode node = new PlanNode();
        node.setId("n" + seq.incrementAndGet());
        node.setDepth(depth);
        node.setAttributes(new LinkedHashMap<>());
        node.setChildren(new ArrayList<>());

        node.setTable(block.path("table_name").asText(null));
        node.setType(block.path("access_type").asText(null));
        node.setOperation(resolveOperation(block.path("access_type").asText("")));

        JsonNode rowsExamined = block.path("rows_examined_per_scan");
        if (!rowsExamined.isMissingNode()) node.setRows(rowsExamined.asLong());

        JsonNode cost = block.path("cost_info").path("read_cost");
        if (!cost.isMissingNode()) {
            try { node.setCost(Double.parseDouble(cost.asText())); } catch (Exception ignored) {}
        }

        String extra = buildMySQLExtra(block);
        node.setExtra(extra);
        node.setWarn(isWarnNode(node.getType(), extra));

        // sub-queries
        if (block.has("attached_subqueries")) {
            for (JsonNode sub : block.get("attached_subqueries")) {
                PlanNode child = parseMySQLBlock(sub.path("query_block"), depth + 1, seq, node.getChildren());
                if (child != null) node.getChildren().add(child);
            }
        }
        return node;
    }

    private String buildMySQLExtra(JsonNode block) {
        List<String> parts = new ArrayList<>();
        if (block.path("using_filesort").asBoolean(false)) parts.add("Using filesort");
        if (block.path("using_temporary_table").asBoolean(false)) parts.add("Using temporary");
        if (block.path("using_index").asBoolean(false)) parts.add("Using index");
        JsonNode cond = block.path("attached_condition");
        if (!cond.isMissingNode()) parts.add("Using where");
        return String.join("; ", parts);
    }

    private ExplainPlanVO explainMySQLTabular(ExplainSession session, String sql) {
        ExplainPlanVO vo = new ExplainPlanVO();
        List<Map<String, Object>> rows = session.queryForList("EXPLAIN " + sql);
        StringBuilder sb = new StringBuilder();
        List<PlanNode> nodes = new ArrayList<>();
        int depth = 0;
        for (Map<String, Object> row : rows) {
            PlanNode node = new PlanNode();
            node.setId(String.valueOf(row.getOrDefault("id", depth)));
            node.setTable(String.valueOf(row.getOrDefault("table", "")));
            node.setType(String.valueOf(row.getOrDefault("type", "")));
            node.setOperation(resolveOperation(node.getType()));
            Object rowsVal = row.get("rows");
            if (rowsVal != null) node.setRows(Long.parseLong(rowsVal.toString()));
            node.setExtra(String.valueOf(row.getOrDefault("Extra", "")));
            node.setWarn(isWarnNode(node.getType(), node.getExtra()));
            node.setDepth(depth++);
            node.setChildren(new ArrayList<>());
            nodes.add(node);
            sb.append(row).append("\n");
        }
        vo.setNodes(nodes);
        vo.setRawText(sb.toString());
        return vo;
    }

    // ── PostgreSQL: static EXPLAIN (FORMAT JSON) ─────────────────────────────

    private ExplainPlanVO explainPostgres(ExplainSession session, String sql) {
        ExplainPlanVO vo = new ExplainPlanVO();
        try {
            List<Map<String, Object>> rows = session.queryForList("EXPLAIN (FORMAT JSON) " + sql);
            String json = String.valueOf(rows.get(0).values().iterator().next());
            vo.setRawText(json);
            JsonNode arr = objectMapper.readTree(json);
            JsonNode planRoot = arr.get(0).path("Plan");
            List<PlanNode> flat = new ArrayList<>();
            parsePgNode(planRoot, 0, flat);
            double maxCost = flat.stream().mapToDouble(n -> n.getCost() != null ? n.getCost() : 0).max().orElse(1);
            flat.forEach(n -> { if (n.getCost() != null && maxCost > 0) n.setPercent(n.getCost() / maxCost * 100); });
            vo.setNodes(flat);
        } catch (Exception e) {
            // Generic fallback is also plain EXPLAIN and never executes the query.
            return explainText(session, sql);
        }
        return vo;
    }

    private void parsePgNode(JsonNode plan, int depth, List<PlanNode> flat) {
        if (plan == null || plan.isMissingNode()) return;
        PlanNode node = new PlanNode();
        node.setId("n" + flat.size());
        node.setDepth(depth);
        node.setOperation(plan.path("Node Type").asText(""));
        node.setTable(plan.path("Relation Name").asText(null));
        node.setType(plan.path("Scan Direction").asText(null));
        node.setRows(plan.path("Plan Rows").asLong(0));
        node.setCost(plan.path("Total Cost").asDouble(0));

        List<String> extras = new ArrayList<>();
        if (plan.has("Filter")) extras.add("Filter: " + plan.get("Filter").asText());
        if (plan.has("Index Cond")) extras.add("Index Cond: " + plan.get("Index Cond").asText());
        if (plan.has("Hash Cond")) extras.add("Hash Cond: " + plan.get("Hash Cond").asText());
        node.setExtra(String.join("; ", extras));

        String op = node.getOperation().toLowerCase();
        node.setWarn(op.contains("seq scan") || op.contains("hash"));
        node.setChildren(new ArrayList<>());
        flat.add(node);

        if (plan.has("Plans")) {
            for (JsonNode child : plan.get("Plans")) {
                parsePgNode(child, depth + 1, flat);
            }
        }
    }

    // ── SQLite / DuckDB: EXPLAIN QUERY PLAN ────────────────────────────────

    private ExplainPlanVO explainSQLite(ExplainSession session, String sql) {
        ExplainPlanVO vo = new ExplainPlanVO();
        try {
            List<Map<String, Object>> rows = session.queryForList("EXPLAIN QUERY PLAN " + sql);
            StringBuilder sb = new StringBuilder();
            List<PlanNode> nodes = new ArrayList<>();
            for (Map<String, Object> row : rows) {
                PlanNode n = new PlanNode();
                n.setId(String.valueOf(row.getOrDefault("id", nodes.size())));
                int depth = 0;
                Object parentId = row.get("parent");
                if (parentId == null) parentId = row.get("parent_id");
                if (parentId != null) {
                    String pid = parentId.toString();
                    depth = (int) nodes.stream().filter(x -> pid.equals(x.getId())).count() + 1;
                }
                n.setDepth(depth);
                String detail = String.valueOf(row.getOrDefault("detail", row.getOrDefault("Detail", "")));
                n.setOperation(detail);
                n.setWarn(detail.toLowerCase().contains("scan") && !detail.toLowerCase().contains("index"));
                n.setChildren(new ArrayList<>());
                nodes.add(n);
                sb.append(detail).append("\n");
            }
            vo.setNodes(nodes);
            vo.setRawText(sb.toString());
        } catch (Exception e) {
            return explainText(session, sql);
        }
        return vo;
    }

    // ── Oracle / DM / KingBase: EXPLAIN PLAN FOR ─────────────────────────────

    private ExplainPlanVO explainOracle(ExplainSession session, String sql) {
        return explainOracle(session, sql, "ORACLE");
    }

    private ExplainPlanVO explainOracle(ExplainSession session, String sql, String dbType) {
        if (dbType.contains("DM")) {
            // DM8（V8 实测 <private-DM-host>:5237）：
            // - EXPLAIN PLAN FOR → errorCode=-2007 语法错误（不支持）
            // - 无 DBMS_XPLAN / PLAN_TABLE（所有 schema 查无此表）
            // - ET('...') 表函数 → 语法错误（需服务器 INI 开启，共享实例不可改）
            // - V$SQL_PLAN 需 DBA 权限，业务账号无权
            // EXPLAIN <sql> 语法可执行但不产出可读结果集（JDBC 返回 0 行）。
            // 结论：当前部署形态下 DM 无法提供执行计划，显式失败而非空数据假成功。
            throw new BusinessException("DM 当前部署不支持执行计划查询（ET 未开启且无 V$ 权限）");
        }
        ExplainPlanVO vo = new ExplainPlanVO();
        try {
            session.execute("EXPLAIN PLAN FOR " + sql);
            List<Map<String, Object>> rows = session.queryForList(
                    "SELECT plan_table_output FROM TABLE(DBMS_XPLAN.DISPLAY())");
            StringBuilder sb = new StringBuilder();
            List<PlanNode> nodes = new ArrayList<>();
            int i = 0;
            for (Map<String, Object> row : rows) {
                String line = String.valueOf(row.values().iterator().next());
                sb.append(line).append("\n");
                if (line.startsWith("|") && !line.contains("---")) {
                    PlanNode n = new PlanNode();
                    n.setId("n" + i);
                    n.setDepth(i++);
                    n.setOperation(line.replaceAll("\\|", "").trim());
                    n.setWarn(line.toUpperCase(Locale.ROOT).contains("TABLE ACCESS FULL"));
                    n.setChildren(new ArrayList<>());
                    nodes.add(n);
                }
            }
            vo.setRawText(sb.toString());
            vo.setNodes(nodes);
        } catch (Exception e) {
            // DM / KingBase may not support DBMS_XPLAN, fall back to generic EXPLAIN
            try {
                return explainText(session, sql);
            } catch (Exception e2) {
                throw new BusinessException("EXPLAIN 执行失败: " + e.getMessage());
            }
        }
        return vo;
    }

    // ── SQL Server: SET SHOWPLAN_TEXT ────────────────────────────────────────

    private ExplainPlanVO explainSqlServer(ExplainSession session, String sql) {
        try {
            return session.withStatement(statement -> {
                boolean showplanEnabled = false;
                try {
                    statement.execute("SET SHOWPLAN_TEXT ON");
                    showplanEnabled = true;
                    List<Map<String, Object>> rows = session.queryForList(statement, sql);
                    ExplainPlanVO vo = new ExplainPlanVO();
                    StringBuilder sb = new StringBuilder();
                    List<PlanNode> nodes = new ArrayList<>();
                    int i = 0;
                    for (Map<String, Object> row : rows) {
                        String line = String.valueOf(row.values().iterator().next());
                        sb.append(line).append("\n");
                        if (!line.isBlank()) {
                            int indent = line.length() - line.stripLeading().length();
                            PlanNode n = new PlanNode();
                            n.setId("n" + i++);
                            n.setDepth(indent / 2);
                            n.setOperation(line.strip());
                            String upper = line.toUpperCase(Locale.ROOT);
                            n.setWarn(upper.contains("TABLE SCAN") || upper.contains("CLUSTERED INDEX SCAN"));
                            n.setChildren(new ArrayList<>());
                            nodes.add(n);
                        }
                    }
                    vo.setRawText(sb.toString());
                    vo.setNodes(nodes);
                    return vo;
                } finally {
                    if (showplanEnabled) {
                        statement.execute("SET SHOWPLAN_TEXT OFF");
                    }
                }
            });
        } catch (Exception e) {
            throw new BusinessException("EXPLAIN 执行失败: " + e.getMessage());
        }
    }

    // ── ClickHouse: EXPLAIN PLAN ────────────────────────────────────────────

    private ExplainPlanVO explainClickHouse(ExplainSession session, String sql) {
        ExplainPlanVO vo = new ExplainPlanVO();
        try {
            List<Map<String, Object>> rows = session.queryForList("EXPLAIN PLAN " + sql);
            StringBuilder sb = new StringBuilder();
            List<PlanNode> nodes = new ArrayList<>();
            int i = 0;
            for (Map<String, Object> row : rows) {
                String line = String.valueOf(row.values().iterator().next());
                sb.append(line).append("\n");
                int indent = line.length() - line.stripLeading().length();
                PlanNode n = new PlanNode();
                n.setId("n" + i++);
                n.setDepth(indent / 2);
                n.setOperation(line.strip());
                n.setChildren(new ArrayList<>());
                nodes.add(n);
            }
            vo.setRawText(sb.toString());
            vo.setNodes(nodes);
        } catch (Exception e) {
            throw new BusinessException("EXPLAIN 执行失败: " + e.getMessage());
        }
        return vo;
    }

    // ── Generic text fallback ───────────────────────────────────────────────

    private ExplainPlanVO explainText(ExplainSession session, String sql) {
        ExplainPlanVO vo = new ExplainPlanVO();
        try {
            List<Map<String, Object>> rows = session.queryForList("EXPLAIN " + sql);
            StringBuilder sb = new StringBuilder();
            List<PlanNode> nodes = new ArrayList<>();
            int i = 0;
            for (Map<String, Object> row : rows) {
                sb.append(row.values().stream().map(v -> String.valueOf(v)).reduce("", (a, b) -> a + " " + b).trim()).append("\n");
                PlanNode n = new PlanNode();
                n.setId("n" + i);
                n.setDepth(i++);
                n.setOperation(String.valueOf(row.values().iterator().next()));
                n.setChildren(new ArrayList<>());
                nodes.add(n);
            }
            vo.setRawText(sb.toString());
            vo.setNodes(nodes);
        } catch (Exception e) {
            throw new BusinessException("EXPLAIN 执行失败: " + e.getMessage());
        }
        return vo;
    }

    /**
     * 一次 explain 的单连接会话。所有 Statement 都只设置本次 timeout，并在执行期间登记到取消注册表；
     * 不修改共享 JdbcTemplate 的 queryTimeout 字段。
     */
    private static final class ExplainSession {
        private final Connection connection;
        private final int queryTimeoutSecs;
        private final SqlExecutionRegistry.Registration registration;

        private ExplainSession(Connection connection, int queryTimeoutSecs,
                               SqlExecutionRegistry.Registration registration) {
            this.connection = connection;
            this.queryTimeoutSecs = queryTimeoutSecs;
            this.registration = registration;
        }

        private String queryForObject(String sql, Class<String> ignoredType) {
            return withStatement(statement -> {
                try (ResultSet resultSet = statement.executeQuery(sql)) {
                    if (!resultSet.next()) {
                        throw new SQLException("EXPLAIN 未返回结果");
                    }
                    Object value = resultSet.getObject(1);
                    return value == null ? null : String.valueOf(value);
                }
            });
        }

        private List<Map<String, Object>> queryForList(String sql) {
            return withStatement(statement -> queryForList(statement, sql));
        }

        private List<Map<String, Object>> queryForList(Statement statement, String sql) throws SQLException {
            try (ResultSet resultSet = statement.executeQuery(sql)) {
                ResultSetMetaData metadata = resultSet.getMetaData();
                int columnCount = metadata.getColumnCount();
                List<Map<String, Object>> rows = new ArrayList<>();
                while (resultSet.next()) {
                    Map<String, Object> row = new LinkedHashMap<>();
                    for (int column = 1; column <= columnCount; column++) {
                        String label = metadata.getColumnLabel(column);
                        if (label == null || label.isBlank()) {
                            label = metadata.getColumnName(column);
                        }
                        row.put(label, resultSet.getObject(column));
                    }
                    rows.add(row);
                }
                return rows;
            }
        }

        private void execute(String sql) {
            withStatement(statement -> {
                statement.execute(sql);
                return null;
            });
        }

        private <T> T withStatement(StatementOperation<T> operation) {
            try (Statement statement = connection.createStatement()) {
                statement.setQueryTimeout(queryTimeoutSecs);
                registration.attach(statement);
                try {
                    if (registration.isCancelRequested()) {
                        throw new SQLException("EXPLAIN 已取消");
                    }
                    return operation.apply(statement);
                } finally {
                    registration.detach();
                }
            } catch (SQLException e) {
                throw new ExplainJdbcException(e);
            }
        }
    }

    @FunctionalInterface
    private interface StatementOperation<T> {
        T apply(Statement statement) throws SQLException;
    }

    private static final class ExplainJdbcException extends RuntimeException {
        private ExplainJdbcException(SQLException cause) {
            super(cause.getMessage(), cause);
        }
    }

    // ── Helpers ─────────────────────────────────────────────────────────────

    private String resolveOperation(String accessType) {
        if (accessType == null) return "SCAN";
        return switch (accessType.toLowerCase()) {
            case "all" -> "FULL TABLE SCAN";
            case "index" -> "INDEX SCAN";
            case "range" -> "INDEX RANGE SCAN";
            case "ref", "eq_ref" -> "INDEX LOOKUP";
            case "const", "system" -> "CONST LOOKUP";
            default -> accessType.toUpperCase();
        };
    }

    private boolean isWarnNode(String type, String extra) {
        if (type == null) return false;
        String t = type.toLowerCase();
        return t.equals("all") || (extra != null && extra.contains("filesort"));
    }

    private void flattenTree(List<PlanNode> nodes, int depth, List<PlanNode> out) {
        for (PlanNode n : nodes) {
            n.setDepth(depth);
            out.add(n);
            if (n.getChildren() != null && !n.getChildren().isEmpty()) {
                flattenTree(n.getChildren(), depth + 1, out);
            }
        }
    }

    private DataSource withDecryptedPassword(DataSource ds) {
        DataSource copy = new DataSource();
        org.springframework.beans.BeanUtils.copyProperties(ds, copy);
        copy.setPassword(passwordCrypto.decryptIfPresent(ds.getPassword()));
        return copy;
    }
}
