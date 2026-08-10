package com.magicsqlai.service.impl;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Phase 0B — SQL 脚本切分特征矩阵（护栏测试，只 pin 当前行为，不改生产代码）。
 *
 * <p>目的：在 Phase 3 把 {@code SqlExecutorServiceImpl.splitStatements} 抽成独立
 * {@code SqlScriptSplitter} 并补齐缺口之前，把当前逐字节切分器的真实行为固定下来。
 * 这样 Phase 3 的每一处行为变化都会体现为一个明确的 red→green 测试 diff。
 *
 * <p>覆盖：分号切分、引号/反引号/dollar-quote 状态、MySQL DELIMITER、存储过程整体保留。
 * 已知缺口（{@code [已知缺口 → Phase 3 修复]}）：行注释/块注释里的分号会误切、
 * SQL Server {@code GO} 与 Oracle {@code /} 不被识别为分隔符。这些当前行为被显式 pin，
 * Phase 3 修复时对应断言会翻转。
 */
class SqlStatementSplitterPhase0BMatrixTest {

    private final SqlExecutorServiceImpl splitter = new SqlExecutorServiceImpl(null, null, null, null, null);

    @SuppressWarnings("unchecked")
    private List<String> split(String dbType, String sql) {
        try {
            Method m = SqlExecutorServiceImpl.class.getDeclaredMethod("splitStatements", String.class, String.class);
            m.setAccessible(true);
            return (List<String>) m.invoke(splitter, dbType, sql);
        } catch (ReflectiveOperationException e) {
            throw new RuntimeException(e);
        }
    }

    @Nested
    @DisplayName("基础分号切分")
    class BasicSemicolon {
        @Test
        void twoSimpleStatements() {
            List<String> out = split("MYSQL", "SELECT 1; SELECT 2;");
            assertEquals(List.of("SELECT 1", "SELECT 2"), out);
        }

        @Test
        void trailingSemicolonOptional() {
            assertEquals(List.of("SELECT 1"), split("MYSQL", "SELECT 1"));
            assertEquals(List.of("SELECT 1"), split("MYSQL", "SELECT 1;"));
        }

        @Test
        void emptyAndWhitespaceSegmentsDropped() {
            assertEquals(List.of("SELECT 1", "SELECT 2"), split("MYSQL", "SELECT 1;;;  ; SELECT 2;"));
        }

        @Test
        void emptyInputReturnsEmptyList() {
            assertTrue(split("MYSQL", "").isEmpty());
            assertTrue(split("MYSQL", "   \n  ").isEmpty());
            assertTrue(split("MYSQL", null).isEmpty());
        }

        @Test
        void crlfNormalizedToLf() {
            List<String> out = split("MYSQL", "SELECT 1;\r\nSELECT 2;");
            assertEquals(2, out.size());
            assertFalse(out.get(0).contains("\r"));
        }
    }

    @Nested
    @DisplayName("引号内分号不切分")
    class QuoteStates {
        @Test
        void semicolonInsideSingleQuote() {
            assertEquals(List.of("SELECT ';'"), split("MYSQL", "SELECT ';'"));
        }

        @Test
        void semicolonInsideDoubleQuote() {
            assertEquals(List.of("SELECT \"a;b\""), split("MYSQL", "SELECT \"a;b\""));
        }

        @Test
        void semicolonInsideBacktick() {
            assertEquals(List.of("SELECT `a;b`"), split("MYSQL", "SELECT `a;b`"));
        }

        @Test
        void mixedQuotedAndRealSeparator() {
            List<String> out = split("MYSQL", "INSERT INTO t VALUES (';'); SELECT 2");
            assertEquals(List.of("INSERT INTO t VALUES (';')", "SELECT 2"), out);
        }
    }

    @Nested
    @DisplayName("PostgreSQL dollar-quote")
    class DollarQuote {
        @Test
        void semicolonInsideDollarBodyNotSplit() {
            String sql = "CREATE FUNCTION f() RETURNS void AS $$ BEGIN PERFORM 1; PERFORM 2; END; $$ LANGUAGE plpgsql";
            List<String> out = split("POSTGRESQL", sql);
            assertEquals(1, out.size(), "dollar-quote 体内分号不应切分");
        }

