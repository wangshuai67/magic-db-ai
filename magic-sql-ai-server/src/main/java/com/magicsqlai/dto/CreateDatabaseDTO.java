package com.magicsqlai.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import lombok.Data;

@Data
public class CreateDatabaseDTO {

    @NotNull(message = "请选择数据源")
    private Long dataSourceId;

    /**
     * 逻辑库名（MySQL/PG/SQL Server）或 SQLite 文件基名（不含路径，不含 .db 后缀也可自动补全）
     */
    @NotBlank(message = "请输入库名")
    @Size(min = 1, max = 63, message = "库名长度须在 1–63 之间")
    @Pattern(regexp = "^[a-zA-Z][a-zA-Z0-9_]*$", message = "库名须以字母开头，仅含字母、数字、下划线")
    private String databaseName;
}
