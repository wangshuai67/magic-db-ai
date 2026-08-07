package com.magicsqlai.dto;

import jakarta.validation.constraints.NotBlank;
import lombok.Data;

@Data
public class AiDesignTableDTO {

    @NotBlank(message = "描述不能为空")
    private String description;

    private String dbType;

    private String modelProvider;
}
