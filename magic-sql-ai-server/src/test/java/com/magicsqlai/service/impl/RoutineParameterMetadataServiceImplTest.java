package com.magicsqlai.service.impl;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.vo.RoutineParameterVO;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * P0-C：过程 / 函数参数元数据的查询构造与行映射（纯函数，无需真库）。
 */
class RoutineParameterMetadataServiceImplTest {

    // ==================== Oracle 查询构造 ====================

    @Test
    @DisplayName("Oracle 独立过程：OWNER/OBJECT_NAME 绑定参数，且 PACKAGE_NAME IS NULL")
    void oracleParameterQuery_standaloneShouldFilterNullPackage() {
        RoutineParameterMetadataServiceImpl.ParameterQuery q =
                RoutineParameterMetadataServiceImpl.oracleParameterQuery("HR", "ADD_EMP", null);

        assertTrue(q.sql().contains("FROM ALL_ARGUMENTS"));
        assertTrue(q.sql().contains("WHERE OWNER = ? AND OBJECT_NAME = ?"), q.sql());
        assertTrue(q.sql().contains("PACKAGE_NAME IS NULL"), q.sql());
        assertTrue(q.sql().contains("ORDER BY SEQUENCE"));
        // owner 与对象名不得出现在 SQL 文本里（必须绑定参数）
        assertFalse(q.sql().contains("HR"));
        assertFalse(q.sql().contains("ADD_EMP"));
        assertEquals(List.of("HR", "ADD_EMP"), q.args());
    }

    @Test
    @DisplayName("Oracle Package 成员：Package、subprogramId、overload 全部绑定并精确过滤")
    void oracleParameterQuery_packageMemberShouldBindOverloadIdentity() {
        RoutineParameterMetadataServiceImpl.ParameterQuery q =
                RoutineParameterMetadataServiceImpl.oracleParameterQuery("HR", "ADD_EMP", "EMP_PKG", 3, "2");

        assertTrue(q.sql().contains("AND PACKAGE_NAME = ?"), q.sql());
        assertTrue(q.sql().contains("AND SUBPROGRAM_ID = ?"), q.sql());
        assertTrue(q.sql().contains("AND OVERLOAD = ?"), q.sql());
        assertFalse(q.sql().contains("PACKAGE_NAME IS NULL"));
        assertFalse(q.sql().contains("EMP_PKG"));
        assertEquals(List.of("HR", "ADD_EMP", "EMP_PKG", 3, "2"), q.args());
    }

    @Test
    @DisplayName("Oracle 非重载 Package 成员用 OVERLOAD IS NULL 精确过滤")
    void oracleParameterQuery_packageMemberWithoutOverloadShouldFilterNull() {
        RoutineParameterMetadataServiceImpl.ParameterQuery q =
                RoutineParameterMetadataServiceImpl.oracleParameterQuery("HR", "RESET", "EMP_PKG", 6, null);

        assertTrue(q.sql().contains("AND SUBPROGRAM_ID = ?"), q.sql());
        assertTrue(q.sql().contains("AND OVERLOAD IS NULL"), q.sql());
        assertEquals(List.of("HR", "RESET", "EMP_PKG", 6), q.args());
    }

    @Test
    @DisplayName("Oracle Package 成员缺 subprogramId 时拒绝混合多个重载")
    void oracleParameterQuery_packageMemberWithoutIdentityReturnsNoRows() {
        RoutineParameterMetadataServiceImpl.ParameterQuery q =
                RoutineParameterMetadataServiceImpl.oracleParameterQuery("HR", "ADD_EMP", "EMP_PKG");

        assertTrue(q.sql().contains("AND 1 = 0"), q.sql());
        assertFalse(q.sql().contains("SUBPROGRAM_ID = ?"), q.sql());
        assertEquals(List.of("HR", "ADD_EMP", "EMP_PKG"), q.args());
    }

