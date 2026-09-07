package com.magicsqlai.mcp;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.magicsqlai.dto.AiSqlGenerateDTO;
import com.magicsqlai.dto.SqlExecuteDTO;
import com.magicsqlai.dto.*;
import com.magicsqlai.service.*;
import com.magicsqlai.vo.DataSourceVO;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

@Service
@RequiredArgsConstructor
public class McpToolService {

    private final DataSourceService dataSourceService;
    private final MetadataService metadataService;
    private final SqlExecutorService sqlExecutorService;
    private final SqlSafetyGuardService sqlSafetyGuardService;
    private final AiOrchestratorService aiOrchestratorService;
    private final DdlExportService ddlExportService;
    private final ExplainPlanService explainPlanService;
    private final ObjectMapper objectMapper;
    private final McpProperties properties;

    /**
     * 全量工具注册表。schema 构建后不再被修改，缓存一份避免每次
     * tools/list 都重建 26 个 JSON Schema。
     */
    private volatile List<McpToolDefinition> registry;

    /**
     * 对客户端可见的工具列表。写入总开关关闭时，写工具不出现在这里
     * ——客户端模型看不到就不会去调，这是第一层拦截。
     */
    public List<McpToolDefinition> listTools() {
        if (properties.isWriteEnabled()) {
            return listAllTools();
        }
        return listAllTools().stream().filter(tool -> !tool.isWrite()).toList();
    }

    /** 全量工具列表，不受写开关影响，供诊断与测试使用。 */
    public List<McpToolDefinition> listAllTools() {
        List<McpToolDefinition> cached = registry;
        if (cached == null) {
            cached = buildRegistry();
            registry = cached;
        }
        return cached;
    }

    /** 按名查找工具定义（在全量表里找，便于对被隐藏的写工具给出明确错误）。 */
    public Optional<McpToolDefinition> findTool(String name) {
        if (name == null) {
            return Optional.empty();
        }
        return listAllTools().stream().filter(tool -> tool.name().equals(name)).findFirst();
    }

