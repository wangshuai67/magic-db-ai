package com.magicsqlai.dto;

import jakarta.validation.constraints.NotEmpty;
import lombok.Data;

import java.util.List;

/**
 * 批量导入数据源请求
 */
@Data
public class BatchImportDTO {

    private Integer version;

    private String source;

    @NotEmpty(message = "连接列表不能为空")
    private List<DataSourceDTO> connections;
}
