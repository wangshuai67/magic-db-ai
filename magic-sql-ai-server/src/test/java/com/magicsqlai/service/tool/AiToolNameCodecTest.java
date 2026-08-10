package com.magicsqlai.service.tool;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 工具名编解码回归测试。
 *
 * <p>护栏来源于线上真实故障：内部工具名带点号直接发给 DeepSeek，网关返回
 * {@code 400 Invalid 'tools[0].function.name': ... pattern '^[a-zA-Z0-9_-]+$'}，
 * 导致所有启用工具的 Agent run（查询并回答 / 高级 Agent / 查看表结构 / 执行并解释）
 * 在第一次模型调用就失败。
 */
class AiToolNameCodecTest {

    /** 当前注册的四个工具，全部带点号 —— 正是触发 400 的输入 */
    private static final String[] REAL_TOOL_NAMES = {
            "metadata.tables",
            "metadata.table_detail",
            "sql.execute_select",
            "sql.explain"
    };

    @ParameterizedTest
    @ValueSource(strings = {
            "metadata.tables",
            "metadata.table_detail",
            "sql.execute_select",
            "sql.explain"
    })
    @DisplayName("真实工具名编码后必须满足 OpenAI 的 ^[a-zA-Z0-9_-]+$")
    void wireNamesMustSatisfyOpenAiPattern(String internal) {
        String wire = AiToolNameCodec.toWire(internal);

        assertThat(wire).doesNotContain(".");
        assertThat(AiToolNameCodec.isValidWireName(wire))
                .as("线上名 %s 必须通过 OpenAI 函数名校验", wire)
                .isTrue();
    }

    @Test
    @DisplayName("编码使用双下划线，且与内部单下划线不冲突")
    void wireEncodingUsesDoubleUnderscore() {
        assertThat(AiToolNameCodec.toWire("metadata.tables")).isEqualTo("metadata__tables");
        assertThat(AiToolNameCodec.toWire("sql.execute_select")).isEqualTo("sql__execute_select");
        assertThat(AiToolNameCodec.toWire("metadata.table_detail")).isEqualTo("metadata__table_detail");
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "metadata.tables",
            "metadata.table_detail",
            "sql.execute_select",
            "sql.explain"
    })
    @DisplayName("编解码可逆：注册表按内部名查找，不可失真")
    void roundTripIsLossless(String internal) {
        assertThat(AiToolNameCodec.toInternal(AiToolNameCodec.toWire(internal)))
                .isEqualTo(internal);
    }

    @Test
    @DisplayName("解码对已是内部名的输入幂等（网关原样透传点号名时不能二次破坏）")
    void decodeIsIdempotentForInternalNames() {
        for (String internal : REAL_TOOL_NAMES) {
            assertThat(AiToolNameCodec.toInternal(internal)).isEqualTo(internal);
        }
    }

    @Test
    @DisplayName("单下划线名不受影响，避免误伤 execute_select 这类段内下划线")
    void singleUnderscoreNamesUnchanged() {
        assertThat(AiToolNameCodec.toWire("execute_select")).isEqualTo("execute_select");
        assertThat(AiToolNameCodec.toInternal("execute_select")).isEqualTo("execute_select");
    }

    @Test
    @DisplayName("null / 空串安全透传")
    void handlesNullAndEmpty() {
        assertThat(AiToolNameCodec.toWire(null)).isNull();
        assertThat(AiToolNameCodec.toInternal(null)).isNull();
        assertThat(AiToolNameCodec.toWire("")).isEmpty();
        assertThat(AiToolNameCodec.toInternal("")).isEmpty();
    }

    @Test
    @DisplayName("非法字符能被 isValidWireName 识别")
    void detectsInvalidWireNames() {
        assertThat(AiToolNameCodec.isValidWireName("metadata.tables")).isFalse();
        assertThat(AiToolNameCodec.isValidWireName("has space")).isFalse();
        assertThat(AiToolNameCodec.isValidWireName("中文名")).isFalse();
        assertThat(AiToolNameCodec.isValidWireName(null)).isFalse();
        assertThat(AiToolNameCodec.isValidWireName("")).isFalse();
        assertThat(AiToolNameCodec.isValidWireName("ok_name-1")).isTrue();
    }
}
