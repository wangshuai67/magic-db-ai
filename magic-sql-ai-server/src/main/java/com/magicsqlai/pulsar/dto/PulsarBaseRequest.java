package com.magicsqlai.pulsar.dto;

import jakarta.validation.constraints.NotNull;
import lombok.Data;

@Data
public class PulsarBaseRequest {

    @NotNull(message = "dataSourceId is required")
    private Long dataSourceId;
}
