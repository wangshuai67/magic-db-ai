package com.magicsqlai.common;

import com.magicsqlai.vo.DriverUsageDetailVO;
import org.slf4j.MDC;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

import java.util.List;

/** Maps driver lifecycle conflicts without changing the existing global error contract. */
@Order(Ordered.HIGHEST_PRECEDENCE)
@RestControllerAdvice
public class DriverLifecycleExceptionHandler {

    @ExceptionHandler(DriverInUseException.class)
    public ResponseEntity<DriverInUseResponse> handleDriverInUse(DriverInUseException error) {
        DriverInUseResponse body = new DriverInUseResponse(
                error.getErrorCode(), error.getMessage(), error.getDetails(),
                System.currentTimeMillis(), MDC.get("traceId"));
        return ResponseEntity.status(HttpStatus.CONFLICT).body(body);
    }

    public record DriverInUseResponse(String code, String message,
                                      List<DriverUsageDetailVO> details,
                                      long timestamp, String traceId) {
    }
}