        @Test
        void taggedDollarQuote() {
            String sql = "SELECT $tag$ a; b; c $tag$";
            List<String> out = split("POSTGRESQL", sql);
            assertEquals(1, out.size());
        }
    }

    @Nested
    @DisplayName("MySQL DELIMITER 指令")
    class MySqlDelimiter {
        @Test
        void customDelimiterProcedure() {
            String sql = "DELIMITER $$\n"
                    + "CREATE PROCEDURE p() BEGIN SELECT 1; SELECT 2; END$$\n"
                    + "DELIMITER ;";
            List<String> out = split("MYSQL", sql);
            assertEquals(1, out.size(), "自定义分隔符下过程体内分号不应切分");
            assertTrue(out.get(0).contains("CREATE PROCEDURE"));
        }

        @Test
        void delimiterAppliesToMariaDbTidb() {
            String sql = "DELIMITER //\nCREATE PROCEDURE p() BEGIN SELECT 1; END//\nDELIMITER ;";
            assertEquals(1, split("MARIADB", sql).size());
            assertEquals(1, split("TIDB", sql).size());
        }
    }

    @Nested
    @DisplayName("存储过程整体保留（非 DELIMITER 脚本）")
    class RoutineHeader {
        @Test
        void createProcedureWithBeginKeptWhole() {
            String sql = "CREATE PROCEDURE p() BEGIN SELECT 1; SELECT 2; END";
            List<String> out = split("MYSQL", sql);
            assertEquals(1, out.size(), "含 BEGIN 的 CREATE PROCEDURE 应整体保留");
        }

        @Test
        void postgresRoutineNotKeptWholeByHeaderRule() {
            // Postgres 系走 dollar-quote 而非 ROUTINE_HEADER 整体保留；无 dollar-quote 时按分号切。
            String sql = "CREATE FUNCTION f() RETURNS void AS 'BEGIN; END' LANGUAGE plpgsql";
            List<String> out = split("POSTGRESQL", sql);
            // 单引号体内分号被引号状态保护，仍是 1 条。
            assertEquals(1, out.size());
        }
    }

    @Nested
    @DisplayName("[Phase 3 已修复] 注释 / GO / Oracle 斜杠")
    class Phase3Fixed {
        @Test
        void lineCommentSemicolonNoLongerSplits() {
            // Phase 3：行注释状态机识别 --，注释内分号不再误切 → 1 条。
            List<String> out = split("MYSQL", "SELECT 1 -- a; b\n");
            assertEquals(1, out.size(), "[Phase 3 已修复] 行注释内分号不再误切");
        }

        @Test
        void blockCommentSemicolonNoLongerSplits() {
            // Phase 3：块注释状态机识别 /* */，注释内分号不再误切 → 1 条。
            List<String> out = split("MYSQL", "SELECT 1 /* a; b */");
            assertEquals(1, out.size(), "[Phase 3 已修复] 块注释内分号不再误切");
        }

        @Test
        void sqlServerGoNowRecognized() {
            // Phase 3：SQL Server GO 批处理分隔符被识别 → 2 条。
            String sql = "SELECT 1\nGO\nSELECT 2";
            List<String> out = split("SQLSERVER", sql);
            assertEquals(2, out.size(), "[Phase 3 已修复] GO 现作为批处理分隔符");
        }

        @Test
        void oracleSlashNowRecognized() {
            // Phase 3：Oracle "/" 终止符 + PL/SQL 块内分号不切分 → 块整体 + 后续语句 = 2 条。
            String sql = "BEGIN NULL; END;\n/\nSELECT 1 FROM dual";
            List<String> out = split("ORACLE", sql);
            assertEquals(List.of("BEGIN NULL; END;", "SELECT 1 FROM dual"), out,
                    "[Phase 3 已修复] Oracle / 终止 PL/SQL 块，块内分号不切分");
        }
    }
}
