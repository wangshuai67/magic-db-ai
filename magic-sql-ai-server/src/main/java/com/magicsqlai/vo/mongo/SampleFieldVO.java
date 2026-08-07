package com.magicsqlai.vo.mongo;

import lombok.Data;

/**
 * MongoDB 示例字段信息
 */
@Data
public class SampleFieldVO {

    /**
     * 字段名称
     */
    private String name;

    /**
     * 推断的数据类型
     */
    private String type;
}
