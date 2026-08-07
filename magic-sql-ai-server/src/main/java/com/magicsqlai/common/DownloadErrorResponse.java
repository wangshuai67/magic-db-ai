package com.magicsqlai.common;

import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;

/**
 * 下载类接口的错误响应构造器。
 *
 * <p>为什么下载接口不能把异常交给 {@link GlobalExceptionHandler}：全局处理器按项目约定
 * 返回 HTTP 200 + body 里的 {@code code}，这对返回 {@code Result<T>} 的普通接口是正确的
 * （前端 / Python 回归都读 body 里的 code）。但下载接口声明为
 * {@code ResponseEntity<Resource>}，其客户端只看 HTTP 状态码：
 * Electron 的 {@code downloadFileToUserPath} 仅在**非 2xx** 时才去解析错误体，
 * 2xx 一律当文件字节落盘。于是「任务不存在」这段 JSON 会被写进用户选择的
 * .sql / .xlsx / .csv 文件里，且不报错。
 *
 * <p>所以每个下载接口都要自行捕获 {@link BusinessException} 并调用这里的方法，
 * 把业务码翻译成真实 HTTP 状态。错误响应刻意**不带** {@code Content-Disposition}，
 * 避免客户端仍按附件保存。
 *
 * @see com.magicsqlai.controller.BackupController#downloadBackup
 * @see com.magicsqlai.controller.DataExportController#download
 */
public final class DownloadErrorResponse {

    private DownloadErrorResponse() {
    }

    /**
     * 业务码落到 HTTP 状态：4xx 原样透传，其余（含 {@code null} / 500）统一 500。
     *
     * <p>只透传 4xx 是有意的：业务码里的 404/400/409 表达的是「调用方的请求有问题」，
     * 可以安全地告诉客户端；而 5xx 或非标准码一律归 500，避免把内部状态泄露成
     * 客户端可分支的语义。
     */
    public static HttpStatus toHttpStatus(Integer code) {
        if (code == null) {
            return HttpStatus.INTERNAL_SERVER_ERROR;
        }
        HttpStatus resolved = HttpStatus.resolve(code);
        if (resolved != null && resolved.is4xxClientError()) {
            return resolved;
        }
        return HttpStatus.INTERNAL_SERVER_ERROR;
    }

    /** 把 {@link BusinessException} 转成 JSON 错误响应（真实状态码，无附件头）。 */
    public static ResponseEntity<Result<Void>> of(BusinessException e) {
        return of(e.getCode(), e.getMessage());
    }

    /** 按业务码 + 消息构造 JSON 错误响应（真实状态码，无附件头）。 */
    public static ResponseEntity<Result<Void>> of(Integer code, String message) {
        return ResponseEntity.status(toHttpStatus(code))
                .contentType(MediaType.APPLICATION_JSON)
                .body(Result.error(code == null ? 500 : code, message));
    }
}
