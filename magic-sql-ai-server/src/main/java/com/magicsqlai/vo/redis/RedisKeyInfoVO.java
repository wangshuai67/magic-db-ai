package com.magicsqlai.vo.redis;

import lombok.Data;

/**
 * Redis Key 信息
 */
@Data
public class RedisKeyInfoVO {

    /**
     * Key 名称
     */
    private String key;

    /**
     * 数据类型：string, hash, list, set, zset, stream
     */
    private String type;

    /**
     * TTL（秒），-1 表示永久，-2 表示已过期
     */
    private Long ttl;
}