    @Test
    @DisplayName("Oracle 注入形态的对象名仍然只是绑定参数值，不进入 SQL 文本")
    void oracleParameterQuery_shouldNotConcatenateInjection() {
        RoutineParameterMetadataServiceImpl.ParameterQuery q =
                RoutineParameterMetadataServiceImpl.oracleParameterQuery("HR", "X' OR 1=1 --", null);

        assertFalse(q.sql().contains("OR 1=1"));
        assertEquals("X' OR 1=1 --", q.args().get(1));
    }

    // ==================== Oracle 行映射 ====================

    @Test
    @DisplayName("Oracle IN / OUT / IN OUT / RETURN 映射，DEFAULTED 映射为 YES/NO")
    void mapOracleRows_shouldMapModeAndDefault() {
        List<RoutineParameterVO> params = RoutineParameterMetadataServiceImpl.mapOracleRows(List.of(
                oracleRow("P_ID", "NUMBER", "IN", 1, "N"),
                oracleRow("P_NAME", "VARCHAR2", "IN", 2, "Y"),
                oracleRow("P_OUT", "NUMBER", "OUT", 3, "N"),
                oracleRow("P_BOTH", "NUMBER", "IN/OUT", 4, "N")
        ));

        assertEquals(4, params.size());
        assertEquals("IN", params.get(0).getMode());
        assertEquals("NO", params.get(0).getDefaultKnowledge());
        assertEquals("YES", params.get(1).getDefaultKnowledge());
        assertEquals("OUT", params.get(2).getMode());
        assertEquals("INOUT", params.get(3).getMode());
        assertEquals(Integer.valueOf(1), params.get(0).getOrdinal());
    }

    @Test
    @DisplayName("Oracle POSITION=0 映射为 RETURN，且无名字时用固定 label")
    void mapOracleRows_positionZeroIsReturn() {
        List<RoutineParameterVO> params = RoutineParameterMetadataServiceImpl.mapOracleRows(List.of(
                oracleRow(null, "NUMBER", "OUT", 0, "N"),
                oracleRow("P_ID", "NUMBER", "IN", 1, "N")
        ));

        assertEquals("RETURN", params.get(0).getMode());
        assertEquals("RETURN_VALUE", params.get(0).getName());
        assertEquals("IN", params.get(1).getMode());
    }

    @Test
    @DisplayName("Oracle 普通参数无名字时降级为 arg<position>，不返回 null")
    void mapOracleRows_unnamedNonReturnFallsBackToArgOrdinal() {
        List<RoutineParameterVO> params = RoutineParameterMetadataServiceImpl.mapOracleRows(List.of(
                oracleRow("   ", "NUMBER", "IN", 2, "N")
        ));

        assertEquals("arg2", params.get(0).getName());
    }

    @Test
    @DisplayName("Oracle DATA_TYPE 为空时组合 TYPE_OWNER.TYPE_NAME.TYPE_SUBNAME 作为展示类型")
    void mapOracleRows_shouldComposeObjectTypeName() {
        Map<String, Object> row = oracleRow("P_REC", null, "IN", 1, "N");
        row.put("TYPE_OWNER", "HR");
        row.put("TYPE_NAME", "EMP_PKG");
        row.put("TYPE_SUBNAME", "EMP_REC");

        List<RoutineParameterVO> params = RoutineParameterMetadataServiceImpl.mapOracleRows(List.of(row));

        assertEquals("HR.EMP_PKG.EMP_REC", params.get(0).getDataType());
    }

    @Test
    @DisplayName("Oracle IN_OUT 不可识别时为 UNKNOWN，不猜 IN")
    void oracleMode_unknownShouldNotDefaultToIn() {
        assertEquals("UNKNOWN", RoutineParameterMetadataServiceImpl.oracleMode(null));
        assertEquals("UNKNOWN", RoutineParameterMetadataServiceImpl.oracleMode("WEIRD"));
        assertEquals("INOUT", RoutineParameterMetadataServiceImpl.oracleMode("in/out"));
        assertEquals("INOUT", RoutineParameterMetadataServiceImpl.oracleMode("IN OUT"));
    }

