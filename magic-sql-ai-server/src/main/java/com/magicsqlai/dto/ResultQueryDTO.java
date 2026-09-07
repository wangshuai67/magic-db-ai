package com.magicsqlai.dto;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import lombok.Data;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 工作台数据库级结果查询请求。
 *
 * <p>与通用 {@link SqlExecuteDTO} 分离，避免把结果筛选语义扩散到 MCP、AI 工具和普通 SQL 执行。
 */
@Data
public class ResultQueryDTO {

    @NotNull(message = "数据源ID不能为空")
    private Long dataSourceId;

    private String databaseName;

    private String schemaName;

    @NotBlank(message = "基础SQL不能为空")
    private String baseSql;

    /** 初始结果集返回的列名白名单；筛选/排序只能引用其中的列。 */
    @NotEmpty(message = "结果列不能为空")
    private List<String> columns = new ArrayList<>();

    /** 初始结果集列的 JDBC 类型；旧客户端不传时保持空映射并走兼容绑定。 */
    private Map<String, ColumnTypeDTO> columnTypes = new LinkedHashMap<>();

    @Valid
    private List<ResultFilterRuleDTO> filters = new ArrayList<>();

    @Valid
    private List<ResultSortRuleDTO> sorts = new ArrayList<>();

    private Integer offset;

    private Integer limit;

    private String executionId;

    private Integer timeoutSecs;

    private Integer fetchSize;
}
