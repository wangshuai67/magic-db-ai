package com.magicsqlai.common;

import lombok.extern.slf4j.Slf4j;
import org.slf4j.MDC;
import com.magicsqlai.driver.registry.DriverRegistryChangedException;
import org.springframework.http.ResponseEntity;
import org.springframework.http.HttpStatus;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.validation.BindException;
import org.springframework.web.HttpMediaTypeNotSupportedException;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.multipart.MaxUploadSizeExceededException;
import org.springframework.web.servlet.resource.NoResourceFoundException;

import java.sql.SQLException;

import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;
import jakarta.servlet.http.HttpServletRequest;

/**
 * 全局异常处理器
 */
@Slf4j
@RestControllerAdvice
public class GlobalExceptionHandler {

    /**
     * 组装 "GET /api/xxx?a=1" 形式的请求摘要，供日志定位问题接口。
     *
     * <p>所有 warn/error 日志都必须带上它。这些记录会进 logs/error.log，
     * 而该文件的用途是定期整份交给 AI 排查后台问题——只有一句
     * "Business exception: 当前数据库或对象类型不支持源码编辑保存"、
     * 不知道是哪个接口哪个参数触发的，AI 和人都无法定位。</p>
     *
     * <p>取不到请求上下文（异步线程、启动期）时返回 {@code "N/A"}，不抛异常。</p>
     */
    static String describeRequest(HttpServletRequest req) {
        if (req == null) {
            return "N/A";
        }
        String query = req.getQueryString();
        return req.getMethod() + " " + req.getRequestURI()
                + (query == null || query.isEmpty() ? "" : "?" + query);
    }

    /** 当前线程绑定的请求摘要；无请求上下文时返回 {@code "N/A"}。 */
    private String currentRequest() {
        try {
            ServletRequestAttributes attrs =
                    (ServletRequestAttributes) RequestContextHolder.getRequestAttributes();
            return attrs == null ? "N/A" : describeRequest(attrs.getRequest());
        } catch (Exception e) {
            return "N/A";
        }
    }

    /**
     * 业务异常。注意这类异常常伴随 HTTP 200/4xx 返回，自动化测试极易假绿
     * （接口"没报错"但功能已坏），因此日志必须带请求摘要，让 error.log 能反查。
     */
    @ExceptionHandler(DriverRegistryChangedException.class)
    public ResponseEntity<Result<Void>> handleDriverRegistryChanged(DriverRegistryChangedException e) {
        log.warn("Driver registry changed | traceId={} | req={} | code={} | msg={}",
                MDC.get("traceId"), currentRequest(), e.getCode(), e.getMessage());
        return ResponseEntity.status(HttpStatus.CONFLICT)
                .body(Result.error(e.getCode(), e.getMessage()));
    }

    @ExceptionHandler(BusinessException.class)
    public Result<Void> handleBusinessException(BusinessException e) {
        log.warn("Business exception | traceId={} | req={} | code={} | msg={}",
                MDC.get("traceId"), currentRequest(), e.getCode(), e.getMessage());
        return Result.error(e.getCode(), e.getMessage());
    }

    @ExceptionHandler(BindException.class)
    public Result<Void> handleBindException(BindException e) {
        String message = e.getBindingResult().getFieldErrors().stream()
                .map(error -> error.getField() + ": " + error.getDefaultMessage())
                .findFirst()
                .orElse("参数校验失败");
        // 原先这里不记日志，参数校验失败在 error.log 里完全隐形；
        // 而前后端契约不一致（字段名改了、必填漏传）正是这类异常在暴露。
        log.warn("Validation failed | traceId={} | req={} | msg={}",
                MDC.get("traceId"), currentRequest(), message);
        return Result.error(400, message);
    }

