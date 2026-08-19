package com.magicsqlai.vector.dto;

import jakarta.validation.constraints.NotBlank;
import lombok.Data;
import lombok.EqualsAndHashCode;

/**
 * 向量库 collection 详情请求
 */
@Data
@EqualsAndHashCode(callSuper = true)
public class VectorCollectionRequest extends VectorBaseRequest {

    @NotBlank(message = "collection 名称不能为空")
    private String collection;
}
