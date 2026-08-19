package com.magicsqlai.service.analyzer;

import com.alibaba.druid.DbType;
import com.alibaba.druid.sql.SQLUtils;
import com.alibaba.druid.sql.ast.SQLStatement;
import com.alibaba.druid.sql.ast.statement.*;
import com.alibaba.druid.sql.visitor.SchemaStatVisitor;
import com.alibaba.druid.stat.TableStat;
import com.magicsqlai.enums.DbTypeEnum;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;

import java.util.*;
import java.util.stream.Collectors;

/**
 * Druid SQL 解析器 — 无状态组件，封装 Druid AST 能力。
 * <p>
 * 提供三个核心能力：
 * <ul>
 *   <li>parse(sql, dbType) — 解析 SQL 为 AST 语句列表（失败返回空结果）</li>
 *   <li>classify(statements) — 分类语句类型（供 Safety 服务映射风险等级）</li>
 *   <li>extractTables(statements) — 提取物理表集合（供 Metadata/AI 用）</li>
 * </ul>
 * <p>
 * 无 Spring 业务依赖，纯封装 Druid SQLUtils + SchemaStatVisitor。
 */
@Slf4j
@Component
public class DruidSqlAnalyzer {

    /**
     * 语句类型（供 Safety 服务映射风险等级）。
     */
    public enum StatementKind {
        SELECT,      // 只读查询
        INSERT,      // 插入
        UPDATE,      // 更新
        DELETE,      // 删除
        MERGE,       // 合并（UPSERT）
        REPLACE,     // MySQL REPLACE
        TRUNCATE,    // 清空表
        DROP,        // 删除对象（表/视图/索引/数据库等）
        CREATE,      // 创建对象
        ALTER,       // 修改对象
        GRANT,       // 授权
        REVOKE,      // 撤权
        CALL,        // 存储过程/函数调用
        EXPLAIN,     // 执行计划
        SHOW,        // 查看元数据/状态
        SET,         // 设置变量/会话参数
        USE,         // 切换数据库
        OTHER,       // 其他（含未识别）
        UNKNOWN      // 解析失败
    }

    /**
     * 解析结果（成功/失败信号）。
     */
    public static class ParseResult {
        private final boolean success;
        private final List<SQLStatement> statements;
        private final String errorMessage;

        private ParseResult(boolean success, List<SQLStatement> statements, String errorMessage) {
            this.success = success;
            this.statements = statements != null ? statements : Collections.emptyList();
            this.errorMessage = errorMessage;
        }

        public static ParseResult success(List<SQLStatement> statements) {
            return new ParseResult(true, statements, null);
        }

        public static ParseResult failure(String errorMessage) {
            return new ParseResult(false, Collections.emptyList(), errorMessage);
        }

        public boolean isSuccess() {
            return success;
        }

        public List<SQLStatement> getStatements() {
            return statements;
        }

        public String getErrorMessage() {
            return errorMessage;
        }
    }

    /**
     * 解析 SQL 为 AST 语句列表。
     *
     * @param sql    SQL 文本（支持单语句或多语句脚本）
     * @param dbType 数据库类型（enum name 或 displayName，如 "MYSQL" / "MySQL"）
     * @return 解析结果（成功返回语句列表，失败返回空列表 + 错误信息）
     */
    public ParseResult parse(String sql, String dbType) {
        if (sql == null || sql.isBlank()) {
            return ParseResult.failure("SQL is blank");
        }

        DbType druidDbType = mapDbType(dbType);
        try {
            List<SQLStatement> statements = SQLUtils.parseStatements(sql, druidDbType);
            return ParseResult.success(statements != null ? statements : Collections.emptyList());
        } catch (Exception | StackOverflowError e) {
            // 解析失败（语法错误、不支持的方言特性、病态输入等）
            log.debug("Druid parse failed for dbType={}: {}", dbType, e.getMessage());
            return ParseResult.failure(e.getClass().getSimpleName() + ": " + e.getMessage());
        }
    }

