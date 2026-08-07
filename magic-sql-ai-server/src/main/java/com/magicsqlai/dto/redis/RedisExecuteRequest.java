package com.magicsqlai.dto.redis;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import lombok.Data;

/**
 * Redis 执行请求
 */
@Data
public class RedisExecuteRequest {

    @NotNull(message = "数据源ID不能为空")
    private Long dataSourceId;

    /**
     * Redis 数据库索引，默认 0
     */
    private Integer db = 0;

    /**
     * Redis 命令，如 "GET foo", "HGETALL user:1"
     */
    @NotBlank(message = "命令不能为空")
    private String command;
}
