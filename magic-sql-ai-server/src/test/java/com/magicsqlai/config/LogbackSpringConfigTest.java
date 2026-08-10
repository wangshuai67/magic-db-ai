package com.magicsqlai.config;

import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 实际交付的 logback-spring.xml 结构回归。
 *
 * <p>{@link ErrorLogAppenderTest} 验证的是过滤行为（用同构配置驱动），但那证明不了
 * 真正打进 jar 的这份文件没写错。本类专门盯住几个"写错了不会报错、只会静默失效"的点：</p>
 * <ul>
 *   <li>error.log 的阈值走 {@code app.logging.error-file.threshold}，默认 WARN
 *       —— 默认值若被改成 ERROR，BusinessException / SQLException 会全部消失。</li>
 *   <li>两个文件都必须有滚动策略 —— 此前没有，logs/backend.log 长到了 29 GB。</li>
 *   <li>root 必须挂上 error 文件的 appender，否则文件永远是空的，
 *       而"空文件"恰好会被误读成"后台没问题"。</li>
 * </ul>
 */
class LogbackSpringConfigTest {

    private static final Path CONFIG = Path.of("src/main/resources/logback-spring.xml");
    private static final Path TEST_CONFIG = Path.of("src/test/resources/logback-test.xml");

    private String config() throws Exception {
        assertThat(CONFIG).as("logback-spring.xml 必须存在，否则滚动策略与 error.log 全部失效").exists();
        return Files.readString(CONFIG, StandardCharsets.UTF_8);
    }

    @Test
    void errorFileThresholdIsDrivenByPropertyAndDefaultsToWarn() throws Exception {
        String xml = config();

        assertThat(xml).contains("app.logging.error-file.threshold");
        assertThat(xml)
                .as("默认必须是 WARN：BusinessException 与 SQLException 都记在 WARN，"
                        + "默认 ERROR 会让 error.log 漏掉最有价值的两类问题")
                .containsPattern("source=\"app\\.logging\\.error-file\\.threshold\"\\s+defaultValue=\"WARN\"");
        assertThat(xml).contains("ch.qos.logback.classic.filter.ThresholdFilter");
    }

    @Test
    void errorFilePathIsConfigurableAndDefaultsBesideBackendLog() throws Exception {
        String xml = config();

        assertThat(xml).containsPattern(
                "source=\"app\\.logging\\.error-file\\.name\"\\s+defaultValue=\"\\./logs/error\\.log\"");
    }

    @Test
    void bothFileAppendersHaveRollingPolicy() throws Exception {
        String xml = config();

        // 29GB 事故的直接防线：两个文件都必须滚动
        assertThat(xml).contains("ch.qos.logback.core.rolling.RollingFileAppender");
        assertThat(xml).contains("SizeAndTimeBasedRollingPolicy");
        int rollingPolicies = xml.split("<rollingPolicy", -1).length - 1;
        assertThat(rollingPolicies)
                .as("backend.log 与 error.log 都必须有滚动策略，否则文件无上限增长")
                .isEqualTo(2);
        assertThat(xml).contains("<totalSizeCap>");
        assertThat(xml).contains("<maxFileSize>");
    }

    @Test
    void rootLoggerActuallyReferencesErrorAppender() throws Exception {
        String xml = config();
        String root = xml.substring(xml.indexOf("<root"), xml.indexOf("</root>"));

        assertThat(root)
                .as("root 不挂 error appender 时文件恒为空，会被误读成'后台没问题'")
                .contains("ASYNC_ERROR_FILE");
        assertThat(root).contains("ASYNC_MAIN_FILE").contains("CONSOLE");
    }

    @Test
    void errorAppenderNeverDiscardsEvents() throws Exception {
        String xml = config();
        int asyncErrorIdx = xml.indexOf("name=\"ASYNC_ERROR_FILE\"");
        assertThat(asyncErrorIdx).isGreaterThan(0);
        String asyncError = xml.substring(asyncErrorIdx, xml.indexOf("</appender>", asyncErrorIdx));

        assertThat(asyncError)
                .as("error.log 是排障唯一依据，队列满也不能丢事件")
                .contains("<discardingThreshold>0</discardingThreshold>");
    }

    @Test
    void testConfigWritesNoFilesSoTestNoiseNeverPollutesErrorLog() throws Exception {
        assertThat(TEST_CONFIG)
                .as("缺少 logback-test.xml 时，单测里大量故意触发的异常会灌进 logs/error.log，"
                        + "使该文件失去'后台是否真的有问题'的判断价值")
                .exists();
        String xml = Files.readString(TEST_CONFIG, StandardCharsets.UTF_8);

        assertThat(xml).doesNotContain("RollingFileAppender");
        assertThat(xml).doesNotContain("FileAppender");
        assertThat(xml).contains("ConsoleAppender");
    }
}
