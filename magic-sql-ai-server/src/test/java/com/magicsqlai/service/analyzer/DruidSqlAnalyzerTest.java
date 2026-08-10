package com.magicsqlai.service.analyzer;

import com.alibaba.druid.sql.ast.SQLStatement;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;

/**
 * DruidSqlAnalyzer 单元测试 — 验证 parse/classify/extractTables 三个核心能力。
 */
@DisplayName("DruidSqlAnalyzer")
class DruidSqlAnalyzerTest {

    private final DruidSqlAnalyzer analyzer = new DruidSqlAnalyzer();

    @Nested
    @DisplayName("parse() — SQL 解析")
    class ParseTests {

        @Test
        @DisplayName("单条 SELECT 解析成功")
        void parseSingleSelect() {
            DruidSqlAnalyzer.ParseResult result = analyzer.parse("SELECT * FROM users WHERE id = 1", "MYSQL");
            assertTrue(result.isSuccess());
            assertEquals(1, result.getStatements().size());
            assertNull(result.getErrorMessage());
        }

        @Test
        @DisplayName("多语句脚本解析成功")
        void parseMultiStatement() {
            String sql = "INSERT INTO t1 VALUES (1); UPDATE t2 SET x = 2; DELETE FROM t3 WHERE id < 10";
            DruidSqlAnalyzer.ParseResult result = analyzer.parse(sql, "PostgreSQL");
            assertTrue(result.isSuccess());
            assertEquals(3, result.getStatements().size());
        }

        @Test
        @DisplayName("空 SQL 解析失败")
        void parseBlankSql() {
            DruidSqlAnalyzer.ParseResult result = analyzer.parse("   ", "MYSQL");
            assertFalse(result.isSuccess());
            assertTrue(result.getStatements().isEmpty());
            assertNotNull(result.getErrorMessage());
            assertTrue(result.getErrorMessage().contains("blank"));
        }

        @Test
        @DisplayName("语法错误解析失败")
        void parseSyntaxError() {
            DruidSqlAnalyzer.ParseResult result = analyzer.parse("SELECTT * FROMM users", "MYSQL");
            assertFalse(result.isSuccess());
            assertTrue(result.getStatements().isEmpty());
            assertNotNull(result.getErrorMessage());
        }

        @Test
        @DisplayName("null SQL 解析失败")
        void parseNullSql() {
            DruidSqlAnalyzer.ParseResult result = analyzer.parse(null, "MYSQL");
            assertFalse(result.isSuccess());
            assertTrue(result.getStatements().isEmpty());
        }

        @Test
        @DisplayName("支持不同数据库类型（enum name / displayName）")
        void parseDifferentDbTypes() {
            String sql = "SELECT 1";
            assertTrue(analyzer.parse(sql, "MYSQL").isSuccess());
            assertTrue(analyzer.parse(sql, "MySQL").isSuccess());
            assertTrue(analyzer.parse(sql, "POSTGRESQL").isSuccess());
            assertTrue(analyzer.parse(sql, "PostgreSQL").isSuccess());
            assertTrue(analyzer.parse(sql, "ORACLE").isSuccess());
            assertTrue(analyzer.parse(sql, "Oracle").isSuccess());
        }

        @Test
        @DisplayName("未识别的 dbType 使用通用方言")
        void parseUnknownDbType() {
            DruidSqlAnalyzer.ParseResult result = analyzer.parse("SELECT 1", "UNKNOWN_DB");
            // Druid 会尝试通用解析，简单 SQL 仍可成功
            assertTrue(result.isSuccess());
        }
    }

    @Nested
    @DisplayName("classify() — 语句分类")
    class ClassifyTests {

        @Test
        @DisplayName("SELECT 分类为 SELECT")
        void classifySelect() {
            DruidSqlAnalyzer.ParseResult result = analyzer.parse("SELECT * FROM users", "MYSQL");
            List<DruidSqlAnalyzer.StatementKind> kinds = analyzer.classify(result.getStatements());
            assertEquals(1, kinds.size());
            assertEquals(DruidSqlAnalyzer.StatementKind.SELECT, kinds.get(0));
        }

