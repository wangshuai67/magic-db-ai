package com.magicsqlai.common;

import com.magicsqlai.vo.DriverUsageDetailVO;
import org.junit.jupiter.api.Test;
import org.springframework.http.ResponseEntity;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class DriverLifecycleExceptionHandlerTest {

    @Test
    void mapsDriverInUseToHttp409WithStructuredSafeDetails() {
        DriverLifecycleExceptionHandler handler = new DriverLifecycleExceptionHandler();
        DriverInUseException error = new DriverInUseException(List.of(
                new DriverUsageDetailVO(7L, "生产库", 2, 1)));

        ResponseEntity<DriverLifecycleExceptionHandler.DriverInUseResponse> response =
                handler.handleDriverInUse(error);

        assertThat(response.getStatusCode().value()).isEqualTo(409);
        assertThat(response.getBody()).isNotNull();
        assertThat(response.getBody().code()).isEqualTo("DRIVER_IN_USE");
        assertThat(response.getBody().details()).containsExactly(
                new DriverUsageDetailVO(7L, "生产库", 2, 1));
        assertThat(response.getBody().toString()).doesNotContain("SELECT").doesNotContain("password");
    }
}
