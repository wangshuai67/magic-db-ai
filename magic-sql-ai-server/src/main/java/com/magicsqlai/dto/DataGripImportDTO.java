package com.magicsqlai.dto;

import jakarta.validation.constraints.NotBlank;
import lombok.Data;

/**
 * DataGrip 文本导入请求
 */
@Data
public class DataGripImportDTO {

    @NotBlank(message = "导入文本不能为空")
    private String text;
}
