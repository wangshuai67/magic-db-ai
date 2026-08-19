package com.magicsqlai.vector.dto;

import jakarta.validation.constraints.NotNull;
import lombok.Data;

/**
 * 向量库请求基类
 */
@Data
public class VectorBaseRequest {

    @NotNull(message = "ID不能为空")
    private Long dataSourceId;
}
