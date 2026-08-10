package com.magicsqlai.service.impl;

import com.magicsqlai.enums.DbTypeEnum;
import org.junit.jupiter.api.Test;

import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.Statement;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class MetadataInformixCompatibilityTest {

    @Test
    void informixFamilyDetectionIsLimitedToGBase8sAndInformix() {
        assertTrue(MetadataServiceImpl.isInformixFamily(DbTypeEnum.GBASE8S));
        assertTrue(MetadataServiceImpl.isInformixFamily(DbTypeEnum.INFORMIX));
        assertFalse(MetadataServiceImpl.isInformixFamily(DbTypeEnum.ORACLE));
        assertFalse(MetadataServiceImpl.isInformixFamily(DbTypeEnum.MYSQL));
    }

    @Test
    void metadataQueriesUseLvarcharToAvoidLegacyDriverFixedCharDecodingBug() {
        assertEquals(
                "SELECT CAST(name AS LVARCHAR) AS name FROM sysmaster:sysdatabases ORDER BY name",
                MetadataServiceImpl.INFORMIX_DATABASES_SQL);
        assertEquals(
                "SELECT CAST(tabname AS LVARCHAR) AS name FROM systables WHERE tabtype = 'T' AND tabid >= 100 ORDER BY tabname",
                MetadataServiceImpl.INFORMIX_TABLES_SQL);
        assertEquals(
                "SELECT CAST(tabname AS LVARCHAR) AS name FROM systables WHERE tabtype = 'V' AND tabid >= 100 ORDER BY tabname",
                MetadataServiceImpl.INFORMIX_VIEWS_SQL);
    }

    @Test
    void readInformixMetadataNamesTrimsPaddingAndDropsBlankRows() throws Exception {
        Connection connection = mock(Connection.class);
        Statement statement = mock(Statement.class);
        ResultSet resultSet = mock(ResultSet.class);
        when(connection.createStatement()).thenReturn(statement);
        when(statement.executeQuery(MetadataServiceImpl.INFORMIX_DATABASES_SQL)).thenReturn(resultSet);
        when(resultSet.next()).thenReturn(true, true, true, true, false);
        when(resultSet.getString("name"))
                .thenReturn(" magic_test   ", "   ", null, "sysmaster    ");

        List<String> names = MetadataServiceImpl.readInformixMetadataNames(
                connection, MetadataServiceImpl.INFORMIX_DATABASES_SQL);

        assertEquals(List.of("magic_test", "sysmaster"), names);
        var ordered = inOrder(connection, statement, resultSet);
        ordered.verify(connection).createStatement();
        ordered.verify(statement).executeQuery(MetadataServiceImpl.INFORMIX_DATABASES_SQL);
        ordered.verify(resultSet).close();
        ordered.verify(statement).close();
    }
}
