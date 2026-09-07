package com.magicsqlai.service.impl;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

import java.lang.reflect.Method;
import java.sql.Connection;
import java.sql.DatabaseMetaData;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/**
 * DataTransferServiceImpl.resolveDbTypeFromJdbc 的 URL 关键字识别与
 * 未知方言 UNKNOWN 兜底（不再回落 MYSQL）测试。
 */
class DataTransferResolveDbTypeTest {

    private DataTransferServiceImpl service;

    @BeforeEach
    void setUp() {
        service = new DataTransferServiceImpl(null, null, null);
    }

    private String resolveForUrl(String url) throws Exception {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        javax.sql.DataSource ds = mock(javax.sql.DataSource.class);
        Connection conn = mock(Connection.class);
        DatabaseMetaData meta = mock(DatabaseMetaData.class);
        when(jdbc.getDataSource()).thenReturn(ds);
        when(ds.getConnection()).thenReturn(conn);
        when(conn.getMetaData()).thenReturn(meta);
        when(meta.getURL()).thenReturn(url);

        Method m = DataTransferServiceImpl.class.getDeclaredMethod("resolveDbTypeFromJdbc", JdbcTemplate.class);
        m.setAccessible(true);
        return (String) m.invoke(service, jdbc);
    }

    @Test
    void knownUrls_resolved() throws Exception {
        assertEquals("POSTGRESQL", resolveForUrl("jdbc:postgresql://h:5432/db"));
        assertEquals("MYSQL", resolveForUrl("jdbc:mysql://h:3306/db"));
        assertEquals("MARIADB", resolveForUrl("jdbc:mariadb://h:3306/db"));
        assertEquals("ORACLE", resolveForUrl("jdbc:oracle:thin:@h:1521:orcl"));
        assertEquals("SQLSERVER", resolveForUrl("jdbc:sqlserver://h:1433;databaseName=db"));
        assertEquals("SQLITE", resolveForUrl("jdbc:sqlite:/tmp/a.db"));
        assertEquals("CLICKHOUSE", resolveForUrl("jdbc:clickhouse://h:8123/db"));
        assertEquals("H2", resolveForUrl("jdbc:h2:tcp://h:9092/db"));
    }

    @Test
    void newlyAddedUrlKeywords_resolved() throws Exception {
        assertEquals("DM", resolveForUrl("jdbc:dm://h:5236/db"));
        assertEquals("GBASE8A", resolveForUrl("jdbc:gbase://h:5258/db"));
        assertEquals("GBASE8S", resolveForUrl("jdbc:gbasedbt-sqli://h:9088/db:INFORMIXSERVER=s"));
        assertEquals("XUGUDB", resolveForUrl("jdbc:xugu://h:5138/db"));
        assertEquals("INFORMIX", resolveForUrl("jdbc:informix-sqli://h:9088/db:INFORMIXSERVER=s"));
        assertEquals("HIVE", resolveForUrl("jdbc:hive2://h:10000/db"));
        assertEquals("PRESTO", resolveForUrl("jdbc:presto://h:8080/db"));
        assertEquals("TRINO", resolveForUrl("jdbc:trino://h:8080/db"));
    }

    @Test
    void unknownUrl_returnsUnknownNotMysql() throws Exception {
        assertEquals("UNKNOWN", resolveForUrl("jdbc:somenoveldb://h:1234/db"));
    }

    @Test
    void successfulMetadataLookup_closesBorrowedConnection() throws Exception {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        javax.sql.DataSource ds = mock(javax.sql.DataSource.class);
        Connection conn = mock(Connection.class);
        DatabaseMetaData meta = mock(DatabaseMetaData.class);
        when(jdbc.getDataSource()).thenReturn(ds);
        when(ds.getConnection()).thenReturn(conn);
        when(conn.getMetaData()).thenReturn(meta);
        when(meta.getURL()).thenReturn("jdbc:mysql://h:3306/db");

        Method m = DataTransferServiceImpl.class.getDeclaredMethod("resolveDbTypeFromJdbc", JdbcTemplate.class);
        m.setAccessible(true);
        assertEquals("MYSQL", m.invoke(service, jdbc));
        verify(conn).close();
    }

    @Test
    void metadataReadFailure_closesBorrowedConnectionAndReturnsUnknown() throws Exception {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        javax.sql.DataSource ds = mock(javax.sql.DataSource.class);
        Connection conn = mock(Connection.class);
        DatabaseMetaData meta = mock(DatabaseMetaData.class);
        when(jdbc.getDataSource()).thenReturn(ds);
        when(ds.getConnection()).thenReturn(conn);
        when(conn.getMetaData()).thenReturn(meta);
        when(meta.getURL()).thenThrow(new java.sql.SQLException("metadata failed"));

        Method m = DataTransferServiceImpl.class.getDeclaredMethod("resolveDbTypeFromJdbc", JdbcTemplate.class);
        m.setAccessible(true);
        assertEquals("UNKNOWN", m.invoke(service, jdbc));
        verify(conn).close();
    }

    @Test
    void metadataFailure_returnsUnknownNotMysql() throws Exception {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        when(jdbc.getDataSource()).thenReturn(null); // 触发 NPE → catch 分支
        Method m = DataTransferServiceImpl.class.getDeclaredMethod("resolveDbTypeFromJdbc", JdbcTemplate.class);
        m.setAccessible(true);
        assertEquals("UNKNOWN", m.invoke(service, jdbc));
    }
}
