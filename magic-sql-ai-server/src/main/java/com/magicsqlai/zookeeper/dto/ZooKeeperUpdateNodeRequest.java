package com.magicsqlai.zookeeper.dto;

import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import lombok.Data;
import lombok.EqualsAndHashCode;

@Data
@EqualsAndHashCode(callSuper = true)
public class ZooKeeperUpdateNodeRequest extends ZooKeeperBaseRequest {

    @NotBlank(message = "path is required")
    private String path;

    @NotNull(message = "expectedVersion is required")
    @Min(value = 0, message = "expectedVersion must be non-negative")
    private Integer expectedVersion;

    @NotBlank(message = "encoding is required")
    private String encoding = "UTF8";

    @NotNull(message = "payload is required")
    private String payload;

    /** Required only for PROD connections; exact value: UPDATE PROD. */
    private String productionConfirmation;
}
