package com.magicsqlai.zookeeper.dto;

import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import lombok.Data;
import lombok.EqualsAndHashCode;

@Data
@EqualsAndHashCode(callSuper = true)
public class ZooKeeperDeleteNodeRequest extends ZooKeeperBaseRequest {

    @NotBlank(message = "path is required")
    private String path;

    @NotNull(message = "expectedVersion is required")
    @Min(value = 0, message = "expectedVersion must be non-negative")
    private Integer expectedVersion;

    private boolean recursive = false;

    /** Required only for PROD connections; exact value: UPDATE PROD. */
    private String productionConfirmation;
}