    private List<McpToolDefinition> buildRegistry() {
        List<McpToolDefinition> tools = new ArrayList<>();

        // === 数据源 ===
        tools.add(readTool("datasource.list", "List configured data sources without exposing passwords.",
                schema("ListDataSourcesRequest")));

        // === 元数据 ===
        tools.add(readTool("metadata.databases", "List databases/catalogs for a data source.",
                schema("ListDatabasesRequest", requiredNumber("dataSourceId"))));
        tools.add(readTool("metadata.schemas", "List schemas for a data source and database/catalog.",
                schema("ListSchemasRequest", requiredNumber("dataSourceId"), stringProp("databaseName"))));
        tools.add(readTool("metadata.tables", "List tables for a data source database/schema.",
                schema("ListTablesRequest", requiredNumber("dataSourceId"), stringProp("databaseName"), stringProp("schemaName"))));
        tools.add(readTool("metadata.views", "List views for a data source database/schema.",
                schema("ListViewsRequest", requiredNumber("dataSourceId"), stringProp("databaseName"), stringProp("schemaName"))));
        tools.add(readTool("metadata.functions", "List functions for a data source database/schema.",
                schema("ListFunctionsRequest", requiredNumber("dataSourceId"), stringProp("databaseName"), stringProp("schemaName"))));
        tools.add(readTool("metadata.procedures", "List stored procedures for a data source database/schema.",
                schema("ListProceduresRequest", requiredNumber("dataSourceId"), stringProp("databaseName"), stringProp("schemaName"))));
        tools.add(readTool("metadata.triggers", "List triggers for a data source database/schema.",
                schema("ListTriggersRequest", requiredNumber("dataSourceId"), stringProp("databaseName"), stringProp("schemaName"))));
        tools.add(readTool("metadata.table_detail", "Get table columns, indexes, foreign keys, and detail metadata.",
                schema("TableDetailRequest", requiredNumber("dataSourceId"), requiredString("tableName"),
                        stringProp("databaseName"), stringProp("schemaName"))));
        tools.add(readTool("metadata.schema_hint", "Get compact table and column hints for SQL generation and completion.",
                schema("SchemaHintRequest", requiredNumber("dataSourceId"), stringProp("databaseName"), stringProp("schemaName"))));

        // === DDL 导出 ===
        tools.add(readTool("ddl.export_table", "Export CREATE TABLE DDL with optional indexes and foreign keys.",
                schema("DdlExportTableRequest", requiredNumber("dataSourceId"), requiredString("tableName"),
                        stringProp("databaseName"), stringProp("schemaName"),
                        booleanProp("includeIndexes"), booleanProp("includeForeignKeys"))));
        tools.add(readTool("ddl.export_object", "Export DDL for a database object (view, function, procedure, trigger).",
                schema("DdlExportObjectRequest", requiredNumber("dataSourceId"), requiredString("objectKind"), requiredString("objectName"),
                        stringProp("databaseName"), stringProp("schemaName"), stringProp("parentTableName"))));
        tools.add(readTool("ddl.export_database", "Export full database DDL including all tables, views, procedures.",
                schema("DdlExportDatabaseRequest", requiredNumber("dataSourceId"), stringProp("databaseName"), stringProp("schemaName"),
                        booleanProp("includeIndexes"), booleanProp("includeForeignKeys"),
                        booleanProp("includeViews"), booleanProp("includeProcedures"))));

        // === SQL 工具 ===
        tools.add(readTool("sql.validate", "Inspect SQL safety and read-only status without executing it. Optionally pass dbType or dataSourceId for dialect-aware validation.",
                schema("SqlValidateRequest", requiredString("sql"), stringProp("dbType"), numberProp("dataSourceId"))));
        tools.add(readTool("sql.execute_select", "Execute a read-only SQL query with optional pagination.",
                schema("SqlExecuteSelectRequest", requiredNumber("dataSourceId"), requiredString("sql"),
                        stringProp("databaseName"), stringProp("schemaName"), integerProp("offset"),
                        integerProp("limit"), integerProp("maxRows"))));
        tools.add(writeTool("sql.execute_update", "Execute INSERT/UPDATE/DELETE/DDL statements. Defaults to readOnly=true as a safety guard; pass readOnly=false to actually write.",
                schema("SqlExecuteUpdateRequest", requiredNumber("dataSourceId"), requiredString("sql"),
                        stringProp("databaseName"), stringProp("schemaName"), booleanProp("readOnly"),
                        integerProp("maxRows"), booleanProp("stopOnError"), booleanProp("transactional"))));
        tools.add(readTool("sql.explain", "Get visual execution plan for a SQL query (JSON format for MySQL/PostgreSQL).",
                schema("SqlExplainRequest", requiredNumber("dataSourceId"), requiredString("sql"),
                        stringProp("databaseName"), stringProp("schemaName"))));
        tools.add(readTool("sql.history", "Search SQL execution history with pagination and filters.",
                schema("SqlHistoryRequest", numberProp("dataSourceId"), stringProp("keyword"),
                        integerProp("status"), integerProp("page"), integerProp("pageSize"))));

        // === AI 工具 ===
        // AI 工具只生成文本，不落库，归 READ。
        tools.add(readTool("ai.text_to_sql", "Generate SQL from natural language using the configured AI provider.",
                schema("AiTextToSqlRequest", requiredNumber("dataSourceId"), requiredString("description"),
                        stringProp("databaseName"), stringProp("schemaContext"), stringProp("dbType"),
                        stringProp("modelProvider"), numberProp("temperature"))));
        tools.add(readTool("ai.explain_sql", "Explain SQL with the configured AI provider.",
                schema("AiExplainSqlRequest", requiredString("sql"), stringProp("modelProvider"), stringProp("schemaContext"))));
        tools.add(readTool("ai.optimize_sql", "Get SQL optimization suggestions from AI.",
                schema("AiOptimizeSqlRequest", requiredString("sql"), stringProp("dbType"),
                        stringProp("explainPlan"), stringProp("schemaContext"), stringProp("modelProvider"))));
        tools.add(readTool("ai.fix_sql", "Fix SQL errors with AI assistance.",
                schema("AiFixSqlRequest", requiredString("sql"), requiredString("errorMessage"),
                        stringProp("dbType"), stringProp("schemaContext"), stringProp("modelProvider"))));
        tools.add(readTool("ai.rewrite_sql", "Rewrite SQL (e.g., JOIN_TO_SUBQUERY, SUBQUERY_TO_JOIN, FORMAT, SIMPLIFY) with AI.",
                schema("AiRewriteSqlRequest", requiredString("sql"), requiredString("rewriteType"),
                        stringProp("customPrompt"), stringProp("dbType"), stringProp("schemaContext"), stringProp("modelProvider"))));
        tools.add(readTool("ai.design_table", "Design table structure from natural language description using AI.",
                schema("AiDesignTableRequest", requiredString("description"), stringProp("dbType"), stringProp("modelProvider"))));
        tools.add(readTool("ai.explain_plan", "AI interpretation of execution plan with bottleneck analysis and optimization suggestions.",
                schema("AiExplainPlanRequest", requiredString("sql"), stringProp("explainPlan"),
                        stringProp("dbType"), stringProp("schemaContext"), stringProp("modelProvider"))));
        tools.add(readTool("ai.generate_index", "Generate index recommendations based on SQL and table structure.",
                schema("AiGenerateIndexRequest", requiredString("sql"), stringProp("explainPlan"),
                        stringProp("dbType"), stringProp("schemaContext"), stringProp("modelProvider"))));

        return List.copyOf(tools);
    }

