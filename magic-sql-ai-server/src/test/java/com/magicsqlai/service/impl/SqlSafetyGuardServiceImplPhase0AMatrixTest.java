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
 * Phase 0A — 安全分类回归矩阵。
 *
 * <p>目的：Phase 2 将用 Druid AST 重写安全判定逻辑。改前先把"当前真实行为"钉死成测试，
 * 使 Phase 2 的每一处行为变化都是显式的、可审计的，而不是悄悄的回归。
 *
 * <p>本类只覆盖 <b>安全语义分类</b>（DROP/CALL/CTE DML/高危关键词）。
 * 脚本切分特征（SQL Server {@code GO}、Oracle {@code /}、MySQL {@code DELIMITER}、
 * PG dollar-quote）属于 splitter 特征矩阵（Phase 0B），<b>不在本类</b>。
 *
 * <p>标注约定：
 * <ul>
 *   <li>{@code [已知误报 → Phase 2 修复]} —— 当前实现的局限，Phase 2 引入 AST 后应翻绿；
 *       钉死当前行为是为了让 Phase 2 的修复变成一次显式的、绿→变化的测试改动。</li>
 *   <li>{@code [必须保持]} —— 现有高危策略，Phase 2 无论如何不能丢。</li>
 * </ul>
 */
class SqlSafetyGuardServiceImplPhase0AMatrixTest {

    private SqlSafetyGuardServiceImpl guard;
    private SqlSafetyConfig config;

    @BeforeEach
    void setUp() {
        config = new SqlSafetyConfig();
        config.setGuardEnabled(true);
        config.setReadOnlyDefault(true);
        guard = new SqlSafetyGuardServiceImpl(config, new DruidSqlAnalyzer());
    }

    // ---------------------------------------------------------------------
    // 已知误报：字符串字面量 / 注释中的危险词（Phase 2 用 AST 修复后应翻绿）
    // ---------------------------------------------------------------------
    @Nested
    @DisplayName("[已知误报 → Phase 2 修复] 危险词出现在非关键字位置")
    class KnownFalsePositives {

        @Test
        @DisplayName("字符串字面量里的 DROP 当前被判 HIGH（Phase 2 应改为 SAFE）")
        void dropInStringLiteral_currentlyHigh() {
            SqlSafetyCheckVO r = guard.inspect("SELECT * FROM logs WHERE msg = 'DROP the mic'");
            assertFalse(r.isSafe(), "当前实现：字符串里的 DROP 也判高危");
            assertEquals("HIGH", r.getRiskLevel());
        }

        @Test
        @DisplayName("块注释里的 DROP TABLE 当前被判 HIGH（Phase 2 应改为 SAFE）")
        void dropInBlockComment_currentlyHigh() {
            SqlSafetyCheckVO r = guard.inspect("SELECT 1 /* DROP TABLE x */");
            assertFalse(r.isSafe(), "当前实现：尾部块注释未被剥离，注释里的 DROP 判高危");
            assertEquals("HIGH", r.getRiskLevel());
        }

        @Test
        @DisplayName("行注释里的 DROP TABLE 当前被判 HIGH（Phase 2 应改为 SAFE）")
        void dropInLineComment_currentlyHigh() {
            SqlSafetyCheckVO r = guard.inspect("SELECT 1 -- DROP TABLE x\n");
            assertFalse(r.isSafe(), "当前实现：尾部行注释未被剥离，注释里的 DROP 判高危");
            assertEquals("HIGH", r.getRiskLevel());
        }
    }

    // ---------------------------------------------------------------------
    // 确认不误报：危险词作为标识符的一部分（词边界正确）
    // ---------------------------------------------------------------------
    @Nested
    @DisplayName("危险词作为标识符前缀，不应误报")
    class IdentifierNotKeyword {

        @Test
        @DisplayName("SELECT drop_time FROM t → SAFE（drop_time 是列名，非 DROP 关键字）")
        void dropTimeIdentifier_safe() {
            SqlSafetyCheckVO r = guard.inspect("SELECT drop_time FROM t");
            assertTrue(r.isSafe());
            assertTrue(r.isReadOnly());
            assertEquals("LOW", r.getRiskLevel());
        }
    }

    // ---------------------------------------------------------------------
    // CTE：WITH 之后的顶层动词决定读写属性
    // ---------------------------------------------------------------------
    @Nested
    @DisplayName("CTE（WITH）语句按顶层动词分类")
    class CteClassification {

