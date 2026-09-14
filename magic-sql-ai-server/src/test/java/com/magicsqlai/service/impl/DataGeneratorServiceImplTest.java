package com.magicsqlai.service.impl;

import com.magicsqlai.dto.DataGeneratorDTO;
import com.magicsqlai.service.DataGeneratorService;
import com.magicsqlai.vo.TableVO;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;

import java.lang.reflect.Method;
import java.sql.SQLException;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

/**
 * 数据生成器服务测试
 * 重点测试类型推断逻辑和数值范围边界
 */
@SpringBootTest
@ActiveProfiles("test")
class DataGeneratorServiceImplTest {

    @Autowired
    private DataGeneratorService dataGeneratorService;

    /**
     * 测试 tinyint 类型推断：范围应为 0~255
     */
    @Test
    void inferRuleFromColumn_tinyint_shouldHaveRange0To255() throws Exception {
        Method method = DataGeneratorServiceImpl.class.getDeclaredMethod(
                "inferRuleFromColumn", TableVO.ColumnVO.class, DataGeneratorDTO.ColumnRule.class);
        method.setAccessible(true);

        TableVO.ColumnVO col = new TableVO.ColumnVO();
        col.setColumnName("score");
        col.setDataType("TINYINT");
        col.setNullable(true);

        DataGeneratorDTO.ColumnRule rule = new DataGeneratorDTO.ColumnRule();
        rule.setParams(new java.util.HashMap<>());

        method.invoke(dataGeneratorService, col, rule);

        assertEquals("RANDOM_INT", rule.getRuleType());
        assertEquals("0", rule.getParams().get("min"));
        assertEquals("255", rule.getParams().get("max"));
    }

    @Test
    void inferRuleFromColumn_statusTinyint_shouldUseDictionary01() throws Exception {
        Method method = DataGeneratorServiceImpl.class.getDeclaredMethod(
                "inferRuleFromColumn", TableVO.ColumnVO.class, DataGeneratorDTO.ColumnRule.class);
        method.setAccessible(true);

        TableVO.ColumnVO col = new TableVO.ColumnVO();
        col.setColumnName("status");
        col.setDataType("TINYINT");
        col.setNullable(true);

        DataGeneratorDTO.ColumnRule rule = new DataGeneratorDTO.ColumnRule();
        rule.setParams(new java.util.HashMap<>());

        method.invoke(dataGeneratorService, col, rule);

        assertEquals("DICTIONARY", rule.getRuleType());
        assertEquals("0,1", rule.getParams().get("values"));
    }

    /**
     * 测试 smallint 类型推断：范围应为 0~32767
     */
    @Test
    void inferRuleFromColumn_smallint_shouldHaveRange0To32767() throws Exception {
        Method method = DataGeneratorServiceImpl.class.getDeclaredMethod(
                "inferRuleFromColumn", TableVO.ColumnVO.class, DataGeneratorDTO.ColumnRule.class);
        method.setAccessible(true);

        TableVO.ColumnVO col = new TableVO.ColumnVO();
        col.setColumnName("type_code");
        col.setDataType("SMALLINT");
        col.setNullable(true);

        DataGeneratorDTO.ColumnRule rule = new DataGeneratorDTO.ColumnRule();
        rule.setParams(new java.util.HashMap<>());

        method.invoke(dataGeneratorService, col, rule);

        assertEquals("RANDOM_INT", rule.getRuleType());
        assertEquals("0", rule.getParams().get("min"));
        assertEquals("32767", rule.getParams().get("max"));
    }

    /**
     * 测试 mediumint 类型推断：应与 smallint 相同范围 0~32767（安全边界）
     */
    @Test
    void inferRuleFromColumn_mediumint_shouldHaveRange0To32767() throws Exception {
        Method method = DataGeneratorServiceImpl.class.getDeclaredMethod(
                "inferRuleFromColumn", TableVO.ColumnVO.class, DataGeneratorDTO.ColumnRule.class);
        method.setAccessible(true);

        TableVO.ColumnVO col = new TableVO.ColumnVO();
        col.setColumnName("mid_value");
        col.setDataType("MEDIUMINT");
        col.setNullable(true);

        DataGeneratorDTO.ColumnRule rule = new DataGeneratorDTO.ColumnRule();
        rule.setParams(new java.util.HashMap<>());

        method.invoke(dataGeneratorService, col, rule);

        assertEquals("RANDOM_INT", rule.getRuleType());
        assertEquals("0", rule.getParams().get("min"));
        assertEquals("32767", rule.getParams().get("max"));
    }

