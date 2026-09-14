package com.magicsqlai.service.impl;

import com.magicsqlai.vo.mysql.MySqlPartitionVO;
import org.junit.jupiter.api.Test;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class MySqlPartitionMetadataServiceImplTest {

    @Test
    void isNativeMySql_acceptsMysqlCompatibleEngines() {
        assertTrue(MySqlPartitionMetadataServiceImpl.isNativeMySql("MYSQL"));
        assertTrue(MySqlPartitionMetadataServiceImpl.isNativeMySql(" mysql "));
        assertTrue(MySqlPartitionMetadataServiceImpl.isNativeMySql("MariaDB"));
        assertTrue(MySqlPartitionMetadataServiceImpl.isNativeMySql("Percona Server for MySQL"));
        assertFalse(MySqlPartitionMetadataServiceImpl.isNativeMySql("TiDB"));
        assertFalse(MySqlPartitionMetadataServiceImpl.isNativeMySql(null));
    }

    @Test
    void mapRows_filtersUnpartitionedRowsAndAggregatesSubpartitions() throws Exception {
        ResultSet rs = mock(ResultSet.class);
        AtomicInteger row = new AtomicInteger(-1);
        when(rs.next()).thenAnswer(invocation -> row.incrementAndGet() < 2);
        when(rs.getString(anyString())).thenAnswer(invocation -> {
            String column = invocation.getArgument(0, String.class);
            return switch (column) {
                case "PARTITION_NAME" -> "p0";
                case "SUBPARTITION_NAME" -> row.get() == 0 ? "sp0" : "sp1";
                case "PARTITION_METHOD" -> "RANGE";
                case "SUBPARTITION_METHOD" -> "HASH";
                case "PARTITION_EXPRESSION" -> "created_at";
                case "SUBPARTITION_EXPRESSION" -> "tenant_id";
                case "PARTITION_DESCRIPTION" -> "2025";
                case "PARTITION_COMMENT" -> "p0 comment";
                default -> null;
            };
        });
        when(rs.getInt(anyString())).thenAnswer(invocation ->
                "PARTITION_ORDINAL_POSITION".equals(invocation.getArgument(0)) ? 1 : row.get() + 1);
        when(rs.getLong(anyString())).thenAnswer(invocation -> switch (invocation.getArgument(0, String.class)) {
            case "TABLE_ROWS" -> row.get() == 0 ? 3L : 5L;
            case "AVG_ROW_LENGTH" -> row.get() == 0 ? 10L : 20L;
            case "DATA_LENGTH" -> row.get() == 0 ? 100L : 200L;
            case "MAX_DATA_LENGTH" -> row.get() == 0 ? 1000L : 2000L;
            case "INDEX_LENGTH" -> row.get() == 0 ? 50L : 70L;
            case "DATA_FREE" -> row.get() == 0 ? 2L : 4L;
            case "CHECKSUM" -> row.get() == 0 ? 7L : 8L;
            default -> 0L;
        });
        when(rs.getTimestamp(anyString())).thenReturn(Timestamp.valueOf("2026-01-01 10:00:00"));
        when(rs.wasNull()).thenReturn(false);

        List<MySqlPartitionVO> result = MySqlPartitionMetadataServiceImpl.mapRows(rs);

        assertEquals(1, result.size());
        MySqlPartitionVO partition = result.get(0);
        assertEquals("p0", partition.getPartitionName());
        assertEquals("RANGE", partition.getMethod());
        assertEquals(2, partition.getSubpartitions().size());
        assertEquals("sp0", partition.getSubpartitions().get(0).getSubpartitionName());
        assertEquals("HASH", partition.getSubpartitions().get(0).getMethod());
        assertEquals(8L, partition.getTableRows());
        assertEquals(300L, partition.getDataLength());
        assertEquals(120L, partition.getIndexLength());
    }

    @Test
    void mapRows_mapsNonSubpartitionedPartitionStats() throws Exception {
        ResultSet rs = mock(ResultSet.class);
        when(rs.next()).thenReturn(true, false);
        when(rs.getString("PARTITION_NAME")).thenReturn("pmax");
        when(rs.getString("SUBPARTITION_NAME")).thenReturn(null);
        when(rs.getInt("PARTITION_ORDINAL_POSITION")).thenReturn(2);
        when(rs.getString("PARTITION_METHOD")).thenReturn("RANGE");
        when(rs.getString("PARTITION_EXPRESSION")).thenReturn("id");
        when(rs.getString("PARTITION_DESCRIPTION")).thenReturn("MAXVALUE");
        when(rs.getString("PARTITION_COMMENT")).thenReturn("");
        when(rs.getString("NODEGROUP")).thenReturn(null);
        when(rs.getString("TABLESPACE_NAME")).thenReturn(null);
        when(rs.getLong("TABLE_ROWS")).thenReturn(12L);
        when(rs.getLong("AVG_ROW_LENGTH")).thenReturn(64L);
        when(rs.getLong("DATA_LENGTH")).thenReturn(768L);
        when(rs.getLong("MAX_DATA_LENGTH")).thenReturn(1024L);
        when(rs.getLong("INDEX_LENGTH")).thenReturn(128L);
        when(rs.getLong("DATA_FREE")).thenReturn(0L);
        when(rs.getLong("CHECKSUM")).thenReturn(9L);
        when(rs.getTimestamp(anyString())).thenReturn(null);
        when(rs.wasNull()).thenReturn(false);

        MySqlPartitionVO partition = MySqlPartitionMetadataServiceImpl.mapRows(rs).get(0);

        assertEquals("pmax", partition.getPartitionName());
        assertEquals(2, partition.getOrdinalPosition());
        assertEquals(12L, partition.getTableRows());
        assertTrue(partition.getSubpartitions().isEmpty());
    }
}
