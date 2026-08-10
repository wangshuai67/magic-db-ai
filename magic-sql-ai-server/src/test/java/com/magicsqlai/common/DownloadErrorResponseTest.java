package com.magicsqlai.common;

import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

/**
 * 下载类接口的错误响应契约。
 *
 * <p>这层的意义：把「业务码 → HTTP 状态」的规则锁在一处，
 * 避免以后新增下载接口时又各写一遍、各写错一遍。
 */
class DownloadErrorResponseTest {

    @Test
    void toHttpStatus_passesThrough4xx() {
        assertEquals(HttpStatus.NOT_FOUND, DownloadErrorResponse.toHttpStatus(404));
        assertEquals(HttpStatus.BAD_REQUEST, DownloadErrorResponse.toHttpStatus(400));
        assertEquals(HttpStatus.CONFLICT, DownloadErrorResponse.toHttpStatus(409));
        assertEquals(HttpStatus.FORBIDDEN, DownloadErrorResponse.toHttpStatus(403));
    }

    @Test
    void toHttpStatus_collapsesEverythingElseTo500() {
        assertEquals(HttpStatus.INTERNAL_SERVER_ERROR, DownloadErrorResponse.toHttpStatus(500));
        assertEquals(HttpStatus.INTERNAL_SERVER_ERROR, DownloadErrorResponse.toHttpStatus(502));
        assertEquals(HttpStatus.INTERNAL_SERVER_ERROR, DownloadErrorResponse.toHttpStatus(null));
        // 非标准码不能被 resolve 成 4xx，也一律归 500
        assertEquals(HttpStatus.INTERNAL_SERVER_ERROR, DownloadErrorResponse.toHttpStatus(9999));
        assertEquals(HttpStatus.INTERNAL_SERVER_ERROR, DownloadErrorResponse.toHttpStatus(200));
    }

    /** 2xx 业务码不能透传：否则客户端又会把错误 JSON 当文件字节收下。 */
    @Test
    void toHttpStatus_neverReturns2xx() {
        for (int code : new int[]{200, 201, 204, 299}) {
            assertEquals(HttpStatus.INTERNAL_SERVER_ERROR, DownloadErrorResponse.toHttpStatus(code),
                    "code=" + code + " 不能透传成 2xx");
        }
    }

    @Test
    void of_buildsJsonBodyWithoutAttachmentHeader() {
        ResponseEntity<Result<Void>> response =
                DownloadErrorResponse.of(new BusinessException(404, "备份记录不存在"));

        assertEquals(404, response.getStatusCode().value());
        assertEquals(MediaType.APPLICATION_JSON, response.getHeaders().getContentType());
        assertEquals(404, response.getBody().getCode());
        assertEquals("备份记录不存在", response.getBody().getMessage());
        // 错误响应既不能带 data，也不能带附件头
        assertNull(response.getBody().getData());
        assertNull(response.getHeaders().getFirst(HttpHeaders.CONTENT_DISPOSITION));
    }

    @Test
    void of_defaultBusinessExceptionBecomes500() {
        ResponseEntity<Result<Void>> response =
                DownloadErrorResponse.of(new BusinessException("内部故障"));

        assertEquals(500, response.getStatusCode().value());
        assertEquals(500, response.getBody().getCode());
    }

    /** 显式 code + message 的重载：状态码降级，body 里仍保留原始业务码。 */
    @Test
    void of_keepsOriginalCodeInBodyWhenStatusIsDowngraded() {
        ResponseEntity<Result<Void>> response = DownloadErrorResponse.of(502, "上游超时");

        assertEquals(500, response.getStatusCode().value());
        assertEquals(502, response.getBody().getCode());
        assertEquals("上游超时", response.getBody().getMessage());
    }

    @Test
    void of_nullCodeBecomes500InBodyToo() {
        ResponseEntity<Result<Void>> response = DownloadErrorResponse.of((Integer) null, "未知");

        assertEquals(500, response.getStatusCode().value());
        assertEquals(500, response.getBody().getCode());
    }
}
