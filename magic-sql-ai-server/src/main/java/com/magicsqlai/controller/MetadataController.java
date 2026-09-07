package com.magicsqlai.controller;

import com.magicsqlai.common.Result;
import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.dto.CreateDatabaseDTO;
import com.magicsqlai.dto.DataDictionaryExportRequest;
import com.magicsqlai.dto.RenameObjectDTO;
import com.magicsqlai.dto.RoutineSourceSaveDTO;
import com.magicsqlai.entity.ToolUsageRecord;
import com.magicsqlai.service.CassandraSystemSchemaMetadataRouteService;
import com.magicsqlai.service.DataDictionaryService;
import com.magicsqlai.service.DatabaseObjectMetadataService;
import com.magicsqlai.service.DdlExportService;
import com.magicsqlai.service.MetadataService;
import com.magicsqlai.service.RoutineParameterMetadataService;
import com.magicsqlai.service.RoutineSourceService;
import com.magicsqlai.service.ToolUsageRecordService;
import com.magicsqlai.vo.CreateDatabaseResultVO;
import com.magicsqlai.vo.DbObjectInfoVO;
import com.magicsqlai.vo.RoutineParameterVO;
import com.magicsqlai.vo.RoutineSourceSaveVO;
import com.magicsqlai.vo.RoutineSourceVO;
import com.magicsqlai.vo.SchemaHintVO;
import com.magicsqlai.vo.TableVO;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.cache.Cache;
import org.springframework.cache.CacheManager;
import org.springframework.web.bind.annotation.*;

import java.sql.SQLException;
import java.util.List;
import java.util.Map;

@Slf4j
@RestController
@RequestMapping("/api/metadata")
@RequiredArgsConstructor
public class MetadataController {

    private static final List<String> METADATA_CACHE_NAMES = List.of(
            "meta-databases",
            "meta-schemas",
            "meta-tables",
            "meta-views",
            "meta-functions",
            "meta-procedures",
            "meta-triggers",
            "meta-table-detail",
            "meta-objects",
            "meta-routine-parameters",
            "meta-package-members"
    );

    private final MetadataService metadataService;
    private final DatabaseObjectMetadataService databaseObjectMetadataService;
    private final RoutineParameterMetadataService routineParameterMetadataService;
    private final RoutineSourceService routineSourceService;
    private final DdlExportService ddlExportService;
    private final DataDictionaryService dataDictionaryService;
    private final ToolUsageRecordService toolUsageRecordService;
    private final CacheManager cacheManager;
    private final CassandraSystemSchemaMetadataRouteService cassandraMetadataRouteService;