        @Test
        @DisplayName("WITH ... DELETE FROM t → 写操作，只读模式下 MEDIUM 拦截")
        void cteWithDelete_writeBlockedInReadOnly() {
            SqlSafetyCheckVO r = guard.inspect("WITH x AS (SELECT 1) DELETE FROM t WHERE id IN (SELECT id FROM x)");
            assertFalse(r.isSafe(), "CTE 后接 DELETE 属写操作，只读模式应拦截");
            assertFalse(r.isReadOnly());
            assertEquals("MEDIUM", r.getRiskLevel());
        }

        @Test
        @DisplayName("WITH ... UPDATE → 写操作，只读模式下 MEDIUM 拦截")
        void cteWithUpdate_writeBlockedInReadOnly() {
            SqlSafetyCheckVO r = guard.inspect("WITH x AS (SELECT 1 AS id) UPDATE t SET n = 1 WHERE id IN (SELECT id FROM x)");
            assertFalse(r.isSafe());
            assertFalse(r.isReadOnly());
            assertEquals("MEDIUM", r.getRiskLevel());
        }

        @Test
        @DisplayName("WITH ... SELECT → 只读，SAFE/LOW")
        void cteWithSelect_readOnlySafe() {
            SqlSafetyCheckVO r = guard.inspect("WITH x AS (SELECT 1) SELECT * FROM x");
            assertTrue(r.isSafe());
            assertTrue(r.isReadOnly());
            assertEquals("LOW", r.getRiskLevel());
        }
    }

    // ---------------------------------------------------------------------
    // 不透明调用：CALL / EXEC / EXECUTE 一律 HIGH（无法窥探内部）
    // ---------------------------------------------------------------------
    @Nested
    @DisplayName("[必须保持] 不透明存储过程调用一律 HIGH")
    class OpaqueCalls {

        @Test
        @DisplayName("CALL dangerous_proc() → HIGH")
        void callProc_high() {
            SqlSafetyCheckVO r = guard.inspect("CALL dangerous_proc()");
            assertFalse(r.isSafe());
            assertEquals("HIGH", r.getRiskLevel());
        }

        @Test
        @DisplayName("EXEC xp_cmdshell ... → HIGH")
        void execXpCmdshell_high() {
            SqlSafetyCheckVO r = guard.inspect("EXEC xp_cmdshell 'dir'");
            assertFalse(r.isSafe());
            assertEquals("HIGH", r.getRiskLevel());
        }
    }

    // ---------------------------------------------------------------------
    // 必须保持的高危关键词策略：Phase 2 无论怎么改都不能丢
    // ---------------------------------------------------------------------
    @Nested
    @DisplayName("[必须保持] 高危关键词一律 HIGH")
    class MustKeepDangerousKeywords {

        @Test
        @DisplayName("BACKUP DATABASE → HIGH")
        void backupDatabase_high() {
            SqlSafetyCheckVO r = guard.inspect("BACKUP DATABASE db TO DISK = 'x.bak'");
            assertFalse(r.isSafe());
            assertEquals("HIGH", r.getRiskLevel());
        }

        @Test
        @DisplayName("RESTORE DATABASE → HIGH")
        void restoreDatabase_high() {
            SqlSafetyCheckVO r = guard.inspect("RESTORE DATABASE db FROM DISK = 'x.bak'");
            assertFalse(r.isSafe());
            assertEquals("HIGH", r.getRiskLevel());
        }

        @Test
        @DisplayName("SHUTDOWN → HIGH")
        void shutdown_high() {
            SqlSafetyCheckVO r = guard.inspect("SHUTDOWN");
            assertFalse(r.isSafe());
            assertEquals("HIGH", r.getRiskLevel());
        }

        @Test
        @DisplayName("KILL 123 → HIGH")
        void kill_high() {
            SqlSafetyCheckVO r = guard.inspect("KILL 123");
            assertFalse(r.isSafe());
            assertEquals("HIGH", r.getRiskLevel());
        }

        @Test
        @DisplayName("FLUSH PRIVILEGES → HIGH")
        void flushPrivileges_high() {
            SqlSafetyCheckVO r = guard.inspect("FLUSH PRIVILEGES");
            assertFalse(r.isSafe());
            assertEquals("HIGH", r.getRiskLevel());
        }
    }
}
