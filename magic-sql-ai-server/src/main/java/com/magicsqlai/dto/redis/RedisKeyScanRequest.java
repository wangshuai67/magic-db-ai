package com.magicsqlai.dto.redis;

import jakarta.validation.constraints.NotNull;
import lombok.Data;

/**
 * Redis Key 扫描请求
 */
@Data
public class RedisKeyScanRequest {

    @NotNull(message = "数据源ID不能为空")
    private Long dataSourceId;

    /**
     * Redis 数据库索引，默认 0
     */
    private Integer db = 0;

    /**
     * 匹配模式，如 "user:*"
     */
    private String pattern = "*";

    /**
     * SCAN 游标，首次传 0
     */
    private Long cursor = 0L;

    /**
     * 每次扫描数量，默认 100
     */
    private Integer count = 100;
}