    @GetMapping("/databases")
    public Result<List<String>> getDatabases(@RequestParam Long dataSourceId) throws SQLException {
        log.info("[metadata] getDatabases dataSourceId={}", dataSourceId);
        CassandraSystemSchemaMetadataRouteService.RouteResult routed =
                cassandraMetadataRouteService.routeDatabases(dataSourceId);
        List<String> result = routed.handled()
                ? routed.values()
                : metadataService.getDatabases(dataSourceId);
        log.info("[metadata] getDatabases success resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }

    @GetMapping("/strategy")
    public Result<String> getMetadataStrategy(@RequestParam Long dataSourceId) {
        log.info("[metadata] getMetadataStrategy dataSourceId={}", dataSourceId);
        String result = metadataService.getMetadataStrategy(dataSourceId);
        log.info("[metadata] getMetadataStrategy success strategy={}", result);
        return Result.success(result);
    }

    @GetMapping("/version")
    public Result<String> getDatabaseVersion(@RequestParam Long dataSourceId) throws SQLException {
        log.info("[metadata] getDatabaseVersion dataSourceId={}", dataSourceId);
        String result = metadataService.getDatabaseVersion(dataSourceId);
        log.info("[metadata] getDatabaseVersion success version={}", result);
        return Result.success(result);
    }

    @GetMapping("/product")
    public Result<Map<String, String>> getDatabaseProduct(@RequestParam Long dataSourceId) throws SQLException {
        return Result.success(metadataService.getDatabaseProduct(dataSourceId));
    }

    @GetMapping("/schemas")
    public Result<List<String>> getSchemas(@RequestParam Long dataSourceId,
                                           @RequestParam(required = false) String databaseName) throws SQLException {
        log.info("[metadata] getSchemas dataSourceId={} databaseName={}", dataSourceId, databaseName);
        List<String> result = metadataService.getSchemas(dataSourceId, databaseName);
        log.info("[metadata] getSchemas success resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }

    @PostMapping("/databases")
    public Result<CreateDatabaseResultVO> createDatabase(@Valid @RequestBody CreateDatabaseDTO dto) {
        log.info("[metadata] createDatabase databaseName={}", dto.getDatabaseName());
        CreateDatabaseResultVO result = metadataService.createDatabase(dto);
        log.info("[metadata] createDatabase success");
        return Result.success(result);
    }

    @GetMapping("/tables")
    public Result<List<String>> getTables(@RequestParam Long dataSourceId,
                                          @RequestParam(required = false) String databaseName,
                                          @RequestParam(required = false) String schemaName) throws SQLException {
        log.info("[metadata] getTables dataSourceId={} databaseName={} schemaName={}", dataSourceId, databaseName, schemaName);
        CassandraSystemSchemaMetadataRouteService.RouteResult routed =
                cassandraMetadataRouteService.routeTables(dataSourceId, databaseName);
        List<String> result = routed.handled()
                ? routed.values()
                : metadataService.getTables(dataSourceId, databaseName, schemaName);
        log.info("[metadata] getTables success resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }

    @GetMapping("/views")
    public Result<List<String>> getViews(@RequestParam Long dataSourceId,
                                         @RequestParam(required = false) String databaseName,
                                         @RequestParam(required = false) String schemaName) throws SQLException {
        log.info("[metadata] getViews dataSourceId={} databaseName={}", dataSourceId, databaseName);
        List<String> result = metadataService.getViews(dataSourceId, databaseName, schemaName);
        log.info("[metadata] getViews success resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }

    @GetMapping("/functions")
    public Result<List<String>> getFunctions(@RequestParam Long dataSourceId,
                                             @RequestParam(required = false) String databaseName,
                                             @RequestParam(required = false) String schemaName) throws SQLException {
        log.info("[metadata] getFunctions dataSourceId={} databaseName={}", dataSourceId, databaseName);
        List<String> result = metadataService.getFunctions(dataSourceId, databaseName, schemaName);
        log.info("[metadata] getFunctions success resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }

    @GetMapping("/procedures")
    public Result<List<String>> getProcedures(@RequestParam Long dataSourceId,
                                              @RequestParam(required = false) String databaseName,
                                              @RequestParam(required = false) String schemaName) throws SQLException {
        log.info("[metadata] getProcedures dataSourceId={} databaseName={}", dataSourceId, databaseName);
        List<String> result = metadataService.getProcedures(dataSourceId, databaseName, schemaName);
        log.info("[metadata] getProcedures success resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }

    @GetMapping("/triggers")
    public Result<List<String>> getTriggers(@RequestParam Long dataSourceId,
                                            @RequestParam(required = false) String databaseName,
                                            @RequestParam(required = false) String schemaName) throws SQLException {
        log.info("[metadata] getTriggers dataSourceId={} databaseName={}", dataSourceId, databaseName);
        List<String> result = metadataService.getTriggers(dataSourceId, databaseName, schemaName);
        log.info("[metadata] getTriggers success resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }

    /**
     * 触发器所属表名。PostgreSQL 的 DROP TRIGGER 必须带 ON &lt;table&gt;，
     * 而触发器列表只返回名字，前端在删除前按需查一次。取不到时 data 为 null。
     */
    @GetMapping("/trigger-table")
    public Result<String> getTriggerTable(@RequestParam Long dataSourceId,
                                          @RequestParam(required = false) String databaseName,
                                          @RequestParam(required = false) String schemaName,
                                          @RequestParam String triggerName) throws SQLException {
        log.info("[metadata] getTriggerTable dataSourceId={} databaseName={} triggerName={}",
                dataSourceId, databaseName, triggerName);
        String result = metadataService.getTriggerTable(dataSourceId, databaseName, schemaName, triggerName);
        log.info("[metadata] getTriggerTable success table={}", result);
        return Result.success(result);
    }

    /**
     * 强类型程序对象枚举（函数 / 存储过程 / Oracle Package / Package Body）。
     * 旧的 /functions、/procedures 接口保持不变，供旧前端与 MCP 工具继续使用。
     */
    @GetMapping("/objects")
    public Result<List<DbObjectInfoVO>> getObjects(@RequestParam Long dataSourceId,
                                                   @RequestParam(required = false) String databaseName,
                                                   @RequestParam(required = false) String schemaName,
                                                   @RequestParam(required = false) String objectKind) throws SQLException {
        log.info("[metadata] getObjects dataSourceId={} databaseName={} schemaName={} objectKind={}",
                dataSourceId, databaseName, schemaName, objectKind);
        List<DbObjectInfoVO> result = databaseObjectMetadataService.getObjects(dataSourceId, databaseName, schemaName, objectKind);
        log.info("[metadata] getObjects success resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }

    /** 过程 / 函数参数元数据；Package 成员或 PostgreSQL signature 用附加身份精确定位重载。 */
    @GetMapping("/routine-parameters")
    public Result<List<RoutineParameterVO>> getRoutineParameters(@RequestParam Long dataSourceId,
                                                                 @RequestParam(required = false) String databaseName,
                                                                 @RequestParam(required = false) String schemaName,
                                                                 @RequestParam String routineName,
                                                                 @RequestParam(required = false) String packageName,
                                                                 @RequestParam(required = false) Integer subprogramId,
                                                                 @RequestParam(required = false) String overload,
                                                                 @RequestParam(required = false) String objectKind,
                                                                 @RequestParam(required = false) String argSignature)
            throws SQLException {
        log.info("[metadata] getRoutineParameters dataSourceId={} databaseName={} schemaName={} routineName={} "
                        + "packageName={} subprogramId={} overload={} objectKind={} argSignature={}",
                dataSourceId, databaseName, schemaName, routineName, packageName, subprogramId, overload,
                objectKind, argSignature);
        List<RoutineParameterVO> result;
        if ((objectKind == null || objectKind.isBlank()) && (argSignature == null || argSignature.isBlank())) {
            result = routineParameterMetadataService.getRoutineParameters(
                    dataSourceId, databaseName, schemaName, routineName, packageName, subprogramId, overload);
        } else {
            result = routineParameterMetadataService.getRoutineParameters(
                    dataSourceId, databaseName, schemaName, routineName, packageName, subprogramId, overload,
                    objectKind, argSignature);
        }
        log.info("[metadata] getRoutineParameters success resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }

    /**
     * Oracle Package 成员枚举（P1-D）。非 Oracle 系数据源返回空数组，不报错。
     */
    @GetMapping("/package-members")
    public Result<List<DbObjectInfoVO>> getPackageMembers(@RequestParam Long dataSourceId,
                                                          @RequestParam(required = false) String databaseName,
                                                          @RequestParam(required = false) String schemaName,
                                                          @RequestParam String packageName) throws SQLException {
        log.info("[metadata] getPackageMembers dataSourceId={} databaseName={} schemaName={} packageName={}",
                dataSourceId, databaseName, schemaName, packageName);
        List<DbObjectInfoVO> result = databaseObjectMetadataService
                .getPackageMembers(dataSourceId, databaseName, schemaName, packageName);
        log.info("[metadata] getPackageMembers success resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }

    @GetMapping("/table-detail")
    public Result<TableVO> getTableDetail(@RequestParam Long dataSourceId,
                                          @RequestParam(required = false) String databaseName,
                                          @RequestParam(required = false) String schemaName,
                                          @RequestParam String tableName) throws SQLException {
        log.info("[metadata] getTableDetail dataSourceId={} tableName={}", dataSourceId, tableName);
        TableVO result = metadataService.getTableDetail(dataSourceId, databaseName, schemaName, tableName);
        log.info("[metadata] getTableDetail success columns={}", result.getColumns() != null ? result.getColumns().size() : 0);
        return Result.success(result);
    }

    @GetMapping("/schema-hint")
    public Result<SchemaHintVO> getSchemaHint(@RequestParam Long dataSourceId,
                                              @RequestParam(required = false) String databaseName,
                                              @RequestParam(required = false) String schemaName,
                                              @RequestParam(required = false, defaultValue = "true") boolean includeColumns) throws SQLException {
        log.info("[metadata] getSchemaHint dataSourceId={} databaseName={} includeColumns={}", dataSourceId, databaseName, includeColumns);
        SchemaHintVO result = metadataService.getSchemaHint(dataSourceId, databaseName, schemaName, includeColumns);
        log.info("[metadata] getSchemaHint success tableCount={}", result.getTables() != null ? result.getTables().size() : 0);
        return Result.success(result);
    }

    @GetMapping("/smart-schema-context")
    public Result<SchemaHintVO> getSmartSchemaContext(@RequestParam Long dataSourceId,
                                                       @RequestParam(required = false) String databaseName,
                                                       @RequestParam(required = false) String schemaName,
                                                       @RequestParam(required = false) String query) throws SQLException {
        log.info("[metadata] getSmartSchemaContext dataSourceId={} databaseName={}", dataSourceId, databaseName);
        SchemaHintVO result = metadataService.getSmartSchemaContext(dataSourceId, databaseName, schemaName, query);
        log.info("[metadata] getSmartSchemaContext success tableCount={}", result.getTables() != null ? result.getTables().size() : 0);
        return Result.success(result);
    }

    @PostMapping("/sql-schema-context")
    public Result<SchemaHintVO> getSchemaContextForSql(@RequestParam Long dataSourceId,
                                                       @RequestParam(required = false) String databaseName,
                                                       @RequestParam(required = false) String schemaName,
                                                       @RequestBody(required = false) Map<String, String> body) throws SQLException {
        String sql = body != null ? body.get("sql") : null;
        log.info("[metadata] getSchemaContextForSql dataSourceId={} databaseName={} sqlLen={}",
                dataSourceId, databaseName, sql != null ? sql.length() : 0);
        SchemaHintVO result = metadataService.getSchemaContextForSql(dataSourceId, databaseName, schemaName, sql);
        log.info("[metadata] getSchemaContextForSql success tableCount={}", result.getTables() != null ? result.getTables().size() : 0);
        return Result.success(result);
    }

    @GetMapping("/sequences")
    public Result<List<Map<String, Object>>> getSequences(@RequestParam Long dataSourceId,
                                                           @RequestParam(required = false) String schemaName) throws SQLException {
        log.info("[metadata] getSequences dataSourceId={}", dataSourceId);
        List<Map<String, Object>> result = metadataService.getSequences(dataSourceId, schemaName);
        log.info("[metadata] getSequences success resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }

    @GetMapping("/extensions")
    public Result<List<Map<String, Object>>> getExtensions(@RequestParam Long dataSourceId) throws SQLException {
        log.info("[metadata] getExtensions dataSourceId={}", dataSourceId);
        List<Map<String, Object>> result = metadataService.getExtensions(dataSourceId);
        log.info("[metadata] getExtensions success resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }

    @GetMapping("/tablespaces")
    public Result<List<Map<String, Object>>> getTablespaces(@RequestParam Long dataSourceId) throws SQLException {
        log.info("[metadata] getTablespaces dataSourceId={}", dataSourceId);
        List<Map<String, Object>> result = metadataService.getTablespaces(dataSourceId);
        log.info("[metadata] getTablespaces success resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }

    @PostMapping("/rename")
    public Result<Void> renameObject(@Valid @RequestBody RenameObjectDTO dto) throws SQLException {
        log.info("[metadata] renameObject type={} oldName={} newName={}", dto.getObjectType(), dto.getOldName(), dto.getNewName());
        metadataService.renameObject(dto);
        log.info("[metadata] renameObject success");
        return Result.success();
    }

    @PostMapping("/cache/evict")
    public Result<Void> evictCache(@RequestParam Long dataSourceId) {
        log.info("[metadata] evictCache dataSourceId={}", dataSourceId);
        DynamicDataSource.evictCacheForDataSource(dataSourceId);
        for (String cacheName : METADATA_CACHE_NAMES) {
            Cache cache = cacheManager.getCache(cacheName);
            if (cache != null) {
                cache.clear();
            }
        }
        log.info("[metadata] evictCache success");
        return Result.success();
    }

    @GetMapping("/ddl/table")
    public Result<String> exportTableDdl(@RequestParam Long dataSourceId,
                                         @RequestParam(required = false) String databaseName,
                                         @RequestParam(required = false) String schemaName,
                                         @RequestParam String tableName,
                                         @RequestParam(required = false, defaultValue = "true") boolean includeIndexes,
                                         @RequestParam(required = false, defaultValue = "true") boolean includeForeignKeys) throws SQLException {
        log.info("[metadata] exportTableDdl dataSourceId={} tableName={}", dataSourceId, tableName);
        long start = System.currentTimeMillis();
        ToolUsageRecord record = new ToolUsageRecord();
        record.setToolType("DDL_EXPORT");
        record.setDataSourceId(dataSourceId);
        record.setDatabaseName(databaseName);
        record.setParameters("{\"action\":\"table\",\"table\":\"" + tableName + "\"}");
        try {
            String result = ddlExportService.exportTableDdl(dataSourceId, databaseName, schemaName, tableName, includeIndexes, includeForeignKeys);
            record.setStatus("success");
            record.setResultSummary("{\"length\":" + (result != null ? result.length() : 0) + "}");
            log.info("[metadata] exportTableDdl success length={}", result != null ? result.length() : 0);
            return Result.success(result);
        } catch (Exception e) {
            record.setStatus("failed");
            record.setErrorMessage(e.getMessage());
            log.error("[metadata] exportTableDdl failed", e);
            throw e;
        } finally {
            record.setDuration(System.currentTimeMillis() - start);
            try { toolUsageRecordService.saveRecord(record); } catch (Exception ignored) {}
        }
    }

    @GetMapping("/ddl/object")
    public Result<String> exportObjectDdl(@RequestParam Long dataSourceId,
                                          @RequestParam(required = false) String databaseName,
                                          @RequestParam(required = false) String schemaName,
                                          @RequestParam String objectKind,
                                          @RequestParam String objectName,
                                          @RequestParam(required = false) String parentTableName) throws SQLException {
        log.info("[metadata] exportObjectDdl dataSourceId={} objectKind={} objectName={} parentTableName={}",
                dataSourceId, objectKind, objectName, parentTableName);
        String result = ddlExportService.exportObjectDdl(
                dataSourceId, databaseName, schemaName, objectKind, objectName, parentTableName);
        log.info("[metadata] exportObjectDdl success length={}", result != null ? result.length() : 0);
        return Result.success(result);
    }

    /** argSignature 可选，用于 PostgreSQL 同名重载精确定位，如 {@code "integer, text"}。 */
    @GetMapping("/routine-source")
    public Result<RoutineSourceVO> getRoutineSource(@RequestParam Long dataSourceId,
                                                     @RequestParam(required = false) String databaseName,
                                                     @RequestParam(required = false) String schemaName,
                                                     @RequestParam String objectKind,
                                                     @RequestParam String objectName,
                                                     @RequestParam(required = false) String argSignature)
            throws SQLException {
        log.info("[metadata] getRoutineSource dataSourceId={} objectKind={} objectName={} argSignature={}",
                dataSourceId, objectKind, objectName, argSignature);
        return Result.success(routineSourceService.getSource(
                dataSourceId, databaseName, schemaName, objectKind, objectName, argSignature));
    }

    @PostMapping("/routine-source/preview")
    public Result<String> previewRoutineSource(@Valid @RequestBody RoutineSourceSaveDTO request) {
        log.info("[metadata] previewRoutineSource dataSourceId={} objectKind={} objectName={}",
                request.getDataSourceId(), request.getObjectKind(), request.getObjectName());
        return Result.success(routineSourceService.previewSource(request));
    }

    @PutMapping("/routine-source")
    public Result<RoutineSourceSaveVO> saveRoutineSource(@Valid @RequestBody RoutineSourceSaveDTO request)
            throws SQLException {
        log.info("[metadata] saveRoutineSource dataSourceId={} objectKind={} objectName={}",
                request.getDataSourceId(), request.getObjectKind(), request.getObjectName());
        return Result.success(routineSourceService.saveSource(request));
    }

    @GetMapping("/ddl/database")
    public Result<String> exportDatabaseDdl(@RequestParam Long dataSourceId,
                                            @RequestParam String databaseName,
                                            @RequestParam(required = false) String schemaName,
                                            @RequestParam(required = false, defaultValue = "true") boolean includeIndexes,
                                            @RequestParam(required = false, defaultValue = "true") boolean includeForeignKeys,
                                            @RequestParam(required = false, defaultValue = "false") boolean includeViews,
                                            @RequestParam(required = false, defaultValue = "false") boolean includeProcedures) throws SQLException {
        log.info("[metadata] exportDatabaseDdl dataSourceId={} databaseName={}", dataSourceId, databaseName);
        long start = System.currentTimeMillis();
        ToolUsageRecord record = new ToolUsageRecord();
        record.setToolType("DDL_EXPORT");
        record.setDataSourceId(dataSourceId);
        record.setDatabaseName(databaseName);
        record.setParameters("{\"action\":\"database\",\"includeViews\":" + includeViews + ",\"includeProcedures\":" + includeProcedures + "}");
        try {
            String result = ddlExportService.exportDatabaseDdl(dataSourceId, databaseName, schemaName, includeIndexes, includeForeignKeys, includeViews, includeProcedures);
            record.setStatus("success");
            record.setResultSummary("{\"length\":" + (result != null ? result.length() : 0) + "}");
            log.info("[metadata] exportDatabaseDdl success length={}", result != null ? result.length() : 0);
            return Result.success(result);
        } catch (Exception e) {
            record.setStatus("failed");
            record.setErrorMessage(e.getMessage());
            log.error("[metadata] exportDatabaseDdl failed", e);
            throw e;
        } finally {
            record.setDuration(System.currentTimeMillis() - start);
            try { toolUsageRecordService.saveRecord(record); } catch (Exception ignored) {}
        }
    }

    @GetMapping("/data-dictionary")
    public Result<String> exportDataDictionary(@RequestParam Long dataSourceId,
                                                @RequestParam String databaseName,
                                                @RequestParam(required = false) String schemaName,
                                                @RequestParam(required = false) List<String> tableNames,
                                                @RequestParam(defaultValue = "html") String format) throws SQLException {
        return generateDataDictionaryResponse(dataSourceId, databaseName, schemaName, tableNames, format);
    }

    @PostMapping("/data-dictionary")
    public Result<String> exportDataDictionary(@RequestBody DataDictionaryExportRequest request) throws SQLException {
        String format = request.getFormat() == null || request.getFormat().isBlank()
                ? "html"
                : request.getFormat();
        return generateDataDictionaryResponse(
                request.getDataSourceId(),
                request.getDatabaseName(),
                request.getSchemaName(),
                request.getTableNames(),
                format
        );
    }

    private Result<String> generateDataDictionaryResponse(Long dataSourceId,
                                                           String databaseName,
                                                           String schemaName,
                                                           List<String> tableNames,
                                                           String format) throws SQLException {
        log.info("[metadata] exportDataDictionary dataSourceId={} databaseName={} format={} tableCount={}", dataSourceId, databaseName, format, tableNames != null ? tableNames.size() : 0);
        long start = System.currentTimeMillis();
        ToolUsageRecord record = new ToolUsageRecord();
        record.setToolType("DATA_DICTIONARY");
        record.setDataSourceId(dataSourceId);
        record.setDatabaseName(databaseName);
        record.setParameters("{\"format\":\"" + format + "\",\"tables\":" + (tableNames != null ? tableNames.size() : 0) + "}");
        try {
            String result = dataDictionaryService.generateDictionary(dataSourceId, databaseName, schemaName, tableNames, format);
            record.setStatus("success");
            record.setResultSummary("{\"format\":\"" + format + "\",\"length\":" + (result != null ? result.length() : 0) + "}");
            log.info("[metadata] exportDataDictionary success length={}", result != null ? result.length() : 0);
            return Result.success(result);
        } catch (Exception e) {
            record.setStatus("failed");
            record.setErrorMessage(e.getMessage());
            log.error("[metadata] exportDataDictionary failed", e);
            throw e;
        } finally {
            record.setDuration(System.currentTimeMillis() - start);
            try { toolUsageRecordService.saveRecord(record); } catch (Exception ignored) {}
        }
    }
}