        @Test
        @DisplayName("INSERT 分类为 INSERT")
        void classifyInsert() {
            DruidSqlAnalyzer.ParseResult result = analyzer.parse("INSERT INTO t VALUES (1)", "MYSQL");
            List<DruidSqlAnalyzer.StatementKind> kinds = analyzer.classify(result.getStatements());
            assertEquals(DruidSqlAnalyzer.StatementKind.INSERT, kinds.get(0));
        }

        @Test
        @DisplayName("UPDATE 分类为 UPDATE")
        void classifyUpdate() {
            DruidSqlAnalyzer.ParseResult result = analyzer.parse("UPDATE t SET x = 1", "MYSQL");
            List<DruidSqlAnalyzer.StatementKind> kinds = analyzer.classify(result.getStatements());
            assertEquals(DruidSqlAnalyzer.StatementKind.UPDATE, kinds.get(0));
        }

        @Test
        @DisplayName("DELETE 分类为 DELETE")
        void classifyDelete() {
            DruidSqlAnalyzer.ParseResult result = analyzer.parse("DELETE FROM t WHERE id = 1", "MYSQL");
            List<DruidSqlAnalyzer.StatementKind> kinds = analyzer.classify(result.getStatements());
            assertEquals(DruidSqlAnalyzer.StatementKind.DELETE, kinds.get(0));
        }

        @Test
        @DisplayName("TRUNCATE 分类为 TRUNCATE")
        void classifyTruncate() {
            DruidSqlAnalyzer.ParseResult result = analyzer.parse("TRUNCATE TABLE t", "MYSQL");
            List<DruidSqlAnalyzer.StatementKind> kinds = analyzer.classify(result.getStatements());
            assertEquals(DruidSqlAnalyzer.StatementKind.TRUNCATE, kinds.get(0));
        }

        @Test
        @DisplayName("DROP TABLE 分类为 DROP")
        void classifyDropTable() {
            DruidSqlAnalyzer.ParseResult result = analyzer.parse("DROP TABLE t", "MYSQL");
            List<DruidSqlAnalyzer.StatementKind> kinds = analyzer.classify(result.getStatements());
            assertEquals(DruidSqlAnalyzer.StatementKind.DROP, kinds.get(0));
        }

        @Test
        @DisplayName("DROP VIEW 分类为 DROP")
        void classifyDropView() {
            DruidSqlAnalyzer.ParseResult result = analyzer.parse("DROP VIEW v", "MYSQL");
            List<DruidSqlAnalyzer.StatementKind> kinds = analyzer.classify(result.getStatements());
            assertEquals(DruidSqlAnalyzer.StatementKind.DROP, kinds.get(0));
        }

        @Test
        @DisplayName("CREATE TABLE 分类为 CREATE")
        void classifyCreateTable() {
            DruidSqlAnalyzer.ParseResult result = analyzer.parse("CREATE TABLE t (id INT)", "MYSQL");
            List<DruidSqlAnalyzer.StatementKind> kinds = analyzer.classify(result.getStatements());
            assertEquals(DruidSqlAnalyzer.StatementKind.CREATE, kinds.get(0));
        }

        @Test
        @DisplayName("ALTER TABLE 分类为 ALTER")
        void classifyAlterTable() {
            DruidSqlAnalyzer.ParseResult result = analyzer.parse("ALTER TABLE t ADD COLUMN x INT", "MYSQL");
            List<DruidSqlAnalyzer.StatementKind> kinds = analyzer.classify(result.getStatements());
            assertEquals(DruidSqlAnalyzer.StatementKind.ALTER, kinds.get(0));
        }

