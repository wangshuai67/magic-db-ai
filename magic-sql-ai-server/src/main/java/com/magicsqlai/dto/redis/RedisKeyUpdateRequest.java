package com.magicsqlai.dto.redis;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import lombok.Data;

/**
 * Redis Key update request.
 */
@Data
public class RedisKeyUpdateRequest {

    @NotNull(message = "数据源ID不能为空")
    private Long dataSourceId;

    private Integer db = 0;

    @NotBlank(message = "Key 不能为空")
    private String key;

    @NotBlank(message = "Key 类型不能为空")
    private String type;

    /**
     * Full value payload. Shape depends on type:
     * string -> String, hash -> Object, list/set -> Array, zset -> Array<{member, score}>.
     */
    private Object value;

    /**
     * TTL in seconds. null preserves current TTL, -1 persists, positive expires.
     */
    private Long ttl;
}