    /**
     * 测试 int 类型推断：范围应为 1~100000
     */
    @Test
    void inferRuleFromColumn_int_shouldHaveRange1To100000() throws Exception {
        Method method = DataGeneratorServiceImpl.class.getDeclaredMethod(
                "inferRuleFromColumn", TableVO.ColumnVO.class, DataGeneratorDTO.ColumnRule.class);
        method.setAccessible(true);

        TableVO.ColumnVO col = new TableVO.ColumnVO();
        col.setColumnName("order_type");
        col.setDataType("INT");
        col.setNullable(true);

        DataGeneratorDTO.ColumnRule rule = new DataGeneratorDTO.ColumnRule();
        rule.setParams(new java.util.HashMap<>());

        method.invoke(dataGeneratorService, col, rule);

        assertEquals("RANDOM_INT", rule.getRuleType());
        assertEquals("1", rule.getParams().get("min"));
        assertEquals("100000", rule.getParams().get("max"));
    }

    /**
     * 测试 year 类型推断：范围应为 1901~2155
     */
    @Test
    void inferRuleFromColumn_year_shouldHaveRange1901To2155() throws Exception {
        Method method = DataGeneratorServiceImpl.class.getDeclaredMethod(
                "inferRuleFromColumn", TableVO.ColumnVO.class, DataGeneratorDTO.ColumnRule.class);
        method.setAccessible(true);

        TableVO.ColumnVO col = new TableVO.ColumnVO();
        col.setColumnName("birth_year");
        col.setDataType("YEAR");
        col.setNullable(true);

        DataGeneratorDTO.ColumnRule rule = new DataGeneratorDTO.ColumnRule();
        rule.setParams(new java.util.HashMap<>());

        method.invoke(dataGeneratorService, col, rule);

        assertEquals("RANDOM_INT", rule.getRuleType());
        assertEquals("1901", rule.getParams().get("min"));
        assertEquals("2155", rule.getParams().get("max"));
    }

    /**
     * 测试 blob 类型推断：应为 FIXED 空值
     */
    @Test
    void inferRuleFromColumn_blob_shouldBeFixedEmpty() throws Exception {
        Method method = DataGeneratorServiceImpl.class.getDeclaredMethod(
                "inferRuleFromColumn", TableVO.ColumnVO.class, DataGeneratorDTO.ColumnRule.class);
        method.setAccessible(true);

        TableVO.ColumnVO col = new TableVO.ColumnVO();
        col.setColumnName("content");
        col.setDataType("BLOB");
        col.setNullable(true);

        DataGeneratorDTO.ColumnRule rule = new DataGeneratorDTO.ColumnRule();
        rule.setParams(new java.util.HashMap<>());

        method.invoke(dataGeneratorService, col, rule);

        assertEquals("FIXED", rule.getRuleType());
        assertEquals("", rule.getParams().get("value"));
    }

    /**
     * 测试 text 类型推断：应为 RANDOM_NAME
     */
    @Test
    void inferRuleFromColumn_text_shouldBeRandomName() throws Exception {
        Method method = DataGeneratorServiceImpl.class.getDeclaredMethod(
                "inferRuleFromColumn", TableVO.ColumnVO.class, DataGeneratorDTO.ColumnRule.class);
        method.setAccessible(true);

        TableVO.ColumnVO col = new TableVO.ColumnVO();
        col.setColumnName("description");
        col.setDataType("TEXT");
        col.setNullable(true);

        DataGeneratorDTO.ColumnRule rule = new DataGeneratorDTO.ColumnRule();
        rule.setParams(new java.util.HashMap<>());

        method.invoke(dataGeneratorService, col, rule);

        assertEquals("RANDOM_NAME", rule.getRuleType());
    }