    /**
     * 执行工具。
     *
     * <p>未知工具抛 {@link IllegalArgumentException}（上层映射为 JSON-RPC -32602）；
     * 写开关关闭时对写工具抛 {@link McpToolExecutionException}（上层映射为
     * {@code result.isError = true}），这是第二层拦截——即使客户端缓存了
     * 旧的 tools/list 也调不动。</p>
     */
    public JsonNode callTool(String name, JsonNode arguments) throws Exception {
        McpToolDefinition definition = findTool(name)
                .orElseThrow(() -> new IllegalArgumentException("Unknown MCP tool: " + name));
        if (definition.isWrite() && !properties.isWriteEnabled()) {
            throw new McpToolExecutionException(McpToolExecutionException.WRITE_DISABLED,
                    "MCP 写入工具已关闭，请在 MagicDB Studio 配置中启用后重试。");
        }
        JsonNode args = arguments == null || arguments.isNull() ? objectMapper.createObjectNode() : arguments;
        return switch (name) {
            case "datasource.list" -> callDataSourceList();
            case "metadata.databases" -> objectMapper.valueToTree(metadataService.getDatabases(requiredLong(args, "dataSourceId")));
            case "metadata.schemas" -> callSchemas(args);
            case "metadata.tables" -> callTables(args);
            case "metadata.views" -> callViews(args);
            case "metadata.functions" -> callFunctions(args);
            case "metadata.procedures" -> callProcedures(args);
            case "metadata.triggers" -> callTriggers(args);
            case "metadata.table_detail" -> callTableDetail(args);
            case "metadata.schema_hint" -> callSchemaHint(args);
            case "ddl.export_table" -> callExportTableDdl(args);
            case "ddl.export_object" -> callExportObjectDdl(args);
            case "ddl.export_database" -> callExportDatabaseDdl(args);
            case "sql.validate" -> callSqlValidate(args);
            case "sql.execute_select" -> callExecuteSelect(args);
            case "sql.execute_update" -> callExecuteUpdate(args);
            case "sql.explain" -> callExplain(args);
            case "sql.history" -> callSqlHistory(args);
            case "ai.text_to_sql" -> callTextToSql(args);
            case "ai.explain_sql" -> callExplainSql(args);
            case "ai.optimize_sql" -> callOptimizeSql(args);
            case "ai.fix_sql" -> callFixSql(args);
            case "ai.rewrite_sql" -> callRewriteSql(args);
            case "ai.design_table" -> callDesignTable(args);
            case "ai.explain_plan" -> callExplainPlan(args);
            case "ai.generate_index" -> callGenerateIndex(args);
            default -> throw new IllegalArgumentException("Unknown MCP tool: " + name);
        };
    }

