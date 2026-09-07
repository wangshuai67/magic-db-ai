package com.magicsqlai.dto;

import lombok.Data;

/** Result-set column JDBC metadata used for lossless filter parameter binding. */
@Data
public class ColumnTypeDTO {

    private Integer jdbcType;

    private String typeName;
}
