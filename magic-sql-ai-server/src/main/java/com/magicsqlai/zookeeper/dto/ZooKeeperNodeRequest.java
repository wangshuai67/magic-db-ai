package com.magicsqlai.zookeeper.dto;

import jakarta.validation.constraints.NotBlank;
import lombok.Data;
import lombok.EqualsAndHashCode;

@Data
@EqualsAndHashCode(callSuper = true)
public class ZooKeeperNodeRequest extends ZooKeeperBaseRequest {

    @NotBlank(message = "path is required")
    private String path;
}
