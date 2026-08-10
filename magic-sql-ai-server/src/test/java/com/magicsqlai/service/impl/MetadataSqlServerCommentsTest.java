package com.magicsqlai.service.impl;

import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.vo.TableVO;
import org.junit.jupiter.api.Test;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertAll;
import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * applySqlServerComments 的单测。
 *
 * 回归的是一个真实的功能缺口：SQL Server 把表/列注释存在 MS_Description 扩展属性里，
 * mssql-jdbc 的 DatabaseMetaData REMARKS 一律返回 null，所以修复前
 * 「数据字典 / 表详情」在 SQL Server 上完全看不到注释 —— MySQL 有
 * applyMysqlColumnComments、Oracle 有 applyOracleComments，只有 SQL Server 没有对应路径。
 * 实测探针（e2e/temp/probe-mssql-comments.mjs）在修复前 tableComment=null、
 * 列注释全 null，修复后能读回「客户|备注 <&> 中文」和「姓名|<&>」。
 */
class MetadataSqlServerCommentsTest {

    private final MetadataServiceImpl service =
            new MetadataServiceImpl(mock(DataSourceMapper.class), mock(DataSourcePasswordCrypto.class));

    private TableVO.ColumnVO column(String name) {
        TableVO.ColumnVO column = new TableVO.ColumnVO();
        column.setColumnName(name);
        return column;
    }

    /** 一行扩展属性：minor_id=0 是表级，>0 是列级。 */
    private record Row(int minorId, String columnName, String comment) {}

    private Connection connectionReturning(List<Row> rows, String[] capturedSql, String[] capturedParams)
            throws SQLException {
        Connection conn = mock(Connection.class);
        PreparedStatement ps = mock(PreparedStatement.class);
        ResultSet rs = mock(ResultSet.class);

        when(conn.prepareStatement(anyString())).thenAnswer(inv -> {
            capturedSql[0] = inv.getArgument(0);
            return ps;
        });
        // 记录 table / schema 两个绑定参数
        when(ps.executeQuery()).thenReturn(rs);
        org.mockito.Mockito.doAnswer(inv -> {
            int idx = inv.getArgument(0);
            capturedParams[idx - 1] = inv.getArgument(1);
            return null;
        }).when(ps).setString(org.mockito.ArgumentMatchers.anyInt(), anyString());

        java.util.Iterator<Row> it = rows.iterator();
        final Row[] current = new Row[1];
        when(rs.next()).thenAnswer(inv -> {
            if (!it.hasNext()) return false;
            current[0] = it.next();
            return true;
        });
        when(rs.getInt("MINOR_ID")).thenAnswer(inv -> current[0].minorId());
        when(rs.getString("COLUMN_NAME")).thenAnswer(inv -> current[0].columnName());
        when(rs.getString("COMMENTS")).thenAnswer(inv -> current[0].comment());
        return conn;
    }

    @Test
    void mapsTableAndColumnCommentsFromExtendedProperties() throws SQLException {
        TableVO table = new TableVO();
        List<TableVO.ColumnVO> columns = new ArrayList<>(List.of(column("id"), column("display_name")));
        String[] sql = new String[1];
        String[] params = new String[2];

        Connection conn = connectionReturning(List.of(
                new Row(0, null, "客户|备注 <&> 中文"),
                new Row(2, "display_name", "姓名|<&>")
        ), sql, params);

        service.applySqlServerComments(conn, "testdb", "e2e_dict", "dict_customer", table, columns);

        assertAll(
                () -> assertEquals("客户|备注 <&> 中文", table.getTableComment()),
                () -> assertEquals("姓名|<&>", columns.get(1).getColumnComment()),
                // 没有扩展属性的列保持 null，不该被串到别的列上
                () -> assertNull(columns.get(0).getColumnComment()),
                () -> assertEquals("dict_customer", params[0]),
                () -> assertEquals("e2e_dict", params[1])
        );
    }

    /** 扩展属性是库内目录视图，必须限定到目标库，否则只查到当前连接库（通常是 master）。 */
    @Test
    void qualifiesCatalogSoItDoesNotReadMasterInstead() throws SQLException {
        String[] sql = new String[1];
        Connection conn = connectionReturning(List.of(), sql, new String[2]);

        service.applySqlServerComments(conn, "testdb", "dbo", "t", new TableVO(), new ArrayList<>());

        assertAll(
                () -> assertTrue(sql[0].contains("[testdb].sys.extended_properties"), sql[0]),
                () -> assertTrue(sql[0].contains("[testdb].sys.tables"), sql[0]),
                () -> assertTrue(sql[0].contains("MS_Description"), sql[0])
        );
    }

    /** schema 缺省时回落 dbo，和 effectiveSqlServerSchema 的既有口径一致。 */
    @Test
    void defaultsSchemaToDbo() throws SQLException {
        String[] params = new String[2];
        Connection conn = connectionReturning(List.of(), new String[1], params);

        service.applySqlServerComments(conn, "testdb", null, "t", new TableVO(), new ArrayList<>());

        assertEquals("dbo", params[1]);
    }

    /** 权限不足读不到 sys.extended_properties 时只降级掉注释，不能让整个表详情 500。 */
    @Test
    void swallowsFailureSoTableDetailStillWorks() throws SQLException {
        Connection conn = mock(Connection.class);
        when(conn.prepareStatement(anyString())).thenThrow(new SQLException("permission denied"));
        TableVO table = new TableVO();

        assertDoesNotThrow(() ->
                service.applySqlServerComments(conn, "testdb", "dbo", "t", table, new ArrayList<>()));
        assertNull(table.getTableComment());
    }

    @Test
    void skipsWorkEntirelyWithoutTableName() throws SQLException {
        Connection conn = mock(Connection.class);

        service.applySqlServerComments(conn, "testdb", "dbo", "  ", new TableVO(), new ArrayList<>());

        verify(conn, never()).prepareStatement(anyString());
    }
}
