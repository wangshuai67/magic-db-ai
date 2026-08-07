package com.magicsqlai.dto;

import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.Size;
import lombok.Data;

import java.util.List;

@Data
public class DataSourceBatchFolderDTO {

    @NotEmpty(message = "数据源 ID 列表不能为空")
    @Size(max = 50, message = "单次最多处理 50 个数据源")
    private List<Long> ids;

    @Size(max = 500, message = "文件夹路径不能超过 500 个字符")
    private String folderPath;
}
