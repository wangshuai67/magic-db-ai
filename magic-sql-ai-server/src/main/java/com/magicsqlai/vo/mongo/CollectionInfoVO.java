package com.magicsqlai.vo.mongo;

import lombok.Data;

import java.util.List;
import java.util.Map;

/**
 * MongoDB 集合信息
 */
@Data
public class CollectionInfoVO {

    /**
     * 集合名称
     */
    private String collectionName;

    /**
     * 索引列表
     */
    private List<CollectionIndexVO> indexes;

    /**
     * 示例文档推断出的字段列表
     */
    private List<SampleFieldVO> sampleFields;
}
