package com.magicsqlai.importtask.dto;

import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import lombok.Data;

@Data
public class ImportTaskBatchDTO {
    @NotNull
    @Min(0)
    private Integer index;
    @NotNull
    @Min(1)
    private Integer sourceStartRow;
    @NotNull
    @Min(1)
    private Integer sourceEndRow;
    @NotNull
    @Min(1)
    private Integer rowCount;
    @NotBlank(message = "批次SQL不能为空")
    private String sql;
}
