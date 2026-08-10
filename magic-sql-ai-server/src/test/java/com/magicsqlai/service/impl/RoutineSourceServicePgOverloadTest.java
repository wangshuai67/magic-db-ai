package com.magicsqlai.service.impl;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.vo.RoutineSourceVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * PostgreSQL 同名重载函数源码定位测试。
 *
 * <p>覆盖签名归一化、按签名精确匹配、未指定签名时列出全部重载三条路径。
 * 不依赖数据库连接：直接对 selectPgOverload 传入模拟的 pg_proc 查询结果。
 */
@DisplayName("RoutineSourceServiceImpl PostgreSQL 重载定位")
class RoutineSourceServicePgOverloadTest {

    private RoutineSourceServiceImpl service;

    @BeforeEach
    void setUp() {
        service = new RoutineSourceServiceImpl(null, null, null);
    }

    private Map<String, Object> row(long oid, String identityArgs, String argTypes, String source) {
        Map<String, Object> map = new LinkedHashMap<>();
        map.put("oid", oid);
        map.put("identity_args", identityArgs);
        map.put("arg_types", argTypes);
        map.put("source", source);
        return map;
    }

    // ---------- 单个匹配 ----------

    @Test
    void testSingleRoutine_noSignature_returnsSource() {
        List<Map<String, Object>> rows = List.of(
                row(1L, "a integer", "integer", "CREATE FUNCTION f(a integer) ..."));
        RoutineSourceVO vo = service.selectPgOverload(rows, "public", "f", null);

        assertThat(vo.getSource()).isEqualTo("CREATE FUNCTION f(a integer) ...");
        assertThat(vo.isEditable()).isFalse();
        assertThat(vo.getDbType()).isEqualTo("POSTGRESQL");
        assertThat(vo.getReadOnlyReason()).contains("只读");
    }

    @Test
    void testSingleRoutine_blankSource_returnsEmptyWithReason() {
        List<Map<String, Object>> rows = List.of(row(1L, "", "", "   "));
        RoutineSourceVO vo = service.selectPgOverload(rows, "public", "f", null);

        assertThat(vo.getSource()).isEmpty();
        assertThat(vo.getReadOnlyReason()).isEqualTo("数据库未返回源码");
    }

    @Test
    void testSingleRoutine_nullSource_returnsEmpty() {
        List<Map<String, Object>> rows = List.of(row(1L, "", "", null));
        RoutineSourceVO vo = service.selectPgOverload(rows, "public", "f", null);

        assertThat(vo.getSource()).isEmpty();
    }

    // ---------- 按签名精确匹配 ----------

    @Test
    void testTwoOverloads_signatureMatchesFirst() {
        List<Map<String, Object>> rows = List.of(
                row(1L, "a integer", "integer", "DEF_INT"),
                row(2L, "a text", "text", "DEF_TEXT"));

        assertThat(service.selectPgOverload(rows, "public", "f", "integer").getSource())
                .isEqualTo("DEF_INT");
    }

    @Test
    void testTwoOverloads_signatureMatchesSecond() {
        List<Map<String, Object>> rows = List.of(
                row(1L, "a integer", "integer", "DEF_INT"),
                row(2L, "a text", "text", "DEF_TEXT"));

        assertThat(service.selectPgOverload(rows, "public", "f", "text").getSource())
                .isEqualTo("DEF_TEXT");
    }

    @Test
    void testOverload_signatureMatchesByArgTypesWhenIdentityHasNames() {
        // identity_args 带参数名，arg_types 只有类型，用类型签名也能命中
        List<Map<String, Object>> rows = List.of(
                row(1L, "p_id integer, p_name text", "integer, text", "DEF_A"),
                row(2L, "p_id bigint", "bigint", "DEF_B"));

        assertThat(service.selectPgOverload(rows, "public", "f", "integer, text").getSource())
                .isEqualTo("DEF_A");
    }

    @Test
    void testOverload_signatureWithFunctionNameWrapper() {
        List<Map<String, Object>> rows = List.of(
                row(1L, "a integer", "integer", "DEF_INT"),
                row(2L, "a text", "text", "DEF_TEXT"));

        assertThat(service.selectPgOverload(rows, "public", "f", "f(text)").getSource())
                .isEqualTo("DEF_TEXT");
    }

    @Test
    void testOverload_signatureTypeAliasMatch() {
        List<Map<String, Object>> rows = List.of(
                row(1L, "a integer", "integer", "DEF_INT"),
                row(2L, "a character varying", "character varying", "DEF_VARCHAR"));

        assertThat(service.selectPgOverload(rows, "public", "f", "varchar").getSource())
                .isEqualTo("DEF_VARCHAR");
        assertThat(service.selectPgOverload(rows, "public", "f", "int4").getSource())
                .isEqualTo("DEF_INT");
    }

    @Test
    void testOverload_zeroArgSignatureMatchesNoArgRoutine() {
        List<Map<String, Object>> rows = List.of(
                row(1L, "", "", "DEF_NOARG"),
                row(2L, "a integer", "integer", "DEF_INT"));

        assertThat(service.selectPgOverload(rows, "public", "f", "()").getSource())
                .isEqualTo("DEF_NOARG");
    }

