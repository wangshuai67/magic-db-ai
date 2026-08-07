package com.magicsqlai.vo.redis;

import lombok.Data;

/**
 * Redis Key 详情
 */
@Data
public class RedisKeyDetailVO {

    /**
     * Key 名称
     */
    private String key;

    /**
     * 数据类型：string, hash, list, set, zset, stream
     */
    private String type;

    /**
     * TTL（秒）
     */
    private Long ttl;

    /**
     * 值内容（按类型不同结构不同）
     * string -> String
     * hash   -> Map<String, String>
     * list   -> List<String>
     * set    -> List<String>
     * zset   -> List<Map<member, score>>
     * stream -> List<Map>
     */
    private Object value;
}