    /**
     * 分类语句类型（返回每个语句的 StatementKind）。
     * <p>
     * Safety 服务根据 kind 映射风险等级：
     * <ul>
     *   <li>DROP/TRUNCATE/GRANT/REVOKE/CALL → HIGH</li>
     *   <li>SELECT/SHOW/EXPLAIN/USE/SET → LOW</li>
     *   <li>INSERT/UPDATE/DELETE/MERGE → MEDIUM（写操作）</li>
     *   <li>CREATE/ALTER → MEDIUM（DDL）</li>
     *   <li>OTHER → MEDIUM（放行 + 人工确认）</li>
     * </ul>
     *
     * @param statements 已解析的语句列表
     * @return 对应的 StatementKind 列表
     */
    public List<StatementKind> classify(List<SQLStatement> statements) {
        if (statements == null || statements.isEmpty()) {
            return Collections.emptyList();
        }

        return statements.stream()
                .map(this::classifySingle)
                .collect(Collectors.toList());
    }

    private StatementKind classifySingle(SQLStatement stmt) {
        if (stmt instanceof SQLSelectStatement) {
            return StatementKind.SELECT;
        }
        if (stmt instanceof SQLInsertStatement) {
            return StatementKind.INSERT;
        }
        if (stmt instanceof SQLUpdateStatement) {
            return StatementKind.UPDATE;
        }
        if (stmt instanceof SQLDeleteStatement) {
            return StatementKind.DELETE;
        }
        if (stmt instanceof SQLMergeStatement) {
            return StatementKind.MERGE;
        }
        if (stmt instanceof SQLReplaceStatement) {
            return StatementKind.REPLACE;
        }
        if (stmt instanceof SQLTruncateStatement) {
            return StatementKind.TRUNCATE;
        }
        if (stmt instanceof SQLDropTableStatement || stmt instanceof SQLDropViewStatement
                || stmt instanceof SQLDropIndexStatement || stmt instanceof SQLDropDatabaseStatement
                || stmt instanceof SQLDropSequenceStatement || stmt instanceof SQLDropFunctionStatement
                || stmt instanceof SQLDropProcedureStatement || stmt instanceof SQLDropTriggerStatement) {
            return StatementKind.DROP;
        }
        if (stmt instanceof SQLCreateTableStatement || stmt instanceof SQLCreateViewStatement
                || stmt instanceof SQLCreateIndexStatement || stmt instanceof SQLCreateDatabaseStatement
                || stmt instanceof SQLCreateSequenceStatement || stmt instanceof SQLCreateFunctionStatement
                || stmt instanceof SQLCreateProcedureStatement || stmt instanceof SQLCreateTriggerStatement) {
            return StatementKind.CREATE;
        }
        if (stmt instanceof SQLAlterTableStatement || stmt instanceof SQLAlterViewStatement
                || stmt instanceof SQLAlterDatabaseStatement || stmt instanceof SQLAlterFunctionStatement
                || stmt instanceof SQLAlterProcedureStatement) {
            return StatementKind.ALTER;
        }
        if (stmt instanceof SQLGrantStatement) {
            return StatementKind.GRANT;
        }
        if (stmt instanceof SQLRevokeStatement) {
            return StatementKind.REVOKE;
        }
        if (stmt instanceof SQLCallStatement) {
            return StatementKind.CALL;
        }
        if (stmt instanceof SQLExplainStatement) {
            return StatementKind.EXPLAIN;
        }
        if (stmt instanceof SQLShowStatement) {
            return StatementKind.SHOW;
        }
        if (stmt instanceof SQLSetStatement) {
            return StatementKind.SET;
        }
        if (stmt instanceof SQLUseStatement) {
            return StatementKind.USE;
        }

        // 未匹配的语句（含 BEGIN/COMMIT/ROLLBACK/SAVEPOINT 等事务控制、其他 DDL/DCL/工具语句）
        return StatementKind.OTHER;
    }