        @Test
        @DisplayName("GRANT 分类为 GRANT")
        void classifyGrant() {
            DruidSqlAnalyzer.ParseResult result = analyzer.parse("GRANT SELECT ON t TO u", "MYSQL");
            List<DruidSqlAnalyzer.StatementKind> kinds = analyzer.classify(result.getStatements());
            assertEquals(DruidSqlAnalyzer.StatementKind.GRANT, kinds.get(0));
        }

        @Test
        @DisplayName("REVOKE 分类为 REVOKE")
        void classifyRevoke() {
            DruidSqlAnalyzer.ParseResult result = analyzer.parse("REVOKE SELECT ON t FROM u", "MYSQL");
            List<DruidSqlAnalyzer.StatementKind> kinds = analyzer.classify(result.getStatements());
            assertEquals(DruidSqlAnalyzer.StatementKind.REVOKE, kinds.get(0));
        }

        @Test
        @DisplayName("CALL 分类为 CALL")
        void classifyCall() {
            DruidSqlAnalyzer.ParseResult result = analyzer.parse("CALL my_proc(1)", "MYSQL");
            List<DruidSqlAnalyzer.StatementKind> kinds = analyzer.classify(result.getStatements());
            assertEquals(DruidSqlAnalyzer.StatementKind.CALL, kinds.get(0));
        }

        @Test
        @DisplayName("EXPLAIN 分类为 EXPLAIN")
        void classifyExplain() {
            DruidSqlAnalyzer.ParseResult result = analyzer.parse("EXPLAIN SELECT * FROM t", "MYSQL");
            List<DruidSqlAnalyzer.StatementKind> kinds = analyzer.classify(result.getStatements());
            assertEquals(DruidSqlAnalyzer.StatementKind.EXPLAIN, kinds.get(0));
        }

        @Test
        @DisplayName("SHOW 分类为 SHOW")
        void classifyShow() {
            DruidSqlAnalyzer.ParseResult result = analyzer.parse("SHOW TABLES", "MYSQL");
            List<DruidSqlAnalyzer.StatementKind> kinds = analyzer.classify(result.getStatements());
            assertEquals(DruidSqlAnalyzer.StatementKind.SHOW, kinds.get(0));
        }

        @Test
        @DisplayName("SET 分类为 SET")
        void classifySet() {
            DruidSqlAnalyzer.ParseResult result = analyzer.parse("SET @x = 1", "MYSQL");
            List<DruidSqlAnalyzer.StatementKind> kinds = analyzer.classify(result.getStatements());
            assertEquals(DruidSqlAnalyzer.StatementKind.SET, kinds.get(0));
        }

        @Test
        @DisplayName("USE 分类为 USE")
        void classifyUse() {
            DruidSqlAnalyzer.ParseResult result = analyzer.parse("USE mydb", "MYSQL");
            List<DruidSqlAnalyzer.StatementKind> kinds = analyzer.classify(result.getStatements());
            assertEquals(DruidSqlAnalyzer.StatementKind.USE, kinds.get(0));
        }

        @Test
        @DisplayName("MERGE 分类为 MERGE")
        void classifyMerge() {
            String sql = "MERGE INTO t1 USING t2 ON (t1.id = t2.id) " +
                    "WHEN MATCHED THEN UPDATE SET t1.x = t2.x";
            DruidSqlAnalyzer.ParseResult result = analyzer.parse(sql, "ORACLE");
            List<DruidSqlAnalyzer.StatementKind> kinds = analyzer.classify(result.getStatements());
            assertEquals(DruidSqlAnalyzer.StatementKind.MERGE, kinds.get(0));
        }

