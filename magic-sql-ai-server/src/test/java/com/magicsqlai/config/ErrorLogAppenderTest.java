package com.magicsqlai.config;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.LoggerContext;
import ch.qos.logback.classic.joran.JoranConfigurator;
import ch.qos.logback.core.joran.spi.JoranException;
import ch.qos.logback.core.status.Status;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.slf4j.MDC;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * logs/error.log 的行为回归。
 *
 * <p>这个文件的用途是定期整份交给 AI 判断"后台是否真的有问题"，所以它的
 * 过滤规则必须被真正验证，而不是"XML 能解析"就算过。三条红线：</p>
 * <ol>
 *   <li>WARN 及以上必须进 error.log —— GlobalExceptionHandler 把
 *       BusinessException / SQLException 都记在 WARN，只收 ERROR 会漏掉，
 *       而这两类正是"接口没报错但功能已坏"的主要来源。</li>
 *   <li>INFO / DEBUG 必须被挡住 —— 否则 error.log 退化成第二份全量日志，
 *       体量重新失控，也就没法整份喂给 AI。</li>
 *   <li>异常堆栈必须落盘 —— 只有一行 message 无法定位根因。</li>
 * </ol>
 *
 * <p>做法是用真实 logback 配置（与 logback-spring.xml 同构，仅把
 * springProperty 换成写死的临时目录）驱动一个独立 LoggerContext，
 * 落到 @TempDir 后读回文件断言，不依赖 Spring 上下文，也不污染项目 logs/。</p>
 */
class ErrorLogAppenderTest {

    private LoggerContext context;

    @AfterEach
    void tearDown() {
        MDC.clear();
        if (context != null) {
            // stop() 会 flush 并关闭 AsyncAppender 队列，确保断言前所有事件已落盘
            context.stop();
        }
    }

    /**
     * 与 logback-spring.xml 的 ERROR_FILE 同构：ThresholdFilter + 异步不丢弃。
     * 这里不含滚动策略（单测无需制造 20MB），其余结构一致。
     */
    private static String config(Path logFile, String threshold) {
        return """
                <configuration>
                  <appender name="ERROR_FILE" class="ch.qos.logback.core.FileAppender">
                    <file>%s</file>
                    <filter class="ch.qos.logback.classic.filter.ThresholdFilter">
                      <level>%s</level>
                    </filter>
                    <encoder>
                      <pattern>%%-5level %%logger{36} - [%%X{traceId}] %%msg%%n</pattern>
                      <charset>UTF-8</charset>
                    </encoder>
                  </appender>
                  <appender name="ASYNC_ERROR_FILE" class="ch.qos.logback.classic.AsyncAppender">
                    <queueSize>2048</queueSize>
                    <discardingThreshold>0</discardingThreshold>
                    <appender-ref ref="ERROR_FILE"/>
                  </appender>
                  <root level="INFO">
                    <appender-ref ref="ASYNC_ERROR_FILE"/>
                  </root>
                </configuration>
                """.formatted(logFile.toString().replace('\\', '/'), threshold);
    }

    private ch.qos.logback.classic.Logger loggerFor(Path logFile, String threshold) throws JoranException {
        context = new LoggerContext();
        context.setName("error-log-test");
        // 手工构造的 LoggerContext 没有 MDC 适配器（正常由 LogbackServiceProvider 注入）。
        // 缺了它 AsyncAppender.preprocess() 里的 prepareForDeferredProcessing() 会抛
        // NPE，事件被丢弃且只写进 StatusManager —— 表现为"文件为空"，看起来像过滤生效。
        // 复用全局适配器（而不是 new 一个）：这样测试里的 org.slf4j.MDC.put 与事件
        // 取 MDC 快照读的是同一个实例，与生产代码 GlobalExceptionHandler 的写法一致。
        context.setMDCAdapter(MDC.getMDCAdapter());
        context.start();
        JoranConfigurator configurator = new JoranConfigurator();
        configurator.setContext(context);
        configurator.doConfigure(new ByteArrayInputStream(
                config(logFile, threshold).getBytes(StandardCharsets.UTF_8)));
        // Joran 对多数配置错误只写 StatusManager 而不抛异常，静默失效会让本类所有断言
        // 退化成"文件为空"，反而看起来像过滤生效了。这里主动把错误状态提成测试失败。
        List<Status> errors = context.getStatusManager().getCopyOfStatusList().stream()
                .filter(s -> s.getLevel() == Status.ERROR).toList();
        assertThat(errors).as("logback 配置错误: %s", errors).isEmpty();
        return context.getLogger("com.magicsqlai.test");
    }

