package com.magicsqlai.dto;

import jakarta.validation.constraints.NotNull;
import lombok.Data;

import java.util.List;

@Data
public class DataCompareDTO {

    @NotNull(message = "源数据源ID不能为空")
    private Long sourceDataSourceId;

    private String sourceDatabaseName;

    private String sourceSchemaName;

    @NotNull(message = "目标数据源ID不能为空")
    private Long targetDataSourceId;

    private String targetDatabaseName;

    private String targetSchemaName;

    /** 单表对比时使用 */
    private String tableName;

    /** 多表批量对比时使用（优先于 tableName） */
    private List<String> tableNames;

    /** 分批大小，默认 5000 */
    private Integer batchSize;

    /** 最大对比行数（0=不限，用于抽样对比） */
    private Integer maxRows;

    /** 无主键时是否用全部列作为键 */
    private Boolean useAllColumnsAsKey;
}
