package com.magicsqlai.zookeeper.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import lombok.Data;
import lombok.EqualsAndHashCode;

@Data
@EqualsAndHashCode(callSuper = true)
public class ZooKeeperCreateNodeRequest extends ZooKeeperBaseRequest {

    @NotBlank(message = "path is required")
    private String path;

    @NotBlank(message = "encoding is required")
    private String encoding = "UTF8";

    @NotNull(message = "payload is required")
    private String payload;

    private boolean createParents = false;

    /** Required only for PROD connections; exact value: UPDATE PROD. */
    private String productionConfirmation;
}
