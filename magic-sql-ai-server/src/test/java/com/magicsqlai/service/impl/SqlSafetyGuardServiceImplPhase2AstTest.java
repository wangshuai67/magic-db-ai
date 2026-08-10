package com.magicsqlai.service.impl;

import com.magicsqlai.config.SqlSafetyConfig;
import com.magicsqlai.service.analyzer.DruidSqlAnalyzer;
import com.magicsqlai.vo.SqlSafetyCheckVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Phase 2 — Druid AST 主路径验收测试。
 * <p>
 * 验证 AST 路径修复的问题：
 * <ul>
 *   <li>字符串字面量 / 注释中的危险关键词不再误报</li>
 *   <li>多语句取最高风险</li>
 *   <li>BACKUP/RESTORE/SHUTDOWN/KILL/FLUSH 仍判 HIGH（scanner 兜底）</li>
 *   <li>dbType == null 时降级到 scanner 兜底，行为与旧版一致</li>
 * </ul>
 */
@DisplayName("Phase 2 — Druid AST 主路径")
class SqlSafetyGuardServiceImplPhase2AstTest {

    private SqlSafetyGuardServiceImpl guard;
    private SqlSafetyConfig config;

    @BeforeEach
    void setUp() {
        config = new SqlSafetyConfig();
        config.setGuardEnabled(true);
        config.setReadOnlyDefault(true);
        guard = new SqlSafetyGuardServiceImpl(config, new DruidSqlAnalyzer());
    }

    @Nested
    @DisplayName("字符串/注释中的危险关键词不误报")
    class StringAndCommentNoFalsePositive {

        @Test
        @DisplayName("字符串字面量中的 DROP 不误报（MySQL）")
        void stringLiteral_drop_mysql() {
            SqlSafetyCheckVO r = guard.inspect("SELECT 'DROP TABLE users' AS description", "MYSQL");
            assertTrue(r.isSafe(), "字符串字面量中的 DROP 不应误报");
            assertEquals("LOW", r.getRiskLevel());
        }

        @Test
        @DisplayName("字符串字面量中的 TRUNCATE 不升级为 HIGH（PostgreSQL）")
        void stringLiteral_truncate_pg() {
            // INSERT 本身是写语句，只读模式下按 MEDIUM 拦截；关键是字符串内的 TRUNCATE
            // 不能把它误升为 HIGH 危险语句。
            SqlSafetyCheckVO r = guard.inspect("INSERT INTO logs (msg) VALUES ('TRUNCATE happened')", "POSTGRESQL");
            assertEquals("MEDIUM", r.getRiskLevel(), "字符串字面量中的 TRUNCATE 不应升级为 HIGH");
        }

        @Test
        @DisplayName("行注释中的 DROP 不误报")
        void lineComment_drop() {
            SqlSafetyCheckVO r = guard.inspect("SELECT * FROM users -- DROP TABLE users", "MYSQL");
            assertTrue(r.isSafe());
            assertEquals("LOW", r.getRiskLevel());
        }

        @Test
        @DisplayName("块注释中的 GRANT 不误报")
        void blockComment_grant() {
            SqlSafetyCheckVO r = guard.inspect("SELECT 1 /* GRANT ALL PRIVILEGES */", "MYSQL");
            assertTrue(r.isSafe());
            assertEquals("LOW", r.getRiskLevel());
        }

        @Test
        @DisplayName("标识符中的危险词不误报")
        void identifier_dangerous() {
            SqlSafetyCheckVO r = guard.inspect("SELECT dropColumn, truncateFlag FROM metadata", "MYSQL");
            assertTrue(r.isSafe());
            assertEquals("LOW", r.getRiskLevel());
        }
    }

    @Nested
    @DisplayName("真实危险语句仍被拦截")
    class RealDangerousStillBlocked {

        @Test
        @DisplayName("真实 DROP TABLE 仍判 HIGH")
        void realDrop_high() {
            SqlSafetyCheckVO r = guard.inspect("DROP TABLE users", "MYSQL");
            assertFalse(r.isSafe());
            assertEquals("HIGH", r.getRiskLevel());
        }

        @Test
        @DisplayName("真实 TRUNCATE 仍判 HIGH")
        void realTruncate_high() {
            SqlSafetyCheckVO r = guard.inspect("TRUNCATE TABLE logs", "MYSQL");
            assertFalse(r.isSafe());
            assertEquals("HIGH", r.getRiskLevel());
        }

        @Test
        @DisplayName("真实 GRANT 仍判 HIGH")
        void realGrant_high() {
            SqlSafetyCheckVO r = guard.inspect("GRANT SELECT ON db.* TO 'user'@'%'", "MYSQL");
            assertFalse(r.isSafe());
            assertEquals("HIGH", r.getRiskLevel());
        }

        @Test
        @DisplayName("真实 CALL 仍判 HIGH")
        void realCall_high() {
            SqlSafetyCheckVO r = guard.inspect("CALL dangerous_proc()", "MYSQL");
            assertFalse(r.isSafe());
            assertEquals("HIGH", r.getRiskLevel());
        }
    }

    @Nested
    @DisplayName("多语句取最高风险")
    class MultiStatementMaxRisk {

        @Test
        @DisplayName("SELECT + INSERT 取 MEDIUM")
        void selectAndInsert_medium() {
            SqlSafetyCheckVO r = guard.inspect("SELECT 1; INSERT INTO t VALUES (1)", "MYSQL");
            assertFalse(r.isSafe()); // 只读模式下写语句被拦截
            assertEquals("MEDIUM", r.getRiskLevel());
        }

