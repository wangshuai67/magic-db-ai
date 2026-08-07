package com.magicsqlai.dto;

import jakarta.validation.constraints.NotNull;
import lombok.Data;

/**
 * 通用 ID 请求
 */
@Data
public class IdRequest {

    @NotNull(message = "ID不能为空")
    private Long dataSourceId;
}
