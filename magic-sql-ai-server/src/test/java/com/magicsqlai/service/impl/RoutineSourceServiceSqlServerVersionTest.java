package com.magicsqlai.service.impl;

import com.magicsqlai.common.BusinessException;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.*;

/**
 * SQL Server CREATE OR ALTER 语法检测单元测试
 * 注意：版本检测逻辑需要真实数据库连接，本测试仅验证语法识别
 */
class RoutineSourceServiceSqlServerVersionTest {

    private final RoutineSourceServiceImpl service = new RoutineSourceServiceImpl(null, null, null);

    @Test
    void testCreate_shouldNotRequireVersionCheck() {
        // 普通 CREATE 语法不需要版本检查，应该正常通过语法验证
        String source = "CREATE PROCEDURE dbo.legacy AS BEGIN SELECT 'old'; END;";

        // prepareExecutableSql 会检查语法但不连接数据库（因为不是 CREATE OR ALTER）
        String result = service.prepareExecutableSql(source, "SQLSERVER", null, null);
        assertThat(result).contains("CREATE PROCEDURE");
        assertThat(result).doesNotContain("OR ALTER");
    }

    @Test
    void testAlter_shouldNotRequireVersionCheck() {
        // ALTER 语法也不需要版本检查
        String source = "ALTER PROCEDURE dbo.existing AS BEGIN SELECT 'modified'; END;";

        String result = service.prepareExecutableSql(source, "SQLSERVER", null, null);
        assertThat(result).contains("ALTER PROCEDURE");
        assertThat(result).doesNotContain("CREATE");
    }

    @Test
    void testCreateOrAlter_shouldTriggerVersionCheck() {
        // CREATE OR ALTER 会触发版本检查，但因为没有数据源会抛出异常
        String source = "CREATE OR ALTER PROCEDURE dbo.modern AS BEGIN SELECT 'new'; END;";

        // 由于依赖为 null，会在内部抛出 NullPointerException 或 BusinessException
        assertThatThrownBy(() -> service.prepareExecutableSql(source, "SQLSERVER", null, null))
            .isInstanceOf(Exception.class);
    }

    @Test
    void testInvalidSyntax_shouldFail() {
        // 无效的开头应该被拒绝
        String source = "SELECT * FROM sys.procedures;";

        assertThatThrownBy(() -> service.prepareExecutableSql(source, "SQLSERVER", null, null))
            .isInstanceOf(BusinessException.class)
            .hasMessageContaining("SQL Server 源码必须以 CREATE、CREATE OR ALTER 或 ALTER 开头");
    }

    @Test
    void testEmptySource_shouldFail() {
        assertThatThrownBy(() -> service.prepareExecutableSql("", "SQLSERVER", null, null))
            .isInstanceOf(BusinessException.class)
            .hasMessageContaining("源码不能为空");
    }

    @Test
    void testCreateOrAlterFunction_shouldTriggerVersionCheck() {
        String source = "CREATE OR ALTER FUNCTION dbo.calc() RETURNS INT AS BEGIN RETURN 0; END;";

        // 会触发版本检查并因依赖为 null 而失败
        assertThatThrownBy(() -> service.prepareExecutableSql(source, "SQLSERVER", null, null))
            .isInstanceOf(Exception.class);
    }

    @Test
    void testSplitBatchesWithGo() {
        // 验证 GO 批次切分仍然工作
        String source = "CREATE PROCEDURE dbo.p1 AS BEGIN SELECT 1; END;\nGO\nCREATE PROCEDURE dbo.p2 AS BEGIN SELECT 2; END;";

        var batches = service.splitSqlServerBatches(source);
        assertThat(batches).hasSize(2);
        assertThat(batches.get(0)).contains("p1");
        assertThat(batches.get(1)).contains("p2");
    }
}
