package com.magicsqlai.service.impl;

import com.magicsqlai.config.DataExportSchemaInitializer;
import com.magicsqlai.config.SqlSafetyConfig;
import com.magicsqlai.mapper.DataExportTaskMapper;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.SqlSafetyGuardService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.math.BigDecimal;
import java.math.BigInteger;
import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.Types;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class DataExportPrecisionTest {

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
    void csvJsonAndInsertKeepExactNumericText() throws Exception {
        BigDecimal decimal = new BigDecimal("12345678901234567890.123456789012345678");
        BigDecimal scaled = new BigDecimal("1.230000000000000000");
        BigInteger integer = new BigInteger("123456789012345678901234567890");

        assertEquals("12345678901234567890.123456789012345678", invoke("csvValue", new Class<?>[]{Object.class}, decimal));
        assertEquals("1000", invoke("csvValue", new Class<?>[]{Object.class}, new BigDecimal("1E+3")));
        assertEquals("12345678901234567890.123456789012345678", invoke("sqlValue", new Class<?>[]{Object.class, String.class}, decimal, "POSTGRESQL"));
        assertEquals("TRUE", invoke("sqlValue", new Class<?>[]{Object.class, String.class}, true, "POSTGRESQL"));
        assertEquals("FALSE", invoke("sqlValue", new Class<?>[]{Object.class, String.class}, false, "GREENPLUM"));
        assertEquals("1", invoke("sqlValue", new Class<?>[]{Object.class, String.class}, true, "MYSQL"));
        assertEquals("0", invoke("sqlValue", new Class<?>[]{Object.class, String.class}, false, "SQLSERVER"));

        String json = (String) invoke("buildJsonLine", new Class<?>[]{List.class, List.class},
                List.of("decimal", "scaled", "big_integer", "unsafe_long", "integer", "double", "nil"),
                java.util.Arrays.asList(decimal, scaled, integer, 9007199254740993L, 7, 2.5d, null));
        assertEquals("{\"decimal\":\"12345678901234567890.123456789012345678\","
                + "\"scaled\":\"1.230000000000000000\","
                + "\"big_integer\":\"123456789012345678901234567890\","
                + "\"unsafe_long\":\"9007199254740993\","
                + "\"integer\":7,\"double\":2.5,\"nil\":null}", json);
    }

    @Test
    void safeValuePreservesTimestampAndTimeMicrosAndTimestamptzOffset() throws Exception {
        ResultSet timestampRs = resultSet(java.sql.Timestamp.valueOf("2026-09-12 13:45:57.123456"), Types.TIMESTAMP);
        assertEquals("2026-09-12 13:45:57.123456", safeValue(timestampRs));

        ResultSet timeRs = resultSet(java.sql.Time.valueOf("13:45:57"), Types.TIME);
        when(timeRs.getObject(1, LocalTime.class)).thenReturn(LocalTime.parse("13:45:57.123456"));
        assertEquals("13:45:57.123456", safeValue(timeRs));

        ResultSet timestamptzRs = resultSet(java.sql.Timestamp.valueOf("2026-09-12 05:45:57.123456"), Types.TIMESTAMP_WITH_TIMEZONE);
        OffsetDateTime offset = OffsetDateTime.parse("2026-09-12T13:45:57.123456+08:00");
        when(timestamptzRs.getObject(1, OffsetDateTime.class)).thenReturn(offset);
        assertEquals("2026-09-12 13:45:57.123456+08:00", safeValue(timestamptzRs));
    }

    private ResultSet resultSet(Object value, int jdbcType) throws Exception {
        ResultSet rs = mock(ResultSet.class);
        ResultSetMetaData meta = mock(ResultSetMetaData.class);
        when(rs.getObject(1)).thenReturn(value);
        when(rs.getMetaData()).thenReturn(meta);
        when(meta.getColumnType(1)).thenReturn(jdbcType);
        return rs;
    }

    private Object safeValue(ResultSet rs) throws Exception {
        return invoke("safeValue", new Class<?>[]{ResultSet.class, int.class}, rs, 1);
    }

    private Object invoke(String name, Class<?>[] parameterTypes, Object... args) throws Exception {
        Method method = DataExportServiceImpl.class.getDeclaredMethod(name, parameterTypes);
        method.setAccessible(true);
        return method.invoke(service, args);
    }
}
