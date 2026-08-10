package com.magicsqlai.service.analyzer;

import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 验证 SQL Server 存储过程模板的切分行为：带 GO 和不带 GO 的区别。
 *
 * <p>背景：前端模板（WorkbenchView.vue 8929 行）生成的 SQL Server 存储过程末尾有 {@code GO}，
 * 真库探测发现不带 GO 可成功创建，带 GO 却报 {@code Incorrect syntax near 'GO'}。
 * 本测试验证 splitter 的切分结果，确认是否是 GO 处理的问题。</p>
 */
class SqlScriptSplitterSqlServerProcedureTest {

    private final SqlScriptSplitter splitter = new SqlScriptSplitter();

    @Test
    void sqlServerProcedureWithGo_shouldSplitIntoOneStatementWithoutGo() {
        String template = "CREATE PROCEDURE dbo.procprobe_test\n" +
                "AS\n" +
                "BEGIN\n" +
                "  SELECT 'hello' AS msg;\n" +
                "END;\n" +
                "GO\n";
        List<String> statements = splitter.split("SQLSERVER", template);

        // 期望：GO 被识别为批分隔符，切出一条不含 GO 的语句
        assertThat(statements).as("GO 应被识别为批分隔符").hasSize(1);
        String stmt = statements.get(0);
        assertThat(stmt).as("输出应包含完整的 CREATE PROCEDURE").contains("AS").contains("BEGIN").contains("SELECT");
        assertThat(stmt.trim()).as("GO 应被剥离").doesNotContain("GO");
    }

    @Test
    void sqlServerProcedureWithoutGo_shouldReturnOneStatement() {
        String template = "CREATE PROCEDURE dbo.procprobe_test\n" +
                "AS\n" +
                "BEGIN\n" +
                "  SELECT 'hello' AS msg;\n" +
                "END;";
        List<String> statements = splitter.split("SQLSERVER", template);

        assertThat(statements).hasSize(1);
        assertThat(statements.get(0)).contains("CREATE PROCEDURE");
    }

    @Test
    void sqlServerProcedureWithGoFollowedByAnotherStatement_shouldSplitIntoTwo() {
        String script = "CREATE PROCEDURE dbo.proc1\n" +
                "AS\n" +
                "BEGIN\n" +
                "  SELECT 1;\n" +
                "END;\n" +
                "GO\n" +
                "SELECT 'after GO' AS test;";
        List<String> statements = splitter.split("SQLSERVER", script);

        // GO 应该切出两条语句
        assertThat(statements).hasSize(2);
        assertThat(statements.get(0)).contains("CREATE PROCEDURE");
        assertThat(statements.get(0).trim()).doesNotContain("GO");
        assertThat(statements.get(1)).contains("SELECT 'after GO'");
    }

    @Test
    void sqlServerProcedureWithTrailingGoAndWhitespace_shouldStripGoAndWhitespace() {
        String template = "CREATE PROCEDURE dbo.test\n" +
                "AS\n" +
                "BEGIN\n" +
                "  SELECT 1;\n" +
                "END;\n" +
                "GO\n" +
                "  \n"; // 尾部空白
        List<String> statements = splitter.split("SQLSERVER", template);

        assertThat(statements).hasSize(1);
        assertThat(statements.get(0).trim()).doesNotContain("GO");
    }
}
