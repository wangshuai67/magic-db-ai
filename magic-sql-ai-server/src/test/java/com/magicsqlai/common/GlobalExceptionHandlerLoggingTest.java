package com.magicsqlai.common;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.LoggerContext;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import java.sql.SQLException;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 异常日志可排障性回归。
 *
 * <p>动机：logs/error.log 会被定期整份交给 AI 判断后台有无问题。原先
 * {@code log.warn("Business exception: {}", msg)} 只有一句消息，AI 拿到
 * "当前数据库或对象类型不支持源码编辑保存" 既不知道是哪个接口、也不知道参数，
 * 等于无法定位。本类锁定：warn/error 日志必须带 traceId 与 "METHOD /uri?query"。</p>
 *
 * <p>这类断言容易被无意破坏（有人重构日志格式时删掉 req=），所以单独立测试。</p>
 */
class GlobalExceptionHandlerLoggingTest {

    private final GlobalExceptionHandler handler = new GlobalExceptionHandler();
    private ListAppender<ILoggingEvent> appender;
    private Logger logger;

    @BeforeEach
    void setUp() {
        LoggerContext ctx = (LoggerContext) LoggerFactory.getILoggerFactory();
        logger = ctx.getLogger(GlobalExceptionHandler.class);
        appender = new ListAppender<>();
        appender.setContext(ctx);
        appender.start();
        logger.addAppender(appender);
        logger.setLevel(Level.DEBUG);
    }

    @AfterEach
    void tearDown() {
        logger.detachAppender(appender);
        appender.stop();
        RequestContextHolder.resetRequestAttributes();
        org.slf4j.MDC.clear();
    }

    private void bindRequest(String method, String uri, String query) {
        MockHttpServletRequest req = new MockHttpServletRequest(method, uri);
        req.setQueryString(query);
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(req));
    }

    private String onlyMessage() {
        List<ILoggingEvent> events = appender.list;
        assertThat(events).as("应恰好记录一条日志").hasSize(1);
        return events.get(0).getFormattedMessage();
    }

    @Test
    void businessExceptionLogCarriesRequestAndTraceId() {
        bindRequest("GET", "/api/metadata/routine-source", "dataSourceId=174&objectName=test_proc");
        org.slf4j.MDC.put("traceId", "trace-abc-123");

        handler.handleBusinessException(new BusinessException(500, "当前数据库或对象类型不支持源码编辑保存"));

        String msg = onlyMessage();
        assertThat(msg)
                .as("没有接口路径时，error.log 里的这条记录无法定位到功能点")
                .contains("GET /api/metadata/routine-source")
                .contains("dataSourceId=174");
        assertThat(msg).contains("trace-abc-123");
        assertThat(msg).contains("当前数据库或对象类型不支持源码编辑保存");
        assertThat(msg).contains("code=500");
    }

    @Test
    void businessExceptionIsLoggedAtWarnSoErrorLogThresholdCatchesIt() {
        bindRequest("GET", "/api/x", null);
        handler.handleBusinessException(new BusinessException(400, "表不存在"));

        assertThat(appender.list.get(0).getLevel().isGreaterOrEqual(Level.WARN))
                .as("低于 WARN 会被 error.log 的 ThresholdFilter 挡掉，这类'假绿'问题就永远看不到")
                .isTrue();
    }

    @Test
    void sqlExceptionLogCarriesSqlStateAndErrorCode() {
        bindRequest("POST", "/api/sql/execute", null);
        handler.handleSQLException(new SQLException("Unknown column 'no_such_col' in 'field list'", "42S22", 1054));

        String msg = onlyMessage();
        assertThat(msg).contains("POST /api/sql/execute");
        assertThat(msg)
                .as("SQLState/errorCode 是查驱动文档的入口，应直接出现在 error.log")
                .contains("42S22")
                .contains("1054");
        assertThat(msg).contains("Unknown column 'no_such_col'");
    }

    @Test
    void sqlExceptionLogIncludesThrowableForStackTrace() {
        bindRequest("POST", "/api/sql/execute", null);
        handler.handleSQLException(new SQLException("boom", "08S01"));

        assertThat(appender.list.get(0).getThrowableProxy())
                .as("必须把异常对象传给 logger，否则 error.log 里没有堆栈")
                .isNotNull();
    }

    @Test
    void systemErrorIsLoggedAtErrorWithRequestAndStackTrace() {
        bindRequest("POST", "/api/ai/generate-sql", "provider=deepseek");
        org.slf4j.MDC.put("traceId", "t-9");

        handler.handleException(new RuntimeException("Null key for a Map not allowed in JSON"));

        ILoggingEvent event = appender.list.get(0);
        assertThat(event.getLevel()).isEqualTo(Level.ERROR);
        assertThat(event.getFormattedMessage())
                .contains("POST /api/ai/generate-sql")
                .contains("provider=deepseek")
                .contains("t-9");
        assertThat(event.getThrowableProxy()).isNotNull();
    }

    @Test
    void missingParameterLogNamesTheParameter() {
        bindRequest("GET", "/api/metadata/tables", null);
        handler.handleMissingParam(new MissingServletRequestParameterException("dataSourceId", "Long"));

        assertThat(onlyMessage())
                .contains("GET /api/metadata/tables")
                .contains("dataSourceId");
    }

    @Test
    void validationFailureIsLoggedAtAllSoContractDriftIsVisible() {
        bindRequest("POST", "/api/datasource", null);
        org.springframework.validation.BeanPropertyBindingResult binding =
                new org.springframework.validation.BeanPropertyBindingResult(new Object(), "payload");
        binding.rejectValue(null, "NotBlank", "连接名不能为空");

        handler.handleBindException(new org.springframework.validation.BindException(binding));

        assertThat(appender.list)
                .as("参数校验失败原先完全不记日志，前后端字段契约漂移在 error.log 里隐形")
                .isNotEmpty();
        assertThat(onlyMessage()).contains("POST /api/datasource");
    }

    @Test
    void logDoesNotBreakWithoutRequestContext() {
        // 异步线程 / 启动期没有绑定请求，取不到上下文时不能抛异常
        RequestContextHolder.resetRequestAttributes();

        handler.handleBusinessException(new BusinessException(500, "boom"));

        assertThat(onlyMessage()).contains("N/A").contains("boom");
    }

    @Test
    void describeRequestOmitsQuestionMarkWhenNoQueryString() {
        MockHttpServletRequest req = new MockHttpServletRequest("DELETE", "/api/tool-records/7");
        assertThat(GlobalExceptionHandler.describeRequest(req)).isEqualTo("DELETE /api/tool-records/7");
    }

    @Test
    void describeRequestHandlesNullRequest() {
        assertThat(GlobalExceptionHandler.describeRequest(null)).isEqualTo("N/A");
    }
}