    private JsonNode callDataSourceList() {
        ArrayNode result = objectMapper.createArrayNode();
        for (DataSourceVO dataSource : dataSourceService.listAll()) {
            ObjectNode publicDataSource = result.addObject();
            publicDataSource.put("id", dataSource.getId());
            publicDataSource.put("name", dataSource.getName());
            publicDataSource.put("dbType", dataSource.getDbType());
            publicDataSource.put("databaseName", dataSource.getDatabaseName());
            publicDataSource.put("environment", dataSource.getEnvironment());
            publicDataSource.put("folderPath", dataSource.getFolderPath());
        }
        return result;
    }

    private JsonNode callSchemas(JsonNode args) throws SQLException {
        return objectMapper.valueToTree(metadataService.getSchemas(
                requiredLong(args, "dataSourceId"),
                optionalText(args, "databaseName")));
    }

    private JsonNode callTables(JsonNode args) throws SQLException {
        return objectMapper.valueToTree(metadataService.getTables(
                requiredLong(args, "dataSourceId"),
                optionalText(args, "databaseName"),
                optionalText(args, "schemaName")));
    }

    private JsonNode callViews(JsonNode args) throws SQLException {
        return objectMapper.valueToTree(metadataService.getViews(
                requiredLong(args, "dataSourceId"),
                optionalText(args, "databaseName"),
                optionalText(args, "schemaName")));
    }

    private JsonNode callFunctions(JsonNode args) throws SQLException {
        return objectMapper.valueToTree(metadataService.getFunctions(
                requiredLong(args, "dataSourceId"),
                optionalText(args, "databaseName"),
                optionalText(args, "schemaName")));
    }

    private JsonNode callProcedures(JsonNode args) throws SQLException {
        return objectMapper.valueToTree(metadataService.getProcedures(
                requiredLong(args, "dataSourceId"),
                optionalText(args, "databaseName"),
                optionalText(args, "schemaName")));
    }

    private JsonNode callTriggers(JsonNode args) throws SQLException {
        return objectMapper.valueToTree(metadataService.getTriggers(
                requiredLong(args, "dataSourceId"),
                optionalText(args, "databaseName"),
                optionalText(args, "schemaName")));
    }

    private JsonNode callTableDetail(JsonNode args) throws SQLException {
        return objectMapper.valueToTree(metadataService.getTableDetail(
                requiredLong(args, "dataSourceId"),
                optionalText(args, "databaseName"),
                optionalText(args, "schemaName"),
                requiredText(args, "tableName")));
    }

    private JsonNode callSchemaHint(JsonNode args) throws SQLException {
        return objectMapper.valueToTree(metadataService.getSchemaHint(
                requiredLong(args, "dataSourceId"),
                optionalText(args, "databaseName"),
                optionalText(args, "schemaName")));
    }

    private JsonNode callExportTableDdl(JsonNode args) throws SQLException {
        String ddl = ddlExportService.exportTableDdl(
                requiredLong(args, "dataSourceId"),
                optionalText(args, "databaseName"),
                optionalText(args, "schemaName"),
                requiredText(args, "tableName"),
                optionalBoolean(args, "includeIndexes", true),
                optionalBoolean(args, "includeForeignKeys", true));
        return objectMapper.valueToTree(ddl);
    }

    private JsonNode callExportObjectDdl(JsonNode args) throws SQLException {
        String ddl = ddlExportService.exportObjectDdl(
                requiredLong(args, "dataSourceId"),
                optionalText(args, "databaseName"),
                optionalText(args, "schemaName"),
                requiredText(args, "objectKind"),
                requiredText(args, "objectName"),
                optionalText(args, "parentTableName"));
        return objectMapper.valueToTree(ddl);
    }

