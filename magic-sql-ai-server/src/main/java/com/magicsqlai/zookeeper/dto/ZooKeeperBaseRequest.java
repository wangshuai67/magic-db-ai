package com.magicsqlai.zookeeper.dto;

import jakarta.validation.constraints.NotNull;
import lombok.Data;

@Data
public class ZooKeeperBaseRequest {

    @NotNull(message = "dataSourceId is required")
    private Long dataSourceId;
}
