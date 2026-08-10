package com.magicsqlai.service.impl;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.dto.RoutineSourceSaveDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.DdlExportService;
import com.magicsqlai.vo.RoutineSourceVO;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

import java.sql.Connection;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class RoutineSourceServiceImplTest {

    private final DdlExportService ddlExportService = mock(DdlExportService.class);
    private final DataSourceMapper dataSourceMapper = mock(DataSourceMapper.class);
    private final DataSourcePasswordCrypto passwordCrypto = mock(DataSourcePasswordCrypto.class);
    private final RoutineSourceServiceImpl service =
            new RoutineSourceServiceImpl(ddlExportService, dataSourceMapper, passwordCrypto);

    @Test
    void oraclePreviewConvertsCreateAndStripsSqlPlusSlash() {
        stubDataSource("ORACLE");

        String preview = service.previewSource(request("CREATE PROCEDURE HR.P_SYNC AS\nBEGIN\n NULL;\nEND;\n/"));

        assertEquals("CREATE OR REPLACE PROCEDURE HR.P_SYNC AS\nBEGIN\n NULL;\nEND;", preview);
    }

    @Test
    void oraclePreviewDoesNotDuplicateCreateOrReplace() {
        stubDataSource("ORACLE");

        String preview = service.previewSource(request(
                "CREATE OR REPLACE FUNCTION HR.F_ONE RETURN NUMBER IS BEGIN RETURN 1; END;\n/"));

        assertEquals(1, occurrences(preview.toUpperCase(), "OR REPLACE"));
        assertFalse(preview.endsWith("/"));
    }

    @Test
    void sqlServerBatchesNeverSendGoToJdbc() throws Exception {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        Connection connection = mock(Connection.class);
        Statement statement = mock(Statement.class);
        List<String> executed = new ArrayList<>();
        when(connection.createStatement()).thenReturn(statement);
        when(statement.execute(anyString())).thenAnswer(invocation -> {
            executed.add(invocation.getArgument(0));
            return true;
        });
        when(jdbc.execute(any(org.springframework.jdbc.core.ConnectionCallback.class)))
                .thenAnswer(invocation -> invocation.<org.springframework.jdbc.core.ConnectionCallback<?>>getArgument(0)
                        .doInConnection(connection));

        service.executeScript(jdbc, "CREATE PROCEDURE dbo.p AS SELECT 1\nGO\nSELECT 2", "SQLSERVER");

        assertEquals(List.of("CREATE PROCEDURE dbo.p AS SELECT 1", "SELECT 2"), executed);
        assertTrue(executed.stream().noneMatch(sql -> sql.matches("(?i).*\\bGO\\b.*")));
    }

    @Test
    void sqlServerRejectsGoRepeatCountInsteadOfChangingItsMeaning() {
        BusinessException error = assertThrows(BusinessException.class,
                () -> service.splitSqlServerBatches("SELECT 1\nGO 2"));

        assertTrue(error.getMessage().contains("重复次数"));
    }

    @Test
    void sqlServerEncryptedModuleIsReadOnly() throws Exception {
        stubDataSource("SQL Server");
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("definition", null);
        row.put("is_encrypted", 1);
        when(jdbc.queryForList(anyString(), eq("dbo"), eq("p_secret"))).thenReturn(List.of(row));
        RoutineSourceServiceImpl spy = org.mockito.Mockito.spy(service);
        org.mockito.Mockito.doReturn(jdbc).when(spy).getJdbcTemplate(7L, "Sales DB", "SQLSERVER");

        RoutineSourceVO result = spy.getSource(7L, "Sales DB", "dbo", "procedure", "p_secret");

        assertFalse(result.isEditable());
        assertTrue(result.getReadOnlyReason().contains("已加密"));
        verify(ddlExportService, never()).exportObjectDdl(any(), any(), any(), any(), any());
    }

    @Test
    void sqlServerSourceAcceptsQualifiedObjectNameAndQuotesCatalog() throws Exception {
        stubDataSource("SQLSERVER");
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("definition", "CREATE PROCEDURE [sales].[p_sync] AS SELECT 1");
        row.put("is_encrypted", 0);
        when(jdbc.queryForList(
                org.mockito.ArgumentMatchers.argThat(sql -> sql.contains("[Sales DB].sys.objects")),
                eq("sales"),
                eq("p_sync"))).thenReturn(List.of(row));
        RoutineSourceServiceImpl spy = org.mockito.Mockito.spy(service);
        org.mockito.Mockito.doReturn(jdbc).when(spy).getJdbcTemplate(7L, "Sales DB", "SQLSERVER");

        RoutineSourceVO result = spy.getSource(7L, "Sales DB", "dbo", "procedure", "[sales].[p_sync]");

        assertTrue(result.isEditable());
        assertTrue(result.getSource().endsWith("GO\n"));
    }

    @Test
    void sourceComparisonIgnoresCreateVsAlterButChecksFullDefinition() {
        String submitted = "CREATE OR ALTER PROCEDURE dbo.p @value int AS\nBEGIN\n SELECT @value;\nEND\nGO";
        String reread = "ALTER PROCEDURE dbo.p @value int AS BEGIN SELECT @value; END\nGO\n";
        String changedBody = "ALTER PROCEDURE dbo.p @value int AS BEGIN SELECT 2; END\nGO\n";
        String changedParameter = "ALTER PROCEDURE dbo.p @value bigint AS BEGIN SELECT @value; END\nGO\n";

        assertTrue(service.sourcesEquivalent(submitted, reread, "SQLSERVER"));
        assertFalse(service.sourcesEquivalent(submitted, changedBody, "SQLSERVER"));
        assertFalse(service.sourcesEquivalent(submitted, changedParameter, "SQLSERVER"));
    }

    @Test
    void oracleSourceComparisonPreservesLiteralWhitespace() {
        String submitted = "CREATE OR REPLACE FUNCTION f RETURN VARCHAR2 IS BEGIN RETURN 'A  B'; END;";
        String changed = "CREATE OR REPLACE FUNCTION f RETURN VARCHAR2 IS BEGIN RETURN 'A B'; END;";

        assertFalse(service.sourcesEquivalent(submitted, changed, "ORACLE"));
    }

    @Test
    void saveRereadsAndVerifiesOracleDefinition() throws Exception {
        stubDataSource("ORACLE");
        JdbcTemplate jdbc = executableJdbc();
        when(ddlExportService.exportObjectDdl(7L, "Sales DB", "HR", "procedure", "P_SYNC"))
                .thenReturn("CREATE OR REPLACE PROCEDURE HR.P_SYNC AS BEGIN NULL; END;\n/");
        RoutineSourceServiceImpl spy = org.mockito.Mockito.spy(service);
        org.mockito.Mockito.doReturn(jdbc).when(spy).getJdbcTemplate(7L, "Sales DB", "ORACLE");

        var result = spy.saveSource(request("CREATE PROCEDURE HR.P_SYNC AS BEGIN NULL; END;\n/"));

        assertTrue(result.isVerified());
        assertTrue(result.getSource().contains("CREATE OR REPLACE"));
        verify(ddlExportService).exportObjectDdl(7L, "Sales DB", "HR", "procedure", "P_SYNC");
    }

    @Test
    void saveRejectsSuccessfulExecutionWhenRereadBodyDiffers() throws Exception {
        stubDataSource("ORACLE");
        JdbcTemplate jdbc = executableJdbc();
        when(ddlExportService.exportObjectDdl(7L, "Sales DB", "HR", "procedure", "P_SYNC"))
                .thenReturn("CREATE OR REPLACE PROCEDURE HR.P_SYNC AS BEGIN raise_application_error(-20001, 'changed'); END;\n/");
        RoutineSourceServiceImpl spy = org.mockito.Mockito.spy(service);
        org.mockito.Mockito.doReturn(jdbc).when(spy).getJdbcTemplate(7L, "Sales DB", "ORACLE");

        BusinessException error = assertThrows(BusinessException.class,
                () -> spy.saveSource(request("CREATE PROCEDURE HR.P_SYNC AS BEGIN NULL; END;\n/")));

        assertTrue(error.getMessage().contains("不一致"));
    }

    @Test
    void unsupportedDatabaseIsRejectedBeforeExecution() {
        stubDataSource("MYSQL");

        BusinessException error = assertThrows(BusinessException.class,
                () -> service.previewSource(request("CREATE PROCEDURE p() SELECT 1")));

        assertTrue(error.getMessage().contains("不支持源码编辑保存"));
    }

    @SuppressWarnings("unchecked")
    private JdbcTemplate executableJdbc() throws Exception {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        Connection connection = mock(Connection.class);
        Statement statement = mock(Statement.class);
        when(connection.createStatement()).thenReturn(statement);
        when(jdbc.execute(any(org.springframework.jdbc.core.ConnectionCallback.class)))
                .thenAnswer(invocation -> invocation.<org.springframework.jdbc.core.ConnectionCallback<?>>getArgument(0)
                        .doInConnection(connection));
        return jdbc;
    }

    private RoutineSourceSaveDTO request(String source) {
        RoutineSourceSaveDTO request = new RoutineSourceSaveDTO();
        request.setDataSourceId(7L);
        request.setDatabaseName("Sales DB");
        request.setSchemaName("HR");
        request.setObjectKind("procedure");
        request.setObjectName("P_SYNC");
        request.setSource(source);
        return request;
    }

    private void stubDataSource(String dbType) {
        DataSource dataSource = new DataSource();
        dataSource.setId(7L);
        dataSource.setDbType(dbType);
        dataSource.setDatabaseName("Sales DB");
        when(dataSourceMapper.selectById(7L)).thenReturn(dataSource);
    }

    private int occurrences(String value, String token) {
        return (value.length() - value.replace(token, "").length()) / token.length();
    }
}
