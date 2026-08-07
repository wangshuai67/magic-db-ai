package com.magicsqlai.vo.redis;

import lombok.Data;

/**
 * Redis 数据库信息
 */
@Data
public class RedisDbInfoVO {

    /**
     * 数据库索引 0-15
     */
    private Integer index;

    /**
     * 显示名称，如 "DB 0"
     */
    private String name;

    /**
     * Key 数量（如 INFO keyspace 可获取，未获取则为 null）
     */
    private Long keyCount;
}
