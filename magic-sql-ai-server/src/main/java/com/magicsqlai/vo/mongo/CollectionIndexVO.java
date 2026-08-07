package com.magicsqlai.vo.mongo;

import lombok.Data;

import java.util.Map;

/**
 * MongoDB 集合索引信息
 */
@Data
public class CollectionIndexVO {

    /**
     * 索引名称
     */
    private String name;

    /**
     * 索引字段及方向
     */
    private Map<String, String> keys;

    /**
     * 是否唯一索引
     */
    private Boolean unique;
}
