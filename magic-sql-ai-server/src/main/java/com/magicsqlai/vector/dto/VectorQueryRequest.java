package com.magicsqlai.vector.dto;

import jakarta.validation.constraints.NotBlank;
import lombok.Data;
import lombok.EqualsAndHashCode;

/**
 * 向量库 REST 语句执行请求。
 * query 为第一行 "METHOD /path" + 可选 JSON body；仅 collection 名时后端自动生成默认 scroll 模板。
 */
@Data
@EqualsAndHashCode(callSuper = true)
public class VectorQueryRequest extends VectorBaseRequest {

    @NotBlank(message = "查询语句不能为空")
    private String query;
}