    private JsonNode callExportDatabaseDdl(JsonNode args) throws SQLException {
        String ddl = ddlExportService.exportDatabaseDdl(
                requiredLong(args, "dataSourceId"),
                optionalText(args, "databaseName"),
                optionalText(args, "schemaName"),
                optionalBoolean(args, "includeIndexes", true),
                optionalBoolean(args, "includeForeignKeys", true),
                optionalBoolean(args, "includeViews", true),
                optionalBoolean(args, "includeProcedures", true));
        return objectMapper.valueToTree(ddl);
    }

    private JsonNode callSqlValidate(JsonNode args) {
        String sql = requiredText(args, "sql");
        String dbType = optionalText(args, "dbType");
        Long dataSourceId = optionalLong(args, "dataSourceId");

        // If dbType not provided but dataSourceId is, infer dbType from datasource
        if (dbType == null && dataSourceId != null) {
            try {
                dbType = dataSourceService.getById(dataSourceId).getDbType();
            } catch (Exception ignored) {
                // Fall back to null if datasource lookup fails
            }
        }

        return objectMapper.valueToTree(sqlSafetyGuardService.inspect(sql, dbType));
    }

    private JsonNode callExecuteUpdate(JsonNode args) {
        SqlExecuteDTO dto = new SqlExecuteDTO();
        dto.setDataSourceId(requiredLong(args, "dataSourceId"));
        dto.setDatabaseName(optionalText(args, "databaseName"));
        dto.setSchemaName(optionalText(args, "schemaName"));
        dto.setSql(requiredText(args, "sql"));
        dto.setMaxRows(optionalInteger(args, "maxRows"));
        dto.setStopOnError(optionalBoolean(args, "stopOnError", true));
        dto.setTransactional(optionalBoolean(args, "transactional", false));

        // For write operations, readOnly must be explicitly false
        Boolean readOnly = optionalBoolean(args, "readOnly", true);
        if (!readOnly) {
            return objectMapper.valueToTree(sqlExecutorService.execute(dto));
        } else {
            return objectMapper.valueToTree(sqlExecutorService.executeSelect(dto));
        }
    }

    private JsonNode callExplain(JsonNode args) {
        SqlExecuteDTO dto = new SqlExecuteDTO();
        dto.setDataSourceId(requiredLong(args, "dataSourceId"));
        dto.setDatabaseName(optionalText(args, "databaseName"));
        dto.setSchemaName(optionalText(args, "schemaName"));
        dto.setSql(requiredText(args, "sql"));
        return objectMapper.valueToTree(explainPlanService.explain(dto));
    }

    private JsonNode callSqlHistory(JsonNode args) {
        SqlHistoryQueryDTO query = new SqlHistoryQueryDTO();
        query.setDataSourceId(optionalLong(args, "dataSourceId"));
        query.setKeyword(optionalText(args, "keyword"));

        // status is Integer, not String
        Integer status = optionalInteger(args, "status");
        query.setStatus(status);

        // startDate/endDate are LocalDateTime fields, not strings - skip for now or parse
        // For simplicity, leave them null if not properly formatted

        query.setPage(optionalInteger(args, "page") != null ? optionalInteger(args, "page") : 1);
        query.setPageSize(optionalInteger(args, "pageSize") != null ? optionalInteger(args, "pageSize") : 20);
        return objectMapper.valueToTree(sqlExecutorService.searchHistory(query));
    }

    private JsonNode callExecuteSelect(JsonNode args) {
        SqlExecuteDTO dto = new SqlExecuteDTO();
        dto.setDataSourceId(requiredLong(args, "dataSourceId"));
        dto.setDatabaseName(optionalText(args, "databaseName"));
        dto.setSchemaName(optionalText(args, "schemaName"));
        dto.setSql(requiredText(args, "sql"));
        dto.setOffset(optionalInteger(args, "offset"));
        dto.setLimit(optionalInteger(args, "limit"));
        dto.setMaxRows(optionalInteger(args, "maxRows"));
        return objectMapper.valueToTree(sqlExecutorService.executeSelect(dto));
    }