    @Test
    @DisplayName("Oracle DEFAULTED 不可识别时为 UNKNOWN，不猜 NO")
    void oracleDefaultKnowledge_unknownStaysUnknown() {
        assertEquals("UNKNOWN", RoutineParameterMetadataServiceImpl.oracleDefaultKnowledge(null));
        assertEquals("UNKNOWN", RoutineParameterMetadataServiceImpl.oracleDefaultKnowledge(""));
        assertEquals("YES", RoutineParameterMetadataServiceImpl.oracleDefaultKnowledge("Y"));
        assertEquals("NO", RoutineParameterMetadataServiceImpl.oracleDefaultKnowledge("n"));
    }

    @Test
    @DisplayName("Oracle 携带 OVERLOAD / SUBPROGRAM_ID 原样透出")
    void mapOracleRows_shouldCarryOverloadAndSubprogramId() {
        Map<String, Object> row = oracleRow("P_ID", "NUMBER", "IN", 1, "N");
        row.put("OVERLOAD", "2");
        row.put("SUBPROGRAM_ID", 3);

        List<RoutineParameterVO> params = RoutineParameterMetadataServiceImpl.mapOracleRows(List.of(row));

        assertEquals("2", params.get(0).getOverload());
        assertEquals(Integer.valueOf(3), params.get(0).getSubprogramId());
    }

    // ==================== SQL Server 查询构造 ====================

    @Test
    @DisplayName("SQL Server：schema/name 绑定参数，type 过滤含 P/PC，parameter_id > 0")
    void sqlServerParameterQuery_shouldFilterSchemaNameAndType() {
        RoutineParameterMetadataServiceImpl.ParameterQuery q =
                RoutineParameterMetadataServiceImpl.sqlServerParameterQuery("SalesDb", "dbo", "usp_AddOrder");

        assertTrue(q.sql().contains("sys.parameters"));
        assertTrue(q.sql().contains("o.type IN ('P', 'PC'"), q.sql());
        assertTrue(q.sql().contains("s.name = ? AND o.name = ?"), q.sql());
        assertTrue(q.sql().contains("p.parameter_id > 0"), q.sql());
        assertTrue(q.sql().contains("TYPE_NAME(p.user_type_id)"), q.sql());
        assertTrue(q.sql().contains("ORDER BY p.parameter_id"));
        assertFalse(q.sql().contains("usp_AddOrder"));
        assertEquals(List.of("dbo", "usp_AddOrder"), q.args());
    }

    @Test
    @DisplayName("SQL Server catalog 前缀转义 ]，schema 缺省为 dbo")
    void sqlServerParameterQuery_catalogPrefixAndDefaultSchema() {
        RoutineParameterMetadataServiceImpl.ParameterQuery q =
                RoutineParameterMetadataServiceImpl.sqlServerParameterQuery(
                        "we]ird", RoutineParameterMetadataServiceImpl.effectiveSqlServerSchema(null), "usp_X");

        assertTrue(q.sql().contains("[we]]ird].sys.parameters"), q.sql());
        assertEquals("dbo", q.args().get(0));
    }

    @Test
    @DisplayName("SQL Server 无 catalog 时不拼前缀")
    void sqlServerParameterQuery_withoutCatalog() {
        RoutineParameterMetadataServiceImpl.ParameterQuery q =
                RoutineParameterMetadataServiceImpl.sqlServerParameterQuery(null, "sales", "usp_X");

        assertTrue(q.sql().contains("FROM sys.parameters"), q.sql());
        assertEquals(List.of("sales", "usp_X"), q.args());
    }

    // ==================== SQL Server 行映射 ====================

    @Test
    @DisplayName("SQL Server is_output=1 映射为 INOUT，不当纯 OUT 也不当 IN")
    void mapSqlServerRows_outputShouldBeInout() {
        List<RoutineParameterVO> params = RoutineParameterMetadataServiceImpl.mapSqlServerRows(List.of(
                sqlServerRow("@p_id", "int", 1, 0, 0),
                sqlServerRow("@p_out", "int", 2, 1, 0)
        ));

        assertEquals("IN", params.get(0).getMode());
        assertEquals("INOUT", params.get(1).getMode());
    }