    /**
     * 测试 json 类型推断：应为 RANDOM_NAME
     */
    @Test
    void inferRuleFromColumn_json_shouldBeRandomName() throws Exception {
        Method method = DataGeneratorServiceImpl.class.getDeclaredMethod(
                "inferRuleFromColumn", TableVO.ColumnVO.class, DataGeneratorDTO.ColumnRule.class);
        method.setAccessible(true);

        TableVO.ColumnVO col = new TableVO.ColumnVO();
        col.setColumnName("extra");
        col.setDataType("JSON");
        col.setNullable(true);

        DataGeneratorDTO.ColumnRule rule = new DataGeneratorDTO.ColumnRule();
        rule.setParams(new java.util.HashMap<>());

        method.invoke(dataGeneratorService, col, rule);

        assertEquals("RANDOM_NAME", rule.getRuleType());
    }

    /**
     * 测试 time 类型推断：应为 FIXED 时间值
     */
    @Test
    void inferRuleFromColumn_time_shouldBeFixedTime() throws Exception {
        Method method = DataGeneratorServiceImpl.class.getDeclaredMethod(
                "inferRuleFromColumn", TableVO.ColumnVO.class, DataGeneratorDTO.ColumnRule.class);
        method.setAccessible(true);

        TableVO.ColumnVO col = new TableVO.ColumnVO();
        col.setColumnName("start_time");
        col.setDataType("TIME");
        col.setNullable(true);

        DataGeneratorDTO.ColumnRule rule = new DataGeneratorDTO.ColumnRule();
        rule.setParams(new java.util.HashMap<>());

        method.invoke(dataGeneratorService, col, rule);

        assertEquals("FIXED", rule.getRuleType());
        assertEquals("12:00:00", rule.getParams().get("value"));
    }

    /**
     * 测试 enum 类型推断：应为 DICTIONARY
     */
    @Test
    void inferRuleFromColumn_enum_shouldBeDictionary() throws Exception {
        Method method = DataGeneratorServiceImpl.class.getDeclaredMethod(
                "inferRuleFromColumn", TableVO.ColumnVO.class, DataGeneratorDTO.ColumnRule.class);
        method.setAccessible(true);

        TableVO.ColumnVO col = new TableVO.ColumnVO();
        col.setColumnName("gender");
        col.setDataType("ENUM");
        col.setNullable(true);

        DataGeneratorDTO.ColumnRule rule = new DataGeneratorDTO.ColumnRule();
        rule.setParams(new java.util.HashMap<>());

        method.invoke(dataGeneratorService, col, rule);

        assertEquals("DICTIONARY", rule.getRuleType());
        assertEquals("0,1", rule.getParams().get("values"));
    }

    @Test
    void inferRuleFromColumn_enumWithValues_shouldUseTypeValues() throws Exception {
        Method method = DataGeneratorServiceImpl.class.getDeclaredMethod(
                "inferRuleFromColumn", TableVO.ColumnVO.class, DataGeneratorDTO.ColumnRule.class);
        method.setAccessible(true);

        TableVO.ColumnVO col = new TableVO.ColumnVO();
        col.setColumnName("status");
        col.setDataType("ENUM('pending','done')");
        col.setNullable(true);

        DataGeneratorDTO.ColumnRule rule = new DataGeneratorDTO.ColumnRule();
        rule.setParams(new java.util.HashMap<>());

        method.invoke(dataGeneratorService, col, rule);

        assertEquals("DICTIONARY", rule.getRuleType());
        assertEquals("pending,done", rule.getParams().get("values"));
    }