    private JsonNode callTextToSql(JsonNode args) {
        AiSqlGenerateDTO dto = new AiSqlGenerateDTO();
        dto.setDataSourceId(requiredLong(args, "dataSourceId"));
        dto.setDatabaseName(optionalText(args, "databaseName"));
        dto.setDescription(requiredText(args, "description"));
        dto.setSchemaContext(optionalText(args, "schemaContext"));
        dto.setDbType(optionalText(args, "dbType"));
        dto.setModelProvider(optionalText(args, "modelProvider"));
        dto.setTemperature(optionalDouble(args, "temperature"));
        return objectMapper.valueToTree(aiOrchestratorService.generateSql(dto));
    }

    private JsonNode callExplainSql(JsonNode args) {
        String sql = requiredText(args, "sql");
        String provider = optionalText(args, "modelProvider");
        String schemaContext = optionalText(args, "schemaContext");
        String result = (schemaContext != null)
                ? aiOrchestratorService.explainSql(sql, provider, schemaContext)
                : aiOrchestratorService.explainSql(sql, provider);
        return objectMapper.valueToTree(result);
    }

    private JsonNode callOptimizeSql(JsonNode args) {
        AiOptimizeSqlDTO dto = new AiOptimizeSqlDTO();
        dto.setSql(requiredText(args, "sql"));
        dto.setDbType(optionalText(args, "dbType"));
        dto.setExplainPlan(optionalText(args, "explainPlan"));
        dto.setSchemaContext(optionalText(args, "schemaContext"));
        dto.setModelProvider(optionalText(args, "modelProvider"));
        return objectMapper.valueToTree(aiOrchestratorService.optimizeSql(dto));
    }

    private JsonNode callFixSql(JsonNode args) {
        AiFixSqlDTO dto = new AiFixSqlDTO();
        dto.setSql(requiredText(args, "sql"));
        dto.setErrorMessage(requiredText(args, "errorMessage"));
        dto.setDbType(optionalText(args, "dbType"));
        dto.setSchemaContext(optionalText(args, "schemaContext"));
        dto.setModelProvider(optionalText(args, "modelProvider"));
        return objectMapper.valueToTree(aiOrchestratorService.fixSql(dto));
    }

    private JsonNode callRewriteSql(JsonNode args) {
        AiRewriteSqlDTO dto = new AiRewriteSqlDTO();
        dto.setSql(requiredText(args, "sql"));
        dto.setRewriteType(requiredText(args, "rewriteType"));
        dto.setCustomPrompt(optionalText(args, "customPrompt"));
        dto.setDbType(optionalText(args, "dbType"));
        dto.setSchemaContext(optionalText(args, "schemaContext"));
        dto.setModelProvider(optionalText(args, "modelProvider"));
        return objectMapper.valueToTree(aiOrchestratorService.rewriteSql(dto));
    }

    private JsonNode callDesignTable(JsonNode args) {
        AiDesignTableDTO dto = new AiDesignTableDTO();
        dto.setDescription(requiredText(args, "description"));
        dto.setDbType(optionalText(args, "dbType"));
        dto.setModelProvider(optionalText(args, "modelProvider"));
        return objectMapper.valueToTree(aiOrchestratorService.designTable(dto));
    }

    private JsonNode callExplainPlan(JsonNode args) {
        AiExplainPlanDTO dto = new AiExplainPlanDTO();
        dto.setSql(requiredText(args, "sql"));
        dto.setExplainPlan(optionalText(args, "explainPlan"));
        dto.setDbType(optionalText(args, "dbType"));
        dto.setSchemaContext(optionalText(args, "schemaContext"));
        dto.setModelProvider(optionalText(args, "modelProvider"));
        return objectMapper.valueToTree(aiOrchestratorService.explainPlan(dto));
    }

    private JsonNode callGenerateIndex(JsonNode args) {
        AiGenerateIndexDTO dto = new AiGenerateIndexDTO();
        dto.setSql(requiredText(args, "sql"));
        dto.setExplainPlan(optionalText(args, "explainPlan"));
        dto.setDbType(optionalText(args, "dbType"));
        dto.setSchemaContext(optionalText(args, "schemaContext"));
        dto.setModelProvider(optionalText(args, "modelProvider"));
        return objectMapper.valueToTree(aiOrchestratorService.generateIndex(dto));
    }