    @Test
    @DisplayName("SQL Server has_default_value=0 一律为 UNKNOWN，不标 NO 也不标 YES")
    void mapSqlServerRows_defaultKnowledgeUnknown() {
        List<RoutineParameterVO> params = RoutineParameterMetadataServiceImpl.mapSqlServerRows(List.of(
                sqlServerRow("@p_id", "int", 1, 0, 0)
        ));

        assertEquals("UNKNOWN", params.get(0).getDefaultKnowledge());
        assertNull(params.get(0).getDefaultValue());
    }

    @Test
    @DisplayName("SQL Server has_default_value=1 才标 YES 并带出默认值")
    void mapSqlServerRows_knownDefaultValue() {
        Map<String, Object> row = sqlServerRow("@p_count", "int", 1, 0, 1);
        row.put("DEFAULT_VALUE", "10");

        List<RoutineParameterVO> params = RoutineParameterMetadataServiceImpl.mapSqlServerRows(List.of(row));

        assertEquals("YES", params.get(0).getDefaultKnowledge());
        assertEquals("10", params.get(0).getDefaultValue());
    }

    @Test
    @DisplayName("SQL Server is_output 缺失时 mode 为 UNKNOWN")
    void sqlServerMode_nullIsUnknown() {
        assertEquals("UNKNOWN", RoutineParameterMetadataServiceImpl.sqlServerMode(null));
        assertEquals("IN", RoutineParameterMetadataServiceImpl.sqlServerMode(0));
        assertEquals("INOUT", RoutineParameterMetadataServiceImpl.sqlServerMode(true));
    }

    @Test
    @DisplayName("SQL Server 保留 UDT/alias 实际显示名与长度精度")
    void mapSqlServerRows_shouldKeepTypeNameAndPrecision() {
        Map<String, Object> row = sqlServerRow("@p_money", "MyMoney", 1, 0, 0);
        row.put("MAX_LENGTH", 9);
        row.put("PRECISION", 19);
        row.put("SCALE", 4);

        List<RoutineParameterVO> params = RoutineParameterMetadataServiceImpl.mapSqlServerRows(List.of(row));

        assertEquals("MyMoney", params.get(0).getDataType());
        assertEquals(Integer.valueOf(9), params.get(0).getMaxLength());
        assertEquals(Integer.valueOf(19), params.get(0).getPrecision());
        assertEquals(Integer.valueOf(4), params.get(0).getScale());
    }

    @Test
    @DisplayName("SQL Server 无名参数降级为 arg<parameter_id>")
    void mapSqlServerRows_unnamedFallback() {
        List<RoutineParameterVO> params = RoutineParameterMetadataServiceImpl.mapSqlServerRows(List.of(
                sqlServerRow(null, "int", 3, 0, 0)
        ));

        assertEquals("arg3", params.get(0).getName());
    }

    // ==================== PostgreSQL 查询、重载与映射 ====================

    @Test
    @DisplayName("PostgreSQL：pg_proc 查询绑定 schema/name，并按对象类型过滤")
    void postgresParameterQuery_shouldBindIdentityAndKind() {
        RoutineParameterMetadataServiceImpl.ParameterQuery function =
                RoutineParameterMetadataServiceImpl.postgresParameterQuery("Odd Schema", "sync_orders", "function");
        RoutineParameterMetadataServiceImpl.ParameterQuery procedure =
                RoutineParameterMetadataServiceImpl.postgresParameterQuery("audit", "sync_orders", "procedure");

        assertTrue(function.sql().contains("FROM pg_catalog.pg_proc"), function.sql());
        assertTrue(function.sql().contains("JOIN pg_catalog.pg_namespace"), function.sql());
        assertTrue(function.sql().contains("JOIN pg_catalog.pg_type"), function.sql());
        assertTrue(function.sql().contains("COALESCE(p.proallargtypes, p.proargtypes::oid[])"), function.sql());
        assertTrue(function.sql().contains("n.nspname = ? AND p.proname = ?"), function.sql());
        assertTrue(function.sql().contains("p.prokind = 'f'"), function.sql());
        assertTrue(procedure.sql().contains("p.prokind = 'p'"), procedure.sql());
        assertFalse(function.sql().contains("Odd Schema"));
        assertEquals(List.of("Odd Schema", "sync_orders"), function.args());
    }

