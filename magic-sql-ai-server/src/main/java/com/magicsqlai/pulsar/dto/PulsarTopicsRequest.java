package com.magicsqlai.pulsar.dto;

import jakarta.validation.constraints.NotBlank;
import lombok.Data;
import lombok.EqualsAndHashCode;

@Data
@EqualsAndHashCode(callSuper = true)
public class PulsarTopicsRequest extends PulsarBaseRequest {

    @NotBlank(message = "tenant is required")
    private String tenant;

    @NotBlank(message = "namespace is required")
    private String namespace;

    private Integer limit = 100;

    private String continuationToken;
}