    @ExceptionHandler(MethodArgumentNotValidException.class)
    public Result<Void> handleMethodArgumentNotValid(MethodArgumentNotValidException e) {
        String message = e.getBindingResult().getFieldErrors().stream()
                .map(err -> err.getDefaultMessage())
                .findFirst()
                .orElse("参数校验失败");
        log.warn("Argument not valid | traceId={} | req={} | msg={}",
                MDC.get("traceId"), currentRequest(), message);
        return Result.error(400, message);
    }

    @ExceptionHandler(HttpMediaTypeNotSupportedException.class)
    public Result<Void> handleHttpMediaTypeNotSupported(HttpMediaTypeNotSupportedException e) {
        log.warn("Content-Type not supported | traceId={} | req={} | msg={}",
                MDC.get("traceId"), currentRequest(), e.getMessage());
        return Result.error(400, "请求 Content-Type 不正确，请使用 application/json");
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    public Result<Void> handleHttpMessageNotReadable(HttpMessageNotReadableException e) {
        log.warn("Request body unreadable | traceId={} | req={} | msg={}",
                MDC.get("traceId"), currentRequest(), e.getMessage());
        return Result.error(400, "请求体格式错误，请检查 JSON 格式");
    }

    @ExceptionHandler(MissingServletRequestParameterException.class)
    public Result<Void> handleMissingParam(MissingServletRequestParameterException e) {
        log.warn("Missing parameter | traceId={} | req={} | param={}",
                MDC.get("traceId"), currentRequest(), e.getParameterName());
        return Result.error(400, "缺少必要参数: " + e.getParameterName());
    }

    @ExceptionHandler(MethodArgumentTypeMismatchException.class)
    public Result<Void> handleTypeMismatch(MethodArgumentTypeMismatchException e) {
        log.warn("Parameter type mismatch | traceId={} | req={} | param={} | msg={}",
                MDC.get("traceId"), currentRequest(), e.getName(), e.getMessage());
        return Result.error(400, "参数类型错误: " + e.getName());
    }

    @ExceptionHandler(HttpRequestMethodNotSupportedException.class)
    public Result<Void> handleMethodNotSupported(HttpRequestMethodNotSupportedException e) {
        log.warn("Method not supported | traceId={} | req={} | method={}",
                MDC.get("traceId"), currentRequest(), e.getMethod());
        return Result.error(405, "不支持的请求方法: " + e.getMethod());
    }

    /**
     * Spring 6.1+ 未匹配的静态资源/路径会抛 NoResourceFoundException，
     * 不能落入通用 Exception 兜底而误报 500，应明确返回 404。
     */
    @ExceptionHandler(NoResourceFoundException.class)
    public ResponseEntity<Result<Void>> handleNoResourceFound(NoResourceFoundException e) {
        log.warn("Resource not found | traceId={} | req={} | path={}",
                MDC.get("traceId"), currentRequest(), e.getResourcePath());
        return ResponseEntity.status(HttpStatus.NOT_FOUND)
                .body(Result.error(404, "接口不存在: " + e.getResourcePath()));
    }

    @ExceptionHandler(IllegalArgumentException.class)
    public Result<Void> handleIllegalArgument(IllegalArgumentException e) {
        log.warn("Illegal argument | traceId={} | req={} | msg={}",
                MDC.get("traceId"), currentRequest(), e.getMessage());
        return Result.error(400, e.getMessage());
    }

    @ExceptionHandler(MaxUploadSizeExceededException.class)
    public Result<Void> handleMaxUploadSizeExceeded(MaxUploadSizeExceededException e) {
        log.warn("Upload file too large | traceId={} | req={} | msg={}",
                MDC.get("traceId"), currentRequest(), e.getMessage());
        return Result.error(413, "Upload file exceeds the 64MB limit");
    }

    /**
     * 数据库错误直接回传原始信息。
     *
     * 本产品是本地桌面客户端（见 docs/产品形态与安全范围决策.md），使用者是拥有该数据库权限的
     * 运维/开发本人，"泄漏技术细节"不构成风险；反过来把 "Unknown column 'x'"、
     * "ORA-00942: table or view does not exist" 这类可直接定位问题的信息替换成
     * "数据库操作失败，请检查连接或稍后重试"，才是真正让人无法排障的缺陷。
     * 因此这里保留 SQLState / errorCode / 原始 message，只在无 message 时给出兜底文案。
     */
    @ExceptionHandler(SQLException.class)
    public Result<Void> handleSQLException(SQLException e) {
        log.warn("Database error | traceId={} | req={} | sqlState={} | errorCode={} | msg={}",
                MDC.get("traceId"), currentRequest(), e.getSQLState(), e.getErrorCode(), e.getMessage(), e);
        return Result.error(400, sqlUserMessage(e));
    }

    /**
     * 组装数据库错误文案：原始 message 打头，附上 SQLState / errorCode 便于查驱动文档。
     */
    private String sqlUserMessage(SQLException e) {
        String raw = e.getMessage();
        StringBuilder sb = new StringBuilder();
        if (raw != null && !raw.isBlank()) {
            sb.append(raw.trim());
        } else {
            sb.append(e.getClass().getSimpleName());
        }
        String sqlState = e.getSQLState();
        int errorCode = e.getErrorCode();
        if ((sqlState != null && !sqlState.isBlank()) || errorCode != 0) {
            sb.append(" [");
            if (sqlState != null && !sqlState.isBlank()) {
                sb.append("SQLState=").append(sqlState);
                if (errorCode != 0) sb.append(", ");
            }
            if (errorCode != 0) {
                sb.append("errorCode=").append(errorCode);
            }
            sb.append(']');
        }
        return sb.toString();
    }

    @ExceptionHandler(Exception.class)
    public Result<Void> handleException(Exception e) {
        log.error("System error | traceId={} | req={} | msg={}",
                MDC.get("traceId"), currentRequest(), e.getMessage(), e);
        // 桌面客户端：回传异常类型 + 原始 message。之前统一替换成"系统暂时无法完成该操作"，
        // 结果是像 "Null key for a Map not allowed in JSON" 这种纯服务端 bug 被彻底藏住，
        // 用户只能看到一句无信息量的提示，研发也要翻日志才知道发生了什么。
        return Result.error(exceptionUserMessage(e));
    }

    /**
     * 组装通用异常文案：异常类型 + message，并追加根因。
     *
     * Spring 会把驱动异常包成 BadSqlGrammarException 之类，外层 message 只有
     * "bad SQL grammar [SELECT ...]"，真正有用的 "Table 'x' doesn't exist" 在 cause 里，
     * 所以要顺着 cause 链取到根因一并回传。
     */
    static String exceptionUserMessage(Throwable e) {
        String msg = e.getMessage();
        String head = (msg == null || msg.isBlank())
                ? e.getClass().getName()
                : e.getClass().getSimpleName() + ": " + msg.trim();

        Throwable root = rootCause(e);
        if (root == e) {
            return head;
        }
        String rootMsg = root.getMessage();
        if (rootMsg == null || rootMsg.isBlank()) {
            return head;
        }
        rootMsg = rootMsg.trim();
        // 外层 message 已经包含根因文本时不重复拼接
        if (head.contains(rootMsg)) {
            return head;
        }
        return head + " | 根因: " + root.getClass().getSimpleName() + ": " + rootMsg;
    }

    /** 顺着 cause 链取根因，带环检测（自引用 / 循环 cause 不会死循环）。 */
    private static Throwable rootCause(Throwable e) {
        Throwable slow = e;
        Throwable fast = e;
        while (fast.getCause() != null) {
            fast = fast.getCause();
            if (fast.getCause() == null) break;
            fast = fast.getCause();
            slow = slow.getCause();
            if (slow == fast) break; // 检测到环，停在当前位置
        }
        return fast;
    }
}