    /**
     * 测试 bool 类型推断：应为 BOOLEAN，不是 RANDOM_INT
     */
    @Test
    void inferRuleFromColumn_bool_shouldBeDictionary01() throws Exception {
        Method method = DataGeneratorServiceImpl.class.getDeclaredMethod(
                "inferRuleFromColumn", TableVO.ColumnVO.class, DataGeneratorDTO.ColumnRule.class);
        method.setAccessible(true);

        TableVO.ColumnVO col = new TableVO.ColumnVO();
        col.setColumnName("is_active");
        col.setDataType("BOOLEAN");
        col.setNullable(true);

        DataGeneratorDTO.ColumnRule rule = new DataGeneratorDTO.ColumnRule();
        rule.setParams(new java.util.HashMap<>());

        method.invoke(dataGeneratorService, col, rule);

        assertEquals("BOOLEAN", rule.getRuleType());
    }

    /**
     * 测试生成的 tinyint 值不会超出范围（0~255）
     */
    @Test
    void generateValue_tinyintRange_shouldNotExceed255() throws Exception {
        Method method = DataGeneratorServiceImpl.class.getDeclaredMethod(
                "generateValue", DataGeneratorDTO.ColumnRule.class, int.class, int.class,
                java.util.Random.class, Map.class);
        method.setAccessible(true);

        DataGeneratorDTO.ColumnRule rule = new DataGeneratorDTO.ColumnRule();
        rule.setColumnName("status");
        rule.setRuleType("RANDOM_INT");
        rule.setParams(new java.util.HashMap<>(Map.of("min", "0", "max", "255")));
        rule.setNullable(true);

        java.util.Random rnd = new java.util.Random(42);
        for (int i = 0; i < 1000; i++) {
            Object val = method.invoke(dataGeneratorService, rule, i, 0, rnd, new java.util.HashMap<>());
            assertNotNull(val);
            assertTrue(val instanceof Long);
            long v = (Long) val;
            assertTrue(v >= 0 && v <= 255,
                    "Generated value " + v + " is out of tinyint range [0, 255]");
        }
    }

    /**
     * 测试生成的小整数不会超出 smallint 范围
     */
    @Test
    void generateValue_smallintRange_shouldNotExceed32767() throws Exception {
        Method method = DataGeneratorServiceImpl.class.getDeclaredMethod(
                "generateValue", DataGeneratorDTO.ColumnRule.class, int.class, int.class,
                java.util.Random.class, Map.class);
        method.setAccessible(true);

        DataGeneratorDTO.ColumnRule rule = new DataGeneratorDTO.ColumnRule();
        rule.setColumnName("type_code");
        rule.setRuleType("RANDOM_INT");
        rule.setParams(new java.util.HashMap<>(Map.of("min", "0", "max", "32767")));
        rule.setNullable(true);

        java.util.Random rnd = new java.util.Random(42);
        for (int i = 0; i < 1000; i++) {
            Object val = method.invoke(dataGeneratorService, rule, i, 0, rnd, new java.util.HashMap<>());
            assertNotNull(val);
            assertTrue(val instanceof Long);
            long v = (Long) val;
            assertTrue(v >= 0 && v <= 32767,
                    "Generated value " + v + " is out of smallint range [0, 32767]");
        }
    }

    /**
     * 父表自动填充失败时,不得伪造 1..N 作为有效外键值(否则子表产生孤儿行)。
     * 用 H2 建一个带额外 NOT NULL 列的父表,只插引用列必然失败 → 应返回空列表。
     */
    @Test
    void generateParentTableData_insertFails_returnsEmptyNotFakeSequence() throws Exception {
        var ds = new org.springframework.jdbc.datasource.SingleConnectionDataSource(
                "jdbc:h2:mem:gen_orphan_" + System.nanoTime() + ";DB_CLOSE_DELAY=-1;MODE=MYSQL",
                "sa", "", true);
        try {
            var jdbc = new org.springframework.jdbc.core.JdbcTemplate(ds);
            // 父表 dept(id 引用列, name NOT NULL 无默认) → 只插 id 会因 name 违反 NOT NULL 失败
            jdbc.execute("CREATE TABLE \"dept\" (\"id\" INT PRIMARY KEY, \"name\" VARCHAR(50) NOT NULL)");

            Method m = DataGeneratorServiceImpl.class.getDeclaredMethod(
                    "generateParentTableData", org.springframework.jdbc.core.JdbcTemplate.class,
                    String.class, String.class, String.class, int.class);
            m.setAccessible(true);

            @SuppressWarnings("unchecked")
            List<Object> values = (List<Object>) m.invoke(
                    dataGeneratorService, jdbc, "MYSQL", "dept", "id", 5);

            assertTrue(values.isEmpty(),
                    "父表插入失败时应返回空,不能伪造外键值,实际: " + values);
            // 确认父表确实没有数据
            Integer cnt = jdbc.queryForObject("SELECT COUNT(*) FROM \"dept\"", Integer.class);
            assertEquals(0, cnt);
        } finally {
            ds.destroy();
        }
    }