    @Test
    @DisplayName("PostgreSQL：参数名、类型与 i/o/b/t 方向数组按 ordinal 映射")
    void mapPostgresRoutine_shouldMapNamesTypesAndModes() {
        Map<String, Object> row = postgresRow(
                new String[]{"p_in", "", "p_both", "row_value"},
                new String[]{"integer", "text", "numeric", "timestamp with time zone"},
                new String[]{"i", "o", "b", "t"}, "integer");

        List<RoutineParameterVO> params = RoutineParameterMetadataServiceImpl.mapPostgresRoutine(row);

        assertEquals(4, params.size());
        assertEquals(List.of("p_in", "arg2", "p_both", "row_value"),
                params.stream().map(RoutineParameterVO::getName).toList());
        assertEquals(List.of("IN", "OUT", "INOUT", "TABLE"),
                params.stream().map(RoutineParameterVO::getMode).toList());
        assertEquals("timestamp with time zone", params.get(3).getDataType());
        assertEquals(Integer.valueOf(4), params.get(3).getOrdinal());
        assertEquals("UNKNOWN", params.get(0).getDefaultKnowledge());
    }

    @Test
    @DisplayName("PostgreSQL：无参数候选映射为空列表，确认无参而非查询失败")
    void mapPostgresRoutine_noArgumentsIsConfirmedEmpty() {
        assertTrue(RoutineParameterMetadataServiceImpl.mapPostgresRoutine(
                postgresRow(new String[0], new String[0], null, "")).isEmpty());
    }

    @Test
    @DisplayName("PostgreSQL：identity signature 精确选择 overload")
    void selectPostgresRoutine_shouldSelectExactSignature() {
        Map<String, Object> integer = postgresRow(null, new String[]{"integer"}, null, "integer");
        Map<String, Object> text = postgresRow(null, new String[]{"text"}, null, "text");

        assertEquals(text, RoutineParameterMetadataServiceImpl.selectPostgresRoutine(
                List.of(integer, text), "sync_orders", "( text )"));
    }

    @Test
    @DisplayName("PostgreSQL：多个 overload 缺签名或签名不匹配时显式拒绝")
    void selectPostgresRoutine_shouldRejectAmbiguousOrMissingSignature() {
        List<Map<String, Object>> rows = List.of(
                postgresRow(null, new String[]{"integer"}, null, "integer"),
                postgresRow(null, new String[]{"text"}, null, "text"));

        BusinessException ambiguous = org.junit.jupiter.api.Assertions.assertThrows(BusinessException.class,
                () -> RoutineParameterMetadataServiceImpl.selectPostgresRoutine(rows, "sync_orders", null));
        assertTrue(ambiguous.getMessage().contains("argSignature"));
        BusinessException mismatch = org.junit.jupiter.api.Assertions.assertThrows(BusinessException.class,
                () -> RoutineParameterMetadataServiceImpl.selectPostgresRoutine(rows, "sync_orders", "uuid"));
        assertTrue(mismatch.getMessage().contains("可用重载"));
    }

    // ==================== 边界 ====================

    @Test
    @DisplayName("空结果与 null 结果都不是异常，返回空列表")
    void emptyRowsAreNotErrors() {
        assertTrue(RoutineParameterMetadataServiceImpl.mapOracleRows(List.of()).isEmpty());
        assertTrue(RoutineParameterMetadataServiceImpl.mapOracleRows(null).isEmpty());
        assertTrue(RoutineParameterMetadataServiceImpl.mapSqlServerRows(List.of()).isEmpty());
        assertTrue(RoutineParameterMetadataServiceImpl.mapSqlServerRows(null).isEmpty());
    }

