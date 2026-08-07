package com.magicsqlai.dto.redis;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import lombok.Data;

/**
 * Redis Key 详情请求
 */
@Data
public class RedisKeyDetailRequest {

    @NotNull(message = "数据源ID不能为空")
    private Long dataSourceId;

    /**
     * Redis 数据库索引，默认 0
     */
    private Integer db = 0;

    @NotBlank(message = "Key 不能为空")
    private String key;
}
