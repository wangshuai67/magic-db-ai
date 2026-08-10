package com.magicsqlai.service.impl;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * SQL Server 版本比较算术测试
 * 验证 isSqlServerVersionAtLeast 的版本比较逻辑
 */
class RoutineSourceServiceVersionArithmeticTest {

    private final RoutineSourceServiceImpl service = new RoutineSourceServiceImpl(null, null, null);

    // ========== SQL Server 2016 SP1 (13.0.4001) 门槛测试 ==========

    @Test
    void testVersion_2016SP1_exact_shouldAccept() {
        assertThat(service.isSqlServerVersionAtLeast("13.0.4001.0", 13, 0, 4001))
                .isTrue();
    }

    @Test
    void testVersion_2016SP1_justBefore_shouldReject() {
        assertThat(service.isSqlServerVersionAtLeast("13.0.4000.0", 13, 0, 4001))
                .isFalse();
    }

    @Test
    void testVersion_2016RTM_shouldReject() {
        assertThat(service.isSqlServerVersionAtLeast("13.0.1601.5", 13, 0, 4001))
                .isFalse();
    }

    @Test
    void testVersion_2014Latest_shouldReject() {
        assertThat(service.isSqlServerVersionAtLeast("12.0.6024.0", 13, 0, 4001))
                .isFalse();
    }

    @Test
    void testVersion_2017RTM_shouldAccept() {
        assertThat(service.isSqlServerVersionAtLeast("14.0.1000.169", 13, 0, 4001))
                .isTrue();
    }

    @Test
    void testVersion_2019RTM_shouldAccept() {
        assertThat(service.isSqlServerVersionAtLeast("15.0.2000.5", 13, 0, 4001))
                .isTrue();
    }

    @Test
    void testVersion_2022RTM_shouldAccept() {
        assertThat(service.isSqlServerVersionAtLeast("16.0.1000.6", 13, 0, 4001))
                .isTrue();
    }

    // ========== 边界条件测试 ==========

    @Test
    void testVersion_sameMajor_higherMinor_shouldAccept() {
        assertThat(service.isSqlServerVersionAtLeast("13.1.0.0", 13, 0, 4001))
                .isTrue();
    }

    @Test
    void testVersion_sameMajorMinor_higherBuild_shouldAccept() {
        assertThat(service.isSqlServerVersionAtLeast("13.0.5000.0", 13, 0, 4001))
                .isTrue();
    }

    @Test
    void testVersion_sameMajorMinor_lowerBuild_shouldReject() {
        assertThat(service.isSqlServerVersionAtLeast("13.0.2000.0", 13, 0, 4001))
                .isFalse();
    }

    // ========== 格式异常测试 ==========

    @Test
    void testVersion_null_shouldThrow() {
        assertThatThrownBy(() -> service.isSqlServerVersionAtLeast(null, 13, 0, 4001))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("版本字符串不能为空");
    }

    @Test
    void testVersion_empty_shouldThrow() {
        assertThatThrownBy(() -> service.isSqlServerVersionAtLeast("", 13, 0, 4001))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("版本字符串不能为空");
    }

    @Test
    void testVersion_twoSegments_shouldThrow() {
        assertThatThrownBy(() -> service.isSqlServerVersionAtLeast("13.0", 13, 0, 4001))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("版本号格式异常");
    }

    @Test
    void testVersion_nonNumeric_shouldThrow() {
        assertThatThrownBy(() -> service.isSqlServerVersionAtLeast("13.0.abc.0", 13, 0, 4001))
                .isInstanceOf(NumberFormatException.class);
    }

    // ========== 三段式比较完整覆盖 ==========

    @Test
    void testVersion_majorHigher_shouldAcceptRegardlessMinorBuild() {
        // major 更高时，minor/build 无关
        assertThat(service.isSqlServerVersionAtLeast("14.0.0.0", 13, 5, 9999))
                .isTrue();
    }

    @Test
    void testVersion_majorLower_shouldRejectRegardlessMinorBuild() {
        // major 更低时，minor/build 无关
        assertThat(service.isSqlServerVersionAtLeast("12.99.9999.0", 13, 0, 0))
                .isFalse();
    }

    @Test
    void testVersion_majorEqual_minorHigher_shouldAcceptRegardlessBuild() {
        // major 相等，minor 更高时，build 无关
        assertThat(service.isSqlServerVersionAtLeast("13.1.0.0", 13, 0, 9999))
                .isTrue();
    }

    @Test
    void testVersion_majorEqual_minorLower_shouldRejectRegardlessBuild() {
        // major 相等，minor 更低时，build 无关
        assertThat(service.isSqlServerVersionAtLeast("13.0.9999.0", 13, 1, 0))
                .isFalse();
    }

    @Test
    void testVersion_majorMinorEqual_buildEqual_shouldAccept() {
        assertThat(service.isSqlServerVersionAtLeast("13.0.4001.0", 13, 0, 4001))
                .isTrue();
    }

    @Test
    void testVersion_majorMinorEqual_buildOneLower_shouldReject() {
        assertThat(service.isSqlServerVersionAtLeast("13.0.4000.0", 13, 0, 4001))
                .isFalse();
    }

    @Test
    void testVersion_majorMinorEqual_buildOneHigher_shouldAccept() {
        assertThat(service.isSqlServerVersionAtLeast("13.0.4002.0", 13, 0, 4001))
                .isTrue();
    }

    // ========== 现实世界版本示例 ==========

    @Test
    void testVersion_2012SP4_shouldReject() {
        // SQL Server 2012 SP4 = 11.0.7001.0
        assertThat(service.isSqlServerVersionAtLeast("11.0.7001.0", 13, 0, 4001))
                .isFalse();
    }

    @Test
    void testVersion_2016SP2_shouldAccept() {
        // SQL Server 2016 SP2 = 13.0.5026.0
        assertThat(service.isSqlServerVersionAtLeast("13.0.5026.0", 13, 0, 4001))
                .isTrue();
    }

    @Test
    void testVersion_2016SP3_shouldAccept() {
        // SQL Server 2016 SP3 = 13.0.6300.2
        assertThat(service.isSqlServerVersionAtLeast("13.0.6300.2", 13, 0, 4001))
                .isTrue();
    }

    @Test
    void testVersion_fourSegments_shouldWork() {
        // 完整四段式版本号
        assertThat(service.isSqlServerVersionAtLeast("15.0.2000.5", 13, 0, 4001))
                .isTrue();
    }

    @Test
    void testVersion_fiveSegments_shouldWorkIgnoringExtra() {
        // 超过四段的版本号（忽略第四段后的内容）
        assertThat(service.isSqlServerVersionAtLeast("13.0.4001.0.12345", 13, 0, 4001))
                .isTrue();
    }
}