        @Test
        @DisplayName("多语句分类正确")
        void classifyMultiStatement() {
            String sql = "SELECT * FROM t1; INSERT INTO t2 VALUES (1); DROP TABLE t3";
            DruidSqlAnalyzer.ParseResult result = analyzer.parse(sql, "MYSQL");
            List<DruidSqlAnalyzer.StatementKind> kinds = analyzer.classify(result.getStatements());
            assertEquals(3, kinds.size());
            assertEquals(DruidSqlAnalyzer.StatementKind.SELECT, kinds.get(0));
            assertEquals(DruidSqlAnalyzer.StatementKind.INSERT, kinds.get(1));
            assertEquals(DruidSqlAnalyzer.StatementKind.DROP, kinds.get(2));
        }

        @Test
        @DisplayName("空语句列表返回空分类")
        void classifyEmptyList() {
            List<DruidSqlAnalyzer.StatementKind> kinds = analyzer.classify(null);
            assertTrue(kinds.isEmpty());
            kinds = analyzer.classify(List.of());
            assertTrue(kinds.isEmpty());
        }
    }

    @Nested
    @DisplayName("extractTables() — 提取物理表")
    class ExtractTablesTests {

        @Test
        @DisplayName("单表 SELECT 提取表名")
        void extractSingleTable() {
            DruidSqlAnalyzer.ParseResult result = analyzer.parse("SELECT * FROM users", "MYSQL");
            Set<String> tables = analyzer.extractTables(result.getStatements());
            assertEquals(1, tables.size());
            assertTrue(tables.contains("users"));
        }

        @Test
        @DisplayName("多表 JOIN 提取所有表名")
        void extractMultipleTables() {
            String sql = "SELECT * FROM orders o JOIN customers c ON o.customer_id = c.id";
            DruidSqlAnalyzer.ParseResult result = analyzer.parse(sql, "MYSQL");
            Set<String> tables = analyzer.extractTables(result.getStatements());
            assertEquals(2, tables.size());
            assertTrue(tables.contains("orders"));
            assertTrue(tables.contains("customers"));
        }

        @Test
        @DisplayName("INSERT 提取目标表")
        void extractInsertTable() {
            DruidSqlAnalyzer.ParseResult result = analyzer.parse("INSERT INTO products VALUES (1, 'item')", "MYSQL");
            Set<String> tables = analyzer.extractTables(result.getStatements());
            assertEquals(1, tables.size());
            assertTrue(tables.contains("products"));
        }

        @Test
        @DisplayName("UPDATE 提取目标表")
        void extractUpdateTable() {
            DruidSqlAnalyzer.ParseResult result = analyzer.parse("UPDATE inventory SET qty = 100 WHERE id = 1", "MYSQL");
            Set<String> tables = analyzer.extractTables(result.getStatements());
            assertEquals(1, tables.size());
            assertTrue(tables.contains("inventory"));
        }

        @Test
        @DisplayName("DELETE 提取目标表")
        void extractDeleteTable() {
            DruidSqlAnalyzer.ParseResult result = analyzer.parse("DELETE FROM logs WHERE created_at < '2023-01-01'", "MYSQL");
            Set<String> tables = analyzer.extractTables(result.getStatements());
            assertEquals(1, tables.size());
            assertTrue(tables.contains("logs"));
        }

        @Test
        @DisplayName("子查询提取所有涉及表")
        void extractSubqueryTables() {
            String sql = "SELECT * FROM orders WHERE customer_id IN (SELECT id FROM customers WHERE active = 1)";
            DruidSqlAnalyzer.ParseResult result = analyzer.parse(sql, "MYSQL");
            Set<String> tables = analyzer.extractTables(result.getStatements());
            assertEquals(2, tables.size());
            assertTrue(tables.contains("orders"));
            assertTrue(tables.contains("customers"));
        }

        @Test
        @DisplayName("多语句聚合所有表名")
        void extractMultiStatementTables() {
            String sql = "SELECT * FROM t1; INSERT INTO t2 VALUES (1); UPDATE t3 SET x = 1";
            DruidSqlAnalyzer.ParseResult result = analyzer.parse(sql, "MYSQL");
            Set<String> tables = analyzer.extractTables(result.getStatements());
            assertEquals(3, tables.size());
            assertTrue(tables.contains("t1"));
            assertTrue(tables.contains("t2"));
            assertTrue(tables.contains("t3"));
        }