    /** stop() 后读回文件内容；文件不存在视为空，便于断言"什么都没写"。 */
    private String flushAndRead(Path logFile) throws IOException {
        context.stop();
        // 写入期的失败（appender 抛异常、事件被丢弃）logback 只记进 StatusManager，
        // 不会抛出。不查这里的话，"写失败"和"过滤生效"在断言上长得一模一样。
        List<Status> errors = context.getStatusManager().getCopyOfStatusList().stream()
                .filter(s -> s.getLevel() == Status.ERROR).toList();
        assertThat(errors).as("日志写入期出错: %s", errors).isEmpty();
        context = null;
        return Files.exists(logFile) ? Files.readString(logFile, StandardCharsets.UTF_8) : "";
    }

    @Test
    void warnAndAboveReachErrorLog(@TempDir Path dir) throws Exception {
        Path logFile = dir.resolve("error.log");
        ch.qos.logback.classic.Logger logger = loggerFor(logFile, "WARN");

        logger.warn("Business exception | req=GET /api/metadata/routine-source | msg=不支持源码编辑保存");
        logger.error("System error | req=POST /api/sql/execute | msg=boom");

        String content = flushAndRead(logFile);
        assertThat(content)
                .as("BusinessException 记在 WARN，必须进 error.log，否则假绿的接口无从发现")
                .contains("不支持源码编辑保存")
                .contains("/api/metadata/routine-source");
        assertThat(content).contains("System error").contains("boom");
    }

    @Test
    void infoAndDebugAreFilteredOut(@TempDir Path dir) throws Exception {
        Path logFile = dir.resolve("error.log");
        ch.qos.logback.classic.Logger logger = loggerFor(logFile, "WARN");
        logger.setLevel(Level.DEBUG);

        logger.info("[metadata] getRoutineSource dataSourceId=174");
        logger.debug("cache hit tbl:orders");
        logger.warn("kept");

        String content = flushAndRead(logFile);
        assertThat(content)
                .as("INFO/DEBUG 若进入 error.log，它就退化成第二份全量日志，无法整份交给 AI")
                .doesNotContain("getRoutineSource")
                .doesNotContain("cache hit");
        assertThat(content).contains("kept");
    }

    @Test
    void stackTraceIsWrittenSoRootCauseIsRecoverable(@TempDir Path dir) throws Exception {
        Path logFile = dir.resolve("error.log");
        ch.qos.logback.classic.Logger logger = loggerFor(logFile, "WARN");

        Exception root = new IllegalStateException("Table 'test_db.zzz' doesn't exist");
        logger.error("System error | req=POST /api/sql/execute", new RuntimeException("bad SQL grammar", root));

        String content = flushAndRead(logFile);
        assertThat(content).contains("bad SQL grammar");
        assertThat(content)
                .as("根因与堆栈必须落盘，只有一行 message 无法定位问题")
                .contains("Table 'test_db.zzz' doesn't exist")
                .contains("IllegalStateException")
                .contains("at com.magicsqlai.config.ErrorLogAppenderTest");
    }

    @Test
    void traceIdFromMdcIsRecordedForCrossReferencingBackendLog(@TempDir Path dir) throws Exception {
        Path logFile = dir.resolve("error.log");
        ch.qos.logback.classic.Logger logger = loggerFor(logFile, "WARN");

        MDC.put("traceId", "abc123def456");
        try {
            logger.warn("Business exception | msg=表不存在");
        } finally {
            MDC.remove("traceId");
        }

        assertThat(flushAndRead(logFile))
                .as("traceId 是回 backend.log 查完整请求链路的钩子")
                .contains("abc123def456");
    }

    @Test
    void thresholdIsConfigurableToErrorOnly(@TempDir Path dir) throws Exception {
        // app.logging.error-file.threshold=ERROR 时只收 ERROR，用于嫌 WARN 太吵的场景
        Path logFile = dir.resolve("error.log");
        ch.qos.logback.classic.Logger logger = loggerFor(logFile, "ERROR");

        logger.warn("Missing parameter | param=dataSourceId");
        logger.error("System error | msg=boom");

        String content = flushAndRead(logFile);
        assertThat(content).doesNotContain("Missing parameter");
        assertThat(content).contains("System error");
    }

    @Test
    void nothingIsWrittenWhenNoProblemOccurs(@TempDir Path dir) throws Exception {
        // 空文件即"后台无异常"，这是定期体检时最应该看到的结果
        Path logFile = dir.resolve("error.log");
        ch.qos.logback.classic.Logger logger = loggerFor(logFile, "WARN");

        logger.info("application ready");

        assertThat(flushAndRead(logFile)).isEmpty();
    }
}
