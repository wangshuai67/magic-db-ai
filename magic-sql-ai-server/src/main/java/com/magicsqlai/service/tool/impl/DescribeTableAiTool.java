package com.magicsqlai.service.tool.impl;

import com.fasterxml.jackson.databind.JsonNode;
import com.magicsqlai.dto.agent.AiToolDefinition;
import com.magicsqlai.service.MetadataService;
import com.magicsqlai.service.tool.AiTool;
import com.magicsqlai.service.tool.AiToolArguments;
import com.magicsqlai.service.tool.AiToolContext;
import com.magicsqlai.service.tool.AiToolErrorCode;
import com.magicsqlai.service.tool.AiToolResult;
import com.magicsqlai.vo.TableVO;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 只读工具：查询单表结构。
 *
 * <p>只投喂模型需要的字段（列/主键/索引/外键/注释），UI 专用字段与大字段不下发，
 * 避免上下文被无关内容占满。
 */
@Component
@RequiredArgsConstructor
public class DescribeTableAiTool implements AiTool {

    /** 工具名。 */
    public static final String NAME = "metadata.table_detail";
    /** 最多下发多少列，超出裁剪。 */
    private static final int MAX_COLUMNS = 120;
    /** 最多下发多少个索引。 */
    private static final int MAX_INDEXES = 40;
    /** 最多下发多少个外键。 */
    private static final int MAX_FOREIGN_KEYS = 40;

    private final MetadataService metadataService;

    @Override
    public AiToolDefinition definition() {
        Map<String, Object> properties = new LinkedHashMap<>();
        properties.put("tableName", Map.of(
                "type", "string",
                "description", "表名，必须是当前数据库中存在的表"));
        Map<String, Object> schema = new LinkedHashMap<>();
        schema.put("type", "object");
        schema.put("properties", properties);
        schema.put("required", List.of("tableName"));
        return AiToolDefinition.readOnly(NAME,
                "查询单表结构：列（类型/是否可空/默认值/注释）、主键、索引、外键。写 SQL 前应先调用本工具确认真实列名。",
                schema, true);
    }

    @Override
    public AiToolResult execute(AiToolContext context, JsonNode arguments) throws Exception {
        Long dataSourceId = AiToolContexts.requireDataSourceId(context);
        AiToolContexts.rejectConnectionOverride(arguments);
        String tableName = AiToolArguments.requiredString(arguments, "tableName");

        TableVO table = metadataService.getTableDetail(dataSourceId,
                context.databaseName(), context.schemaName(), tableName);
        if (table == null) {
            return AiToolResult.error(AiToolErrorCode.TOOL_EXECUTION_FAILED, "表不存在: " + tableName);
        }

        boolean truncated = false;
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("tableName", table.getTableName() != null ? table.getTableName() : tableName);
        if (isPresent(table.getTableComment())) {
            data.put("tableComment", table.getTableComment());
        }

        List<TableVO.ColumnVO> columns = table.getColumns() == null ? List.of() : table.getColumns();
        List<Map<String, Object>> columnPayload = new ArrayList<>();
        List<String> primaryKeys = new ArrayList<>();
        int columnLimit = Math.min(columns.size(), MAX_COLUMNS);
        for (int i = 0; i < columns.size(); i++) {
            TableVO.ColumnVO column = columns.get(i);
            if (column == null) {
                continue;
            }
            if (column.getPrimaryKey() != null && column.getPrimaryKey()) {
                primaryKeys.add(column.getColumnName());
            }
            if (i >= columnLimit) {
                continue;
            }
            columnPayload.add(toColumn(column));
        }
        if (columns.size() > columnLimit) {
            truncated = true;
        }
        data.put("columns", columnPayload);
        data.put("columnCount", columns.size());
        if (!primaryKeys.isEmpty()) {
            data.put("primaryKeys", primaryKeys);
        }

        List<TableVO.IndexVO> indices = table.getIndices() == null ? List.of() : table.getIndices();
        if (!indices.isEmpty()) {
            List<Map<String, Object>> indexPayload = new ArrayList<>();
            for (TableVO.IndexVO index : indices) {
                if (index == null) {
                    continue;
                }
                if (indexPayload.size() >= MAX_INDEXES) {
                    truncated = true;
                    break;
                }
                Map<String, Object> item = new LinkedHashMap<>();
                item.put("indexName", index.getIndexName());
                item.put("unique", Boolean.TRUE.equals(index.getUnique()));
                if (index.getColumnNames() != null) {
                    item.put("columns", index.getColumnNames());
                }
                indexPayload.add(item);
            }
            data.put("indexes", indexPayload);
        }

        List<TableVO.ForeignKeyVO> foreignKeys = table.getForeignKeys() == null ? List.of() : table.getForeignKeys();
        if (!foreignKeys.isEmpty()) {
            List<Map<String, Object>> fkPayload = new ArrayList<>();
            for (TableVO.ForeignKeyVO fk : foreignKeys) {
                if (fk == null) {
                    continue;
                }
                if (fkPayload.size() >= MAX_FOREIGN_KEYS) {
                    truncated = true;
                    break;
                }
                Map<String, Object> item = new LinkedHashMap<>();
                item.put("column", fk.getColumnName());
                item.put("referencedTable", fk.getReferencedTableName());
                item.put("referencedColumn", fk.getReferencedColumnName());
                fkPayload.add(item);
            }
            data.put("foreignKeys", fkPayload);
        }

        data.put("truncated", truncated);
        String summary = "表 " + data.get("tableName") + " 共 " + columns.size() + " 列"
                + (primaryKeys.isEmpty() ? "，无主键" : "，主键 " + String.join(",", primaryKeys))
                + (truncated ? "（结构信息已裁剪）" : "");
        return AiToolResult.ok(data, summary).withTruncation(truncated, 0, 0);
    }

    private Map<String, Object> toColumn(TableVO.ColumnVO column) {
        Map<String, Object> item = new LinkedHashMap<>();
        item.put("name", column.getColumnName());
        item.put("type", buildType(column));
        item.put("nullable", column.getNullable() == null || column.getNullable());
        if (isPresent(column.getDefaultValue())) {
            item.put("default", column.getDefaultValue());
        }
        if (Boolean.TRUE.equals(column.getPrimaryKey())) {
            item.put("primaryKey", true);
        }
        if (Boolean.TRUE.equals(column.getAutoIncrement())) {
            item.put("autoIncrement", true);
        }
        if (isPresent(column.getColumnComment())) {
            item.put("comment", column.getColumnComment());
        }
        return item;
    }

    /**
     * 拼出模型可读的类型串，例如 {@code VARCHAR(64)} / {@code DECIMAL(10,2)}。
     */
    private String buildType(TableVO.ColumnVO column) {
        String type = column.getDataType() == null ? "UNKNOWN" : column.getDataType();
        Integer size = column.getColumnSize();
        Integer scale = column.getDecimalDigits();
        if (size == null || size <= 0) {
            return type;
        }
        if (scale != null && scale > 0) {
            return type + "(" + size + "," + scale + ")";
        }
        return type + "(" + size + ")";
    }

    private boolean isPresent(String value) {
        return value != null && !value.isBlank();
    }
}
