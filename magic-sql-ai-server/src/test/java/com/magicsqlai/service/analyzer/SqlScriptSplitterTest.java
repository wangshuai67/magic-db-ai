package com.magicsqlai.service.analyzer;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Phase 3 — {@link SqlScriptSplitter} 单测。
 *
 * <p>覆盖：现有回归（分号/引号/dollar-quote/DELIMITER/存储过程整体）+ Phase 3 补齐的缺口
 * （行注释、块注释、转义、SQL Server {@code GO}、Oracle {@code /} 与 PL/SQL 块）。
 */
@DisplayName("Phase 3 — SqlScriptSplitter")
class SqlScriptSplitterTest {

    private final SqlScriptSplitter splitter = new SqlScriptSplitter();

    private List<String> split(String dbType, String sql) {
        return splitter.split(dbType, sql);
    }

    @Nested
    @DisplayName("现有行为回归（不得退化）")
    class ExistingBehaviorRegression {
        @Test
        void twoSimpleStatements() {
            assertEquals(List.of("SELECT 1", "SELECT 2"), split("MYSQL", "SELECT 1; SELECT 2;"));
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

        @Test
        void semicolonInsideQuotesNotSplit() {
            assertEquals(List.of("SELECT ';'"), split("MYSQL", "SELECT ';'"));
            assertEquals(List.of("SELECT \"a;b\""), split("MYSQL", "SELECT \"a;b\""));
            assertEquals(List.of("SELECT `a;b`"), split("MYSQL", "SELECT `a;b`"));
        }

        @Test
        void dollarQuoteBodyNotSplit() {
            String sql = "CREATE FUNCTION f() RETURNS void AS $$ BEGIN PERFORM 1; PERFORM 2; END; $$ LANGUAGE plpgsql";
            assertEquals(1, split("POSTGRESQL", sql).size());
        }

        @Test
        void mysqlDelimiterProcedureKeptWhole() {
            String sql = "DELIMITER $$\n"
                    + "CREATE PROCEDURE p() BEGIN SELECT 1; SELECT 2; END$$\n"
                    + "DELIMITER ;";
            List<String> out = split("MYSQL", sql);
            assertEquals(1, out.size());
            assertTrue(out.get(0).contains("CREATE PROCEDURE"));
        }

        @Test
        void mysqlRoutineHeaderKeptWhole() {
            assertEquals(1, split("MYSQL", "CREATE PROCEDURE p() BEGIN SELECT 1; SELECT 2; END").size());
        }
    }

    @Nested
    @DisplayName("Phase 3 新增：行注释 / 块注释")
    class CommentAware {
        @Test
        void lineCommentSemicolonNotSplit() {
            assertEquals(List.of("SELECT 1 -- a; b"), split("MYSQL", "SELECT 1 -- a; b\n"));
        }

        @Test
        void lineCommentThenRealStatement() {
            List<String> out = split("MYSQL", "SELECT 1; -- c1; c2\nSELECT 2");
            assertEquals(List.of("SELECT 1", "-- c1; c2\nSELECT 2"), out);
        }

        @Test
        void blockCommentSemicolonNotSplit() {
            assertEquals(List.of("SELECT 1 /* a; b */"), split("MYSQL", "SELECT 1 /* a; b */"));
        }

        @Test
        void multilineBlockCommentSemicolonNotSplit() {
            List<String> out = split("MYSQL", "SELECT 1 /* line1;\nline2; */; SELECT 2");
            assertEquals(2, out.size());
            assertTrue(out.get(0).contains("/* line1;\nline2; */"));
        }
    }

    @Nested
    @DisplayName("Phase 3 新增：引号转义")
    class QuoteEscape {
        @Test
        void backslashEscapedQuoteMysql() {
            // MySQL: '\'' 是一个含单引号的字符串，内部分号不切分
            List<String> out = split("MYSQL", "SELECT 'a\\';b'; SELECT 2");
            assertEquals(List.of("SELECT 'a\\';b'", "SELECT 2"), out);
        }

        @Test
        void doubledSingleQuoteEscape() {
            // 标准 SQL '' 双写转义，内部分号不切分
            List<String> out = split("POSTGRESQL", "SELECT 'it''s; ok'; SELECT 2");
            assertEquals(List.of("SELECT 'it''s; ok'", "SELECT 2"), out);
        }
    }

    @Nested
    @DisplayName("Phase 3 新增：SQL Server GO 批处理分隔符")
    class SqlServerGo {
        @Test
        void goSplitsBatches() {
            assertEquals(List.of("SELECT 1", "SELECT 2"), split("SQLSERVER", "SELECT 1\nGO\nSELECT 2"));
        }

        @Test
        void goCaseInsensitiveAndTrimmed() {
            assertEquals(2, split("SQLSERVER", "SELECT 1\n  go  \nSELECT 2").size());
        }

        @Test
        void goInsideStringNotSeparator() {
            assertEquals(1, split("SQLSERVER", "SELECT 'GO'").size());
        }

        @Test
        void goNotRecognizedForMysql() {
            // GO 不是 MySQL 分隔符，整段作为一条
            assertEquals(1, split("MYSQL", "SELECT 1\nGO\nSELECT 2").size());
        }
    }

    @Nested
    @DisplayName("Phase 3 新增：Oracle / 终止符与 PL/SQL 块")
    class OracleSlash {
        @Test
        void anonymousPlsqlBlockTerminatedBySlash() {
            List<String> out = split("ORACLE", "BEGIN NULL; END;\n/\nSELECT 1 FROM dual");
            assertEquals(List.of("BEGIN NULL; END;", "SELECT 1 FROM dual"), out);
        }

        @Test
        void createProcedureBlockTerminatedBySlash() {
            String sql = "CREATE OR REPLACE PROCEDURE p AS BEGIN NULL; END;\n/\nSELECT 2 FROM dual";
            List<String> out = split("ORACLE", sql);
            assertEquals(2, out.size());
            assertTrue(out.get(0).startsWith("CREATE OR REPLACE PROCEDURE"));
        }

        @Test
        void plainOracleStatementsStillSplitBySemicolon() {
            assertEquals(List.of("SELECT 1 FROM dual", "SELECT 2 FROM dual"),
                    split("ORACLE", "SELECT 1 FROM dual; SELECT 2 FROM dual"));
        }

        @Test
        void slashNotRecognizedForMysql() {
            // "/" 不是 MySQL 终止符
            List<String> out = split("MYSQL", "SELECT 1;\n/\nSELECT 2");
            assertTrue(out.stream().anyMatch(s -> s.contains("/")));
        }
    }
}
