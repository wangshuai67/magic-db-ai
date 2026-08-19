package com.magicsqlai.vector.vo;

import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * 向量库 collection 元信息。
 * dimension 取不到时为 null（静默降级，UI 不展示维度徽标），不报错。
 */
@Data
@NoArgsConstructor
@AllArgsConstructor
public class VectorCollectionVO {

    private String name;

    /**
     * 向量维度；未知为 null
     */
    private Integer dimension;
}
