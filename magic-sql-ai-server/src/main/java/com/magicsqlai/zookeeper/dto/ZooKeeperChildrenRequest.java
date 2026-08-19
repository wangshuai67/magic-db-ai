package com.magicsqlai.zookeeper.dto;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import lombok.Data;
import lombok.EqualsAndHashCode;

@Data
@EqualsAndHashCode(callSuper = true)
public class ZooKeeperChildrenRequest extends ZooKeeperBaseRequest {

    @NotBlank(message = "path is required")
    private String path = "/";

    @Min(value = 1, message = "limit must be at least 1")
    @Max(value = 1000, message = "limit must not exceed 1000")
    private Integer limit = 200;

    private String continuationToken;
}