    @Test
    @DisplayName("方言判定：Oracle、SQL Server 与 PostgreSQL 家族识别，MySQL 不误判")
    void dialectDetection() {
        assertTrue(RoutineParameterMetadataServiceImpl.isOracleFamily("ORACLE"));
        assertTrue(RoutineParameterMetadataServiceImpl.isOracleFamily("oceanbase_oracle"));
        assertTrue(RoutineParameterMetadataServiceImpl.isOracleFamily("DM"));
        assertFalse(RoutineParameterMetadataServiceImpl.isOracleFamily("MYSQL"));
        assertTrue(RoutineParameterMetadataServiceImpl.isSqlServer("SQL_SERVER"));
        assertFalse(RoutineParameterMetadataServiceImpl.isSqlServer("MYSQL"));
        assertTrue(RoutineParameterMetadataServiceImpl.isPostgresFamily("POSTGRESQL"));
        assertTrue(RoutineParameterMetadataServiceImpl.isPostgresFamily("open_gauss"));
        assertTrue(RoutineParameterMetadataServiceImpl.isPostgresFamily("Cockroach DB"));
        assertFalse(RoutineParameterMetadataServiceImpl.isPostgresFamily("MYSQL"));
    }

    @Test
    @DisplayName("同名不同 schema：owner 不同则绑定参数不同，SQL 文本一致")
    void sameNameDifferentSchema() {
        RoutineParameterMetadataServiceImpl.ParameterQuery hr =
                RoutineParameterMetadataServiceImpl.oracleParameterQuery("HR", "ADD_EMP", null);
        RoutineParameterMetadataServiceImpl.ParameterQuery fin =
                RoutineParameterMetadataServiceImpl.oracleParameterQuery("FIN", "ADD_EMP", null);

        assertEquals(hr.sql(), fin.sql());
        assertEquals("HR", hr.args().get(0));
        assertEquals("FIN", fin.args().get(0));
    }

    @Test
    @DisplayName("PostgreSQL 同名不同 schema：查询文本一致，仅绑定 owner 不同")
    void postgresSameNameDifferentSchema() {
        RoutineParameterMetadataServiceImpl.ParameterQuery audit =
                RoutineParameterMetadataServiceImpl.postgresParameterQuery("audit", "sync_orders", "function");
        RoutineParameterMetadataServiceImpl.ParameterQuery app =
                RoutineParameterMetadataServiceImpl.postgresParameterQuery("app", "sync_orders", "function");

        assertEquals(audit.sql(), app.sql());
        assertEquals("audit", audit.args().get(0));
        assertEquals("app", app.args().get(0));
    }

    // ==================== 测试数据 ====================

    private static Map<String, Object> oracleRow(String name, String dataType, String inOut,
                                                 Integer position, String defaulted) {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("ARGUMENT_NAME", name);
        row.put("DATA_TYPE", dataType);
        row.put("IN_OUT", inOut);
        row.put("POSITION", position);
        row.put("SEQUENCE", position);
        row.put("DEFAULTED", defaulted);
        row.put("OVERLOAD", null);
        row.put("SUBPROGRAM_ID", null);
        row.put("TYPE_OWNER", null);
        row.put("TYPE_NAME", null);
        row.put("TYPE_SUBNAME", null);
        return row;
    }

    private static Map<String, Object> sqlServerRow(String name, String dataType, Integer parameterId,
                                                    Integer isOutput, Integer hasDefault) {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("PARAMETER_NAME", name);
        row.put("DATA_TYPE", dataType);
        row.put("MAX_LENGTH", null);
        row.put("PRECISION", null);
        row.put("SCALE", null);
        row.put("IS_OUTPUT", isOutput);
        row.put("PARAMETER_ID", parameterId);
        row.put("HAS_DEFAULT_VALUE", hasDefault);
        row.put("DEFAULT_VALUE", null);
        return row;
    }

    private static Map<String, Object> postgresRow(String[] names, String[] types, String[] modes,
                                                   String identityArgs) {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("PROARGNAMES", names);
        row.put("ARG_TYPE_NAMES", types);
        row.put("PROARGMODES", modes);
        row.put("ARG_TYPES", identityArgs);
        row.put("IDENTITY_ARGS", identityArgs);
        return row;
    }
}