    @Test
    void testSingleRoutine_withSignatureMismatch_throws() {
        List<Map<String, Object>> rows = List.of(row(1L, "a integer", "integer", "DEF_INT"));

        assertThatThrownBy(() -> service.selectPgOverload(rows, "public", "f", "text"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("未找到匹配签名的重载")
                .hasMessageContaining("f(text)")
                .hasMessageContaining("可用重载");
    }

    @Test
    void testOverload_signatureMismatch_listsAvailableOverloads() {
        List<Map<String, Object>> rows = List.of(
                row(1L, "a integer", "integer", "DEF_INT"),
                row(2L, "a text", "text", "DEF_TEXT"));

        assertThatThrownBy(() -> service.selectPgOverload(rows, "public", "f", "boolean"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("f(a integer)")
                .hasMessageContaining("f(a text)");
    }

    // ---------- 未指定签名时列出全部 ----------

    @Test
    void testTwoOverloads_noSignature_returnsAllDefinitions() {
        List<Map<String, Object>> rows = List.of(
                row(1L, "a integer", "integer", "DEF_INT"),
                row(2L, "a text", "text", "DEF_TEXT"));

        RoutineSourceVO vo = service.selectPgOverload(rows, "public", "f", null);

        assertThat(vo.getSource())
                .contains("DEF_INT")
                .contains("DEF_TEXT")
                .contains("重载 1/2: public.f(a integer)")
                .contains("重载 2/2: public.f(a text)");
        assertThat(vo.getReadOnlyReason()).contains("2 个重载").contains("argSignature");
        assertThat(vo.isEditable()).isFalse();
    }

    @Test
    void testThreeOverloads_noSignature_returnsAllThree() {
        List<Map<String, Object>> rows = List.of(
                row(1L, "", "", "DEF_A"),
                row(2L, "a integer", "integer", "DEF_B"),
                row(3L, "a integer, b text", "integer, text", "DEF_C"));

        RoutineSourceVO vo = service.selectPgOverload(rows, "public", "f", "");

        assertThat(vo.getSource()).contains("DEF_A").contains("DEF_B").contains("DEF_C");
        assertThat(vo.getReadOnlyReason()).contains("3 个重载");
    }

    // ---------- 签名归一化 ----------

    @Test
    void testNormalizeSignature_basics() {
        assertThat(service.normalizePgArgSignature("integer, text")).isEqualTo("integer,text");
        assertThat(service.normalizePgArgSignature("  INTEGER ,  TEXT  ")).isEqualTo("integer,text");
        assertThat(service.normalizePgArgSignature("f(integer, text)")).isEqualTo("integer,text");
        assertThat(service.normalizePgArgSignature("")).isEmpty();
        assertThat(service.normalizePgArgSignature(null)).isEmpty();
        assertThat(service.normalizePgArgSignature("()")).isEmpty();
    }

    @Test
    void testNormalizeSignature_stripsParamNamesModes() {
        assertThat(service.normalizePgArgSignature("INOUT a integer, OUT b text"))
                .isEqualTo("a integer,b text");
        assertThat(service.normalizePgArgSignature("VARIADIC arr integer[]"))
                .isEqualTo("arr integer[]");
    }

    @Test
    void testNormalizeSignature_typeAliases() {
        assertThat(service.normalizePgArgSignature("int, int8, bool, varchar"))
                .isEqualTo("integer,bigint,boolean,character varying");
        assertThat(service.normalizePgArgSignature("float8, decimal, timestamptz"))
                .isEqualTo("double precision,numeric,timestamp with time zone");
    }

    @Test
    void testNormalizeSignature_keepsTypeModifiers() {
        // numeric(10,2) 的括号是类型修饰符，不能当成 name(...) 剥掉
        assertThat(service.normalizePgArgSignature("numeric(10,2)")).isEqualTo("numeric(10,2)");
        assertThat(service.normalizePgArgSignature("f(numeric(10,2))")).isEqualTo("numeric(10,2)");
        assertThat(service.normalizePgArgSignature("varchar(255), int")).isEqualTo("varchar(255),integer");
    }

    // ---------- objectName 拆分 ----------

    @Test
    void testStripArgSignature() {
        assertThat(service.stripPgArgSignature("f(integer, text)")).isEqualTo("f");
        assertThat(service.stripPgArgSignature("f")).isEqualTo("f");
        assertThat(service.stripPgArgSignature("  f  ")).isEqualTo("f");
        assertThat(service.stripPgArgSignature(null)).isEmpty();
    }

    @Test
    void testExtractArgSignature() {
        assertThat(service.extractPgArgSignature("f(integer, text)")).isEqualTo("integer, text");
        assertThat(service.extractPgArgSignature("f()")).isEmpty();
        assertThat(service.extractPgArgSignature("f")).isNull();
        assertThat(service.extractPgArgSignature(null)).isNull();
    }
}
