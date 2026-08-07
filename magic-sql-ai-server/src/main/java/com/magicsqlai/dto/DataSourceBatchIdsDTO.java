package com.magicsqlai.dto;

import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.Size;
import lombok.Data;

import java.util.List;

@Data
public class DataSourceBatchIdsDTO {

    @NotEmpty(message = "数据源 ID 列表不能为空")
    @Size(max = 50, message = "单次最多处理 50 个数据源")
    private List<Long> ids;
}