        @Test
        @DisplayName("SELECT + DROP 取 HIGH")
        void selectAndDrop_high() {
            SqlSafetyCheckVO r = guard.inspect("SELECT 1; DROP TABLE t", "MYSQL");
            assertFalse(r.isSafe());
            assertEquals("HIGH", r.getRiskLevel());
        }

        @Test
        @DisplayName("INSERT + UPDATE + DELETE 取 MEDIUM")
        void multiWrite_medium() {
            SqlSafetyCheckVO r = guard.inspect("INSERT INTO t VALUES (1); UPDATE t SET x=1; DELETE FROM t WHERE id=1", "MYSQL");
            assertFalse(r.isSafe());
            assertEquals("MEDIUM", r.getRiskLevel());
        }
    }

    @Nested
    @DisplayName("Scanner 兜底：未建模的高危关键词")
    class ScannerFallbackForUnmodeled {

        @Test
        @DisplayName("BACKUP 仍判 HIGH（scanner 兜底）")
        void backup_high() {
            SqlSafetyCheckVO r = guard.inspect("BACKUP DATABASE mydb", "MYSQL");
            assertFalse(r.isSafe());
            assertEquals("HIGH", r.getRiskLevel());
            assertTrue(r.getReason().contains("BACKUP"));
        }

        @Test
        @DisplayName("RESTORE 仍判 HIGH（scanner 兜底）")
        void restore_high() {
            SqlSafetyCheckVO r = guard.inspect("RESTORE DATABASE mydb", "MYSQL");
            assertFalse(r.isSafe());
            assertEquals("HIGH", r.getRiskLevel());
        }

        @Test
        @DisplayName("SHUTDOWN 仍判 HIGH（scanner 兜底）")
        void shutdown_high() {
            SqlSafetyCheckVO r = guard.inspect("SHUTDOWN", "MYSQL");
            assertFalse(r.isSafe());
            assertEquals("HIGH", r.getRiskLevel());
        }

        @Test
        @DisplayName("KILL 仍判 HIGH（scanner 兜底）")
        void kill_high() {
            SqlSafetyCheckVO r = guard.inspect("KILL 123", "MYSQL");
            assertFalse(r.isSafe());
            assertEquals("HIGH", r.getRiskLevel());
        }

        @Test
        @DisplayName("FLUSH 仍判 HIGH（scanner 兜底）")
        void flush_high() {
            SqlSafetyCheckVO r = guard.inspect("FLUSH TABLES", "MYSQL");
            assertFalse(r.isSafe());
            assertEquals("HIGH", r.getRiskLevel());
        }
    }

    @Nested
    @DisplayName("dbType == null 时降级到 scanner 兜底")
    class NullDbTypeFallback {

        @Test
        @DisplayName("dbType == null 时，真实 DROP 仍判 HIGH")
        void nullDbType_realDrop_high() {
            SqlSafetyCheckVO r = guard.inspect("DROP TABLE users", null);
            assertFalse(r.isSafe());
            assertEquals("HIGH", r.getRiskLevel());
        }

        @Test
        @DisplayName("dbType == null 时，字符串中的 DROP 仍误报（无 AST）")
        void nullDbType_stringDrop_falsePositive() {
            SqlSafetyCheckVO r = guard.inspect("SELECT 'DROP TABLE users'", null);
            assertFalse(r.isSafe(), "无 dbType 时降级到 scanner，字符串中的 DROP 会误报");
            assertEquals("HIGH", r.getRiskLevel());
        }

        @Test
        @DisplayName("dbType == null 时，只读语句正常放行")
        void nullDbType_select_safe() {
            SqlSafetyCheckVO r = guard.inspect("SELECT * FROM users", null);
            assertTrue(r.isSafe());
            assertEquals("LOW", r.getRiskLevel());
        }
    }

    @Nested
    @DisplayName("Druid 解析失败时降级到 scanner")
    class ParseFailureFallback {

        @Test
        @DisplayName("语法错误 SQL 降级到 scanner，危险关键词仍拦截")
        void syntaxError_dangerousKeyword_blocked() {
            SqlSafetyCheckVO r = guard.inspect("SELECTT * FROMM users; DROP TABLE t", "MYSQL");
            assertFalse(r.isSafe(), "即使 Druid 解析失败，scanner 兜底仍拦截 DROP");
            assertEquals("HIGH", r.getRiskLevel());
        }

        @Test
        @DisplayName("语法错误 SQL，无危险关键词按 scanner 逻辑放行")
        void syntaxError_noDanger_fallback() {
            SqlSafetyCheckVO r = guard.inspect("SELECTT * FROMM users", "MYSQL");
            // Scanner 会认为是 SELECT 开头（虽然语法错误），仍判 readOnly=true
            assertTrue(r.isSafe());
        }
    }

    @Nested
    @DisplayName("inspect(String) 旧重载行为不变")
    class LegacyOverloadBackwardCompat {

        @Test
        @DisplayName("inspect(sql) 等价于 inspect(sql, null)")
        void legacyOverload_equivalentToNull() {
            SqlSafetyCheckVO r1 = guard.inspect("SELECT * FROM users");
            SqlSafetyCheckVO r2 = guard.inspect("SELECT * FROM users", null);
            assertEquals(r1.isSafe(), r2.isSafe());
            assertEquals(r1.getRiskLevel(), r2.getRiskLevel());
        }

        @Test
        @DisplayName("inspect(sql) 对危险关键词仍拦截")
        void legacyOverload_dangerousKeyword_blocked() {
            SqlSafetyCheckVO r = guard.inspect("DROP TABLE users");
            assertFalse(r.isSafe());
            assertEquals("HIGH", r.getRiskLevel());
        }
    }
}