    /**
     * 提取物理表集合（过滤 CTE/派生表，返回实际需要权限/元数据的表名）。
     * <p>
     * 用于 Metadata/AI 构建 Schema Context（只需物理表列信息）。
     *
     * @param statements 已解析的语句列表
     * @return 物理表名集合（小写，去重）
     */
    public Set<String> extractTables(List<SQLStatement> statements) {
        if (statements == null || statements.isEmpty()) {
            return Collections.emptySet();
        }

        Set<String> tables = new LinkedHashSet<>();
        for (SQLStatement stmt : statements) {
            SchemaStatVisitor visitor = new SchemaStatVisitor();
            stmt.accept(visitor);

            // getTables() 返回 Map<TableStat.Name, TableStat>
            // TableStat.Name.getName() 包含 schema.table 或 table（取决于 SQL 是否显式指定）
            // 过滤方式：Druid 对 CTE 会生成表项但不标记为物理表，实际使用时取 keySet 即可
            // 进一步过滤：如果 Name 本身就代表 CTE（Druid 1.2.22 对 CTE 的支持有限，部分会混入），
            // 暂不额外过滤，由业务层（Metadata 缓存）容错（查询不存在的表返回空列表）
            for (TableStat.Name name : visitor.getTables().keySet()) {
                String tableName = name.getName();
                if (tableName != null && !tableName.isBlank()) {
                    // 统一小写（与前端补全逻辑一致）
                    tables.add(tableName.toLowerCase(Locale.ROOT));
                }
            }
        }

        return tables;
    }

    /**
     * 映射 dbType 字符串到 Druid DbType（支持 enum name 或 displayName）。
     * <p>
     * 步骤：
     * <ol>
     *   <li>通过 DbTypeEnum.fromName() 解析（兼容 enum name / displayName）</li>
     *   <li>映射到 Druid DbType 常量（family-based）</li>
     *   <li>未识别的类型返回 DbType.other（Druid 会尝试通用解析）</li>
     * </ol>
     *
     * @param dbType 数据库类型字符串（如 "MYSQL" / "MySQL" / "PostgreSQL"）
     * @return Druid DbType 枚举值
     */
    private DbType mapDbType(String dbType) {
        if (dbType == null || dbType.isBlank()) {
            return DbType.other;
        }

        try {
            DbTypeEnum dbEnum = DbTypeEnum.fromName(dbType);
            return switch (dbEnum) {
                case MYSQL, MARIADB, TIDB, DORIS, STARROCKS, OCEANBASE,
                        SELECTDB, GOLDENDB, TDSQL, POLARDB, GREATSQL, MANTICORE,
                        SINGLESTORE, PERCONA, MATRIXONE, GREPTIMEDB, AURORA_MYSQL -> DbType.mysql;
                case POSTGRESQL, OPENGAUSS, GAUSSDB, SUNDB, COCKROACHDB, REDSHIFT,
                        CLOUDBERRY, KWDB, YUGABYTEDB, ALLOYDB, HIGHGO, VASTBASE,
                        TIMESCALEDB, EDB, NEON, SUPABASE, RISINGWAVE, MATERIALIZE, CRATEDB,
                        AURORA_POSTGRESQL -> DbType.postgresql;
                case ORACLE, OCEANBASE_ORACLE, ORACLE_AUTONOMOUS -> DbType.oracle;
                // Sybase ASE runs T-SQL over jTDS; Druid has no dedicated ASE dialect.
                case SQLSERVER, SYBASE, AZURE_SQL, AZURE_SYNAPSE, BABELFISH -> DbType.sqlserver;
                case SQLITE -> DbType.sqlite;
                case H2 -> DbType.h2;
                case CLICKHOUSE, BYCONITY -> DbType.clickhouse;
                case HIVE, SPARK, KYUUBI -> DbType.hive;
                case PRESTO, TRINO, STARBURST, APACHE_KYLIN -> DbType.presto;
                case DM -> DbType.dm;
                case KINGBASE, KINGBASE_ES -> DbType.kingbase;
                case INFORMIX -> DbType.informix;
                default -> DbType.other; // 包含 NoSQL (MONGODB_NATIVE/REDIS/KAFKA)、DUCKDB、TDENGINE、XUGUDB、BIGQUERY、ELASTICSEARCH 等（Druid 支持有限或无专用 DbType）
            };
        } catch (IllegalArgumentException e) {
            // 未识别的 dbType，返回 other（Druid 会尝试通用 SQL 解析）
            log.debug("Unmapped dbType '{}', using DbType.other", dbType);
            return DbType.other;
        }
    }
}