    // ==================== Oracle / DM 的 NUMBER 方言 ====================

    private DataGeneratorDTO.ColumnRule inferFor(
            String columnName, String dataType, Integer columnSize, Integer decimalDigits, boolean pk)
            throws Exception {
        Method method = DataGeneratorServiceImpl.class.getDeclaredMethod(
                "inferRuleFromColumn", TableVO.ColumnVO.class, DataGeneratorDTO.ColumnRule.class);
        method.setAccessible(true);

        TableVO.ColumnVO col = new TableVO.ColumnVO();
        col.setColumnName(columnName);
        col.setDataType(dataType);
        col.setColumnSize(columnSize);
        col.setDecimalDigits(decimalDigits);
        col.setNullable(false);
        col.setPrimaryKey(pk);

        DataGeneratorDTO.ColumnRule rule = new DataGeneratorDTO.ColumnRule();
        rule.setParams(new java.util.HashMap<>());
        method.invoke(dataGeneratorService, col, rule);
        return rule;
    }

    /**
     * 回归：Oracle 的整数列是 NUMBER(9)，JDBC 的 TYPE_NAME 只有 "NUMBER"，
     * 既不含 int 也不含 numeric。修复前会掉到 RANDOM_NAME 兜底，
     * 往 NUMBER 列插中文姓名 → ORA-01722: 无效数字。
     */
    @Test
    void inferRuleFromColumn_oracleNumberScale0_shouldBeRandomIntNotName() throws Exception {
        DataGeneratorDTO.ColumnRule rule = inferFor("GEN_QTY", "NUMBER", 9, 0, false);

        assertEquals("RANDOM_INT", rule.getRuleType(),
                "NUMBER(9) 必须按整数生成，否则 Oracle 报 ORA-01722");
        assertNotEquals("RANDOM_NAME", rule.getRuleType());
    }

    /** Oracle 主键 NUMBER(9) 应走 SEQUENCE，而不是随机姓名。 */
    @Test
    void inferRuleFromColumn_oracleNumberPrimaryKey_shouldBeSequence() throws Exception {
        DataGeneratorDTO.ColumnRule rule = inferFor("ID", "NUMBER", 9, 0, true);

        assertEquals("SEQUENCE", rule.getRuleType());
        assertEquals("1", rule.getParams().get("start"));
    }

    /** 裸 NUMBER（无精度）Oracle 的 DECIMAL_DIGITS 是 -127，也应当整数处理。 */
    @Test
    void inferRuleFromColumn_oracleBareNumber_shouldBeRandomInt() throws Exception {
        DataGeneratorDTO.ColumnRule rule = inferFor("AMOUNT_RAW", "NUMBER", 0, -127, false);

        assertEquals("RANDOM_INT", rule.getRuleType());
    }

    /** NUMBER(10,2) 有标度，应走小数分支而不是整数。 */
    @Test
    void inferRuleFromColumn_oracleNumberWithScale_shouldBeRandomDecimal() throws Exception {
        DataGeneratorDTO.ColumnRule rule = inferFor("PRICE", "NUMBER", 10, 2, false);

        assertEquals("RANDOM_DECIMAL", rule.getRuleType());
        assertEquals("2", rule.getParams().get("scale"));
    }

