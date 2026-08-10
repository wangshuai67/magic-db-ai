package com.magicsqlai.service.impl;

import com.magicsqlai.config.DataExportSchemaInitializer;
import com.magicsqlai.config.SqlSafetyConfig;
import com.magicsqlai.mapper.DataExportTaskMapper;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.SqlSafetyGuardService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

import java.lang.reflect.Method;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

class DataExportServiceImplContextSwitchTest {

    private DataExportServiceImpl service;

    @BeforeEach
    void setUp() {
        service = new DataExportServiceImpl(
                mock(DataExportSchemaInitializer.class),
                mock(DataExportTaskMapper.class),
                mock(DataSourceMapper.class),
                mock(DataSourcePasswordCrypto.class),
                mock(SqlSafetyGuardService.class),
                mock(SqlSafetyConfig.class)
        );
    }

    @Test
    void h2ExportUsesSetSchema() throws Exception {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);

        invokeSwitchSchema(jdbc, "H2", "app");

        verify(jdbc).execute("SET SCHEMA \"APP\"");
    }

    @Test
    void db2ExportUsesSetCurrentSchema() throws Exception {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);

        invokeSwitchSchema(jdbc, "DB2", "app");

        verify(jdbc).execute("SET CURRENT SCHEMA \"APP\"");
    }

    @Test
    void dmExportUsesSetSchema() throws Exception {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);

        invokeSwitchSchema(jdbc, "DM", "app");

        verify(jdbc).execute("SET SCHEMA \"APP\"");
    }

    @Test
    void bigQueryExportDoesNotSendPostgresSearchPath() throws Exception {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);

        invokeSwitchSchema(jdbc, "BigQuery", "dataset");

        verify(jdbc, never()).execute("SET search_path TO `dataset`");
    }

    private void invokeSwitchSchema(JdbcTemplate jdbc, String dbType, String schemaName) throws Exception {
        Method method = DataExportServiceImpl.class.getDeclaredMethod(
                "switchSchema", JdbcTemplate.class, String.class, String.class);
        method.setAccessible(true);
        method.invoke(service, jdbc, dbType, schemaName);
    }
}