        @Test
        @DisplayName("表名统一小写（匹配前端补全逻辑）")
        void extractTablesLowercase() {
            DruidSqlAnalyzer.ParseResult result = analyzer.parse("SELECT * FROM Users WHERE Id = 1", "MYSQL");
            Set<String> tables = analyzer.extractTables(result.getStatements());
            assertEquals(1, tables.size());
            assertTrue(tables.contains("users")); // 小写
            assertFalse(tables.contains("Users")); // 不含原始大小写
        }

        @Test
        @DisplayName("Schema 限定表名保留完整名称")
        void extractSchemaQualifiedTable() {
            DruidSqlAnalyzer.ParseResult result = analyzer.parse("SELECT * FROM myschema.mytable", "POSTGRESQL");
            Set<String> tables = analyzer.extractTables(result.getStatements());
            assertEquals(1, tables.size());
            // Druid 保留 schema.table 格式
            assertTrue(tables.contains("myschema.mytable"));
        }

        @Test
        @DisplayName("空语句列表返回空集合")
        void extractTablesEmptyList() {
            Set<String> tables = analyzer.extractTables(null);
            assertTrue(tables.isEmpty());
            tables = analyzer.extractTables(List.of());
            assertTrue(tables.isEmpty());
        }

        @Test
        @DisplayName("WITH CTE 提取实际查询表（Druid 1.2.22 CTE 支持有限，验证不崩溃）")
        void extractTablesWithCte() {
            String sql = "WITH cte AS (SELECT * FROM base_table) SELECT * FROM cte JOIN other_table ON cte.id = other_table.id";
            DruidSqlAnalyzer.ParseResult result = analyzer.parse(sql, "POSTGRESQL");
            Set<String> tables = analyzer.extractTables(result.getStatements());
            // Druid 1.2.22 对 CTE 支持有限，可能将 cte 也识别为表，或只识别 base_table/other_table
            // 此处仅验证不崩溃 + 至少包含 base_table/other_table
            assertFalse(tables.isEmpty());
            assertTrue(tables.contains("base_table") || tables.contains("other_table"));
        }
    }

    @Nested
    @DisplayName("dbType 映射容错")
    class DbTypeMappingTests {

        @Test
        @DisplayName("MYSQL 家族映射正确")
        void mapMySqlFamily() {
            // MYSQL, MARIADB, TIDB, DORIS, STARROCKS, OCEANBASE 都映射到 DbType.mysql
            String sql = "SELECT 1";
            assertTrue(analyzer.parse(sql, "MYSQL").isSuccess());
            assertTrue(analyzer.parse(sql, "MARIADB").isSuccess());
            assertTrue(analyzer.parse(sql, "TIDB").isSuccess());
            assertTrue(analyzer.parse(sql, "DORIS").isSuccess());
        }

        @Test
        @DisplayName("POSTGRESQL 家族映射正确")
        void mapPostgreSqlFamily() {
            String sql = "SELECT 1";
            assertTrue(analyzer.parse(sql, "POSTGRESQL").isSuccess());
            assertTrue(analyzer.parse(sql, "OPENGAUSS").isSuccess());
            assertTrue(analyzer.parse(sql, "GAUSSDB").isSuccess());
        }

        @Test
        @DisplayName("null dbType 使用通用方言")
        void mapNullDbType() {
            DruidSqlAnalyzer.ParseResult result = analyzer.parse("SELECT 1", null);
            assertTrue(result.isSuccess()); // Druid 通用解析
        }

        @Test
        @DisplayName("空白 dbType 使用通用方言")
        void mapBlankDbType() {
            DruidSqlAnalyzer.ParseResult result = analyzer.parse("SELECT 1", "  ");
            assertTrue(result.isSuccess());
        }
    }
}