    /** 不能顺手把近似数收进整数族：MySQL FLOAT 仍应是小数。 */
    @Test
    void inferRuleFromColumn_floatWithoutScale_shouldStayDecimal() throws Exception {
        DataGeneratorDTO.ColumnRule rule = inferFor("RATIO", "FLOAT", 12, null, false);

        assertEquals("RANDOM_DECIMAL", rule.getRuleType());
    }

    /** DECIMAL(10,0) 标度为 0，按整数生成更贴近语义。 */
    @Test
    void inferRuleFromColumn_decimalScale0_shouldBeRandomInt() throws Exception {
        DataGeneratorDTO.ColumnRule rule = inferFor("QTY", "DECIMAL", 10, 0, false);

        assertEquals("RANDOM_INT", rule.getRuleType());
    }

    /**
     * NUMBER(p) 的上界由精度决定：NUMBER(9) 是 999999999，
     * 不能沿用 int 的 2147483647，否则 Oracle 报 ORA-01438。
     */
    @Test
    void getMaxValueForIntegerType_numberPrecision_shouldUsePowerOfTen() {
        assertEquals(999_999_999L, DataGeneratorServiceImpl.getMaxValueForIntegerType("number", 9));
        assertEquals(99L, DataGeneratorServiceImpl.getMaxValueForIntegerType("number", 2));
        // 真整数类型仍按类型名判定，不受 COLUMN_SIZE 影响
        assertEquals(255L, DataGeneratorServiceImpl.getMaxValueForIntegerType("tinyint", 3));
        assertEquals(Integer.MAX_VALUE, DataGeneratorServiceImpl.getMaxValueForIntegerType("int", 10));
        // 精度取不到时退回按类型名
        assertEquals(Integer.MAX_VALUE, DataGeneratorServiceImpl.getMaxValueForIntegerType("number", null));
    }

    @Test
    void isScaleFreeNumeric_shouldSeparateExactFromApproximate() {
        assertTrue(DataGeneratorServiceImpl.isScaleFreeNumeric("number", 0));
        assertTrue(DataGeneratorServiceImpl.isScaleFreeNumeric("number", -127));
        assertTrue(DataGeneratorServiceImpl.isScaleFreeNumeric("decimal", 0));
        assertFalse(DataGeneratorServiceImpl.isScaleFreeNumeric("number", 2));
        assertFalse(DataGeneratorServiceImpl.isScaleFreeNumeric("float", null),
                "近似数不该被当成整数，否则 FLOAT 列会退化成 RANDOM_INT");
        assertFalse(DataGeneratorServiceImpl.isScaleFreeNumeric("varchar", null));
    }

    /**
     * 布尔规则必须产出 Boolean 而非 0/1 整数：PostgreSQL 的真 BOOLEAN 列拒绝 integer 绑定
     * （ERROR: column "enabled" is of type boolean but expression is of type integer，
     * 2026-09-10 五引擎生成器 e2e 实测）。MySQL TINYINT(1)/SQLServer BIT 对 Boolean
     * 绑定兼容，不受影响。
     */
    @Test
    void generateValue_booleanRule_yieldsBoolean() throws Exception {
        Method method = DataGeneratorServiceImpl.class.getDeclaredMethod(
                "generateValue", DataGeneratorDTO.ColumnRule.class, int.class, int.class,
                java.util.Random.class, Map.class);
        method.setAccessible(true);

        DataGeneratorDTO.ColumnRule rule = new DataGeneratorDTO.ColumnRule();
        rule.setColumnName("enabled");
        rule.setRuleType("BOOLEAN");
        rule.setNullable(false);

        java.util.Random rnd = new java.util.Random(42);
        boolean seenTrue = false;
        boolean seenFalse = false;
        for (int i = 0; i < 200; i++) {
            Object val = method.invoke(dataGeneratorService, rule, i, 0, rnd, new java.util.HashMap<>());
            assertNotNull(val);
            assertTrue(val instanceof Boolean,
                    "BOOLEAN 规则应产出 Boolean，实际 " + val.getClass().getName());
            if ((Boolean) val) seenTrue = true; else seenFalse = true;
        }
        assertTrue(seenTrue && seenFalse, "200 次采样应同时覆盖 true/false");
    }
}