    /** 注册只读工具。 */
    private McpToolDefinition readTool(String name, String description, JsonNode inputSchema) {
        return new McpToolDefinition(name, description, inputSchema, McpToolAccess.READ);
    }

    /** 注册写入工具，受 {@code app.mcp.write-enabled} 约束。 */
    private McpToolDefinition writeTool(String name, String description, JsonNode inputSchema) {
        return new McpToolDefinition(name, description, inputSchema, McpToolAccess.WRITE);
    }

    private ObjectNode schema(String title, ObjectNode... properties) {
        ObjectNode schema = objectMapper.createObjectNode();
        ObjectNode props = objectMapper.createObjectNode();
        ArrayNode required = objectMapper.createArrayNode();
        schema.put("type", "object");
        schema.put("title", title);
        for (ObjectNode property : properties) {
            String name = property.remove("_name").asText();
            boolean isRequired = property.has("_required") && property.remove("_required").asBoolean();
            props.set(name, property);
            if (isRequired) {
                required.add(name);
            }
        }
        schema.set("properties", props);
        if (!required.isEmpty()) {
            schema.set("required", required);
        }
        schema.put("additionalProperties", false);
        return schema;
    }

    private ObjectNode requiredString(String name) {
        ObjectNode node = stringProp(name);
        node.put("_required", true);
        return node;
    }

    private ObjectNode requiredNumber(String name) {
        ObjectNode node = numberProp(name);
        node.put("_required", true);
        return node;
    }

    private ObjectNode stringProp(String name) {
        ObjectNode node = objectMapper.createObjectNode();
        node.put("_name", name);
        node.put("type", "string");
        return node;
    }

    private ObjectNode integerProp(String name) {
        ObjectNode node = objectMapper.createObjectNode();
        node.put("_name", name);
        node.put("type", "integer");
        return node;
    }

    private ObjectNode numberProp(String name) {
        ObjectNode node = objectMapper.createObjectNode();
        node.put("_name", name);
        node.put("type", "number");
        return node;
    }

    private Long requiredLong(JsonNode args, String name) {
        JsonNode value = args.get(name);
        if (value == null || value.isNull() || !value.canConvertToLong()) {
            throw new IllegalArgumentException("Missing or invalid required argument: " + name);
        }
        return value.asLong();
    }

    private String requiredText(JsonNode args, String name) {
        String value = optionalText(args, name);
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException("Missing required argument: " + name);
        }
        return value;
    }

    private String optionalText(JsonNode args, String name) {
        JsonNode value = args.get(name);
        if (value == null || value.isNull()) {
            return null;
        }
        String text = value.asText();
        return text == null || text.isBlank() ? null : text;
    }

    private Integer optionalInteger(JsonNode args, String name) {
        JsonNode value = args.get(name);
        if (value == null || value.isNull()) {
            return null;
        }
        if (!value.canConvertToInt()) {
            throw new IllegalArgumentException("Invalid integer argument: " + name);
        }
        return value.asInt();
    }

    private Double optionalDouble(JsonNode args, String name) {
        JsonNode value = args.get(name);
        if (value == null || value.isNull()) {
            return null;
        }
        if (!value.isNumber()) {
            throw new IllegalArgumentException("Invalid number argument: " + name);
        }
        return value.asDouble();
    }

    private Long optionalLong(JsonNode args, String name) {
        JsonNode value = args.get(name);
        if (value == null || value.isNull()) {
            return null;
        }
        if (!value.canConvertToLong()) {
            return null;
        }
        return value.asLong();
    }

    private Boolean optionalBoolean(JsonNode args, String name, boolean defaultValue) {
        JsonNode value = args.get(name);
        if (value == null || value.isNull()) {
            return defaultValue;
        }
        if (!value.isBoolean()) {
            throw new IllegalArgumentException("Invalid boolean argument: " + name);
        }
        return value.asBoolean();
    }

    private ObjectNode booleanProp(String name) {
        ObjectNode node = objectMapper.createObjectNode();
        node.put("_name", name);
        node.put("type", "boolean");
        return node;
    }
}
