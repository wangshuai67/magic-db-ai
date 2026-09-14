package com.magicsqlai.service.impl;

import com.magicsqlai.capability.DatabaseCapabilityDialectFamily;
import com.magicsqlai.capability.DatabaseCapabilityDto;
import com.magicsqlai.capability.DatabaseCapabilityManifest;
import com.magicsqlai.capability.DatabaseCapabilitySupport;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.common.DbContextSwitcher;
import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.config.SqlSafetyConfig;
import com.magicsqlai.dto.ColumnTypeDTO;
import com.magicsqlai.dto.ResultQueryDTO;
import com.magicsqlai.dto.SqlExecuteDTO;
import com.magicsqlai.dto.SqlHistoryQueryDTO;
import com.magicsqlai.enums.DbTypeEnum;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.entity.SqlHistory;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.mapper.SqlHistoryMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.utils.TemporalFormatter;
import com.magicsqlai.service.ResultQueryCompiler;
import com.magicsqlai.service.SqlExecutionRegistries;
import com.magicsqlai.service.SqlExecutionRegistry;
import com.magicsqlai.service.SqlExecutorService;
import com.magicsqlai.service.SqlSafetyGuardService;
import com.magicsqlai.service.analyzer.SqlScriptSplitter;
import com.magicsqlai.utils.SqlIdentifierUtils;
import com.magicsqlai.utils.SqlServerSchemaQualifier;
import com.magicsqlai.vo.PageResult;
import com.magicsqlai.vo.ResultQueryCountVO;
import com.magicsqlai.vo.ResultQueryVO;
import com.magicsqlai.vo.SqlCancelResultVO;
import com.magicsqlai.vo.SqlCountResultVO;
import com.magicsqlai.vo.SqlHistoryVO;
import com.magicsqlai.vo.SqlBatchItemVO;
import com.magicsqlai.vo.SqlResultVO;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.beans.BeanUtils;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;

import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

@Slf4j
@Service
@RequiredArgsConstructor
public class SqlExecutorServiceImpl implements SqlExecutorService {

    private final DataSourceMapper dataSourceMapper;
    private final SqlHistoryMapper sqlHistoryMapper;
    private final DataSourcePasswordCrypto passwordCrypto;
    private final SqlSafetyGuardService sqlSafetyGuardService;
    private final SqlSafetyConfig sqlSafetyConfig;

    /** 独立初始化，避免改变现有测试依赖的五参构造。 */
    private final ResultQueryCompiler resultQueryCompiler = new ResultQueryCompiler();

    /** 无状态脚本切分器：直接初始化，不进 @RequiredArgsConstructor（保持 5 参构造不变）。 */
    private final SqlScriptSplitter sqlScriptSplitter = new SqlScriptSplitter();

    /**
     * 运行中语句注册表：与静态 EXPLAIN 共享，保持现有五参构造不变。
     */
    private final SqlExecutionRegistry executionRegistry = SqlExecutionRegistries.shared();

    @Value("${sql.query.default-max-rows:500}")
    private int defaultMaxRows;

    /** 与设置页「结果行数上限」的上界（100000）对齐，避免用户显式填的行数被静默截到 2000。 */
    @Value("${sql.query.hard-max-rows:100000}")
    private int hardMaxRows;

    /** 查询超时上限（秒）。客户端传更大的值会被收敛到这里，0 表示不限制。 */
    @Value("${sql.query.max-timeout-secs:3600}")
    private int maxQueryTimeoutSecs;

    /** fetchSize 上限。过大的 fetchSize 会让驱动一次性缓冲过多行，反而更容易 OOM。 */
    @Value("${sql.query.max-fetch-size:10000}")
    private int maxFetchSize;

    private static final Pattern QUERY_PATTERN = Pattern.compile("^\\s*(SELECT|SHOW|DESC|DESCRIBE|EXPLAIN|WITH|VALUES|TABLE)\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern NON_SUBQUERY_PATTERN = Pattern.compile("^\\s*(SHOW|DESC|DESCRIBE|EXPLAIN)\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern FROM_KEYWORD_PATTERN = Pattern.compile("\\bFROM\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern INSERT_PATTERN = Pattern.compile("^\\s*INSERT\\s+", Pattern.CASE_INSENSITIVE);
    private static final Pattern UPDATE_PATTERN = Pattern.compile("^\\s*UPDATE\\s+", Pattern.CASE_INSENSITIVE);
    private static final Pattern DELETE_PATTERN = Pattern.compile("^\\s*DELETE\\s+", Pattern.CASE_INSENSITIVE);
    private static final Pattern DDL_PATTERN = Pattern.compile("^\\s*(CREATE|ALTER|DROP|TRUNCATE)\\s+", Pattern.CASE_INSENSITIVE);
    private static final Pattern ROUTINE_PATTERN = Pattern.compile(
            "^\\s*(CALL|EXEC|EXECUTE)\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern IOTDB_READ_COMMAND_PATTERN = Pattern.compile(
            "^\\s*COUNT\\s+TIMESERIES\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern MANTICORE_READ_CALL_PATTERN = Pattern.compile(
            "^\\s*CALL\\s+PQ\\s*\\(", Pattern.CASE_INSENSITIVE);

    @Override
    public SqlResultVO execute(SqlExecuteDTO dto) {
        return executeInternal(dto, false);
    }

    @Override
    public SqlResultVO executeImport(SqlExecuteDTO dto) {
        return executeInternal(dto, true);
    }

    private SqlResultVO executeInternal(SqlExecuteDTO dto, boolean importExecution) {
        long startTime = System.currentTimeMillis();

        DataSource dataSource = dataSourceMapper.selectById(dto.getDataSourceId());
        if (dataSource == null) {
            throw new BusinessException("数据源不存在");
        }

        String sql = dto.getSql().trim();
        String sqlType = detectSqlType(sql);
        String executionId = resolveExecutionId(dto);
        List<String> statements = splitStatements(dataSource.getDbType(), sql);
        enforceExecutionCapabilities(dataSource.getDbType(), statements, dto, importExecution);

        if (sqlSafetyConfig.isGuardEnabled()
                && !areVerifiedReadResultCommands(dataSource.getDbType(), statements)) {
            var safetyCheck = sqlSafetyGuardService.inspect(sql, dataSource.getDbType());
            if (!safetyCheck.isSafe()) {
                throw new BusinessException(403, "[安全守卫] " + safetyCheck.getReason());
            }
        }

        SqlResultVO result = new SqlResultVO();
        result.setSqlType(sqlType);
        result.setExecutionId(executionId);
        boolean stoppedByCancel = false;

        // 注册放在 try 之前：executionId 冲突要作为请求错误抛给调用方，
        // 不能被下面的 catch 当成一次普通的 SQL 执行失败吞掉。
        SqlExecutionRegistry.Registration registration =
                registerExecution(executionId, dto.getDataSourceId(), dto.getDatabaseName());
        try {
            ExecutionOptions options = buildExecutionOptions(registration, dto);
            DataSource decrypted = withDecryptedPassword(dataSource);
            DbTypeEnum dbEnum = DbTypeEnum.fromName(dataSource.getDbType());
            ExecutionContext context = resolveExecutionContext(
                    dbEnum,
                    dto.getDatabaseName(),
                    dto.getSchemaName()
            );
            JdbcTemplate jdbcTemplate = DynamicDataSource.getJdbcTemplate(decrypted, context.databaseName());

            // Schema-only databases keep the original connection target (for example Oracle SID/service)
            // and switch the selected workspace schema on the established session.
            //
            // 会话级切换（ALTER SESSION SET CURRENT_SCHEMA / USE / SET search_path）必须与
            // 批内所有语句落在同一物理连接上：Druid 池化下 jdbcTemplate 每次操作借还的连接
            // 不保证相同，切在连接 A、语句跑在连接 B 时查询会落到连接默认 schema（实测
            // 2026-09-09：Oracle 导出 SELECT 返回 0 行、表实际在 E2E_TEST）。因此把
            // 「切换 + 整批执行」固定到 SingleConnectionDataSource 包装的同一连接上。
            boolean stopOnError = Boolean.TRUE.equals(dto.getStopOnError());
            boolean transactional = shouldUseTransaction(dto);
            final BatchExecutionStats stats;
            if (context.schemaName() != null) {
                try (java.sql.Connection pinnedCon = org.springframework.jdbc.datasource.DataSourceUtils
                        .getConnection(Objects.requireNonNull(jdbcTemplate.getDataSource()))) {
                    try {
                        JdbcTemplate pinned = new JdbcTemplate(
                                new org.springframework.jdbc.datasource.SingleConnectionDataSource(pinnedCon, true));
                        switchSchema(pinned, dataSource.getDbType(), context.schemaName());
                        stats = executeBatch(pinned, dto, statements, stopOnError, transactional, options);
                    } finally {
                        org.springframework.jdbc.datasource.DataSourceUtils.releaseConnection(
                                pinnedCon, jdbcTemplate.getDataSource());
                    }
                }
            } else {
                stats = executeBatch(jdbcTemplate, dto, statements, stopOnError, transactional, options);
            }
            List<SqlBatchItemVO> batchItems = stats.items();
            int totalRowCount = stats.totalRowCount();
            int totalUpdateCount = stats.totalUpdateCount();
            boolean anyTruncated = stats.anyTruncated();
            boolean hasErrors = stats.hasErrors();
            stoppedByCancel = stats.stoppedByCancel();
            result.setBatchItems(batchItems);
            result.setHasErrors(hasErrors);

            // 判断整体类型：有查询结果则为 QUERY，否则为 OTHER
            boolean hasQuery = batchItems.stream().anyMatch(i -> "QUERY".equals(i.getSqlType()) && i.getData() != null && i.getSuccess());
            int successCount = (int) batchItems.stream().filter(SqlBatchItemVO::getSuccess).count();
            int stmtCount = batchItems.size();
            result.setSuccess(!hasErrors && successCount == stmtCount);
            if (hasQuery) {
                result.setSqlType("QUERY");
                // 第一个查询结果放到顶层保持兼容
                SqlBatchItemVO firstQuery = batchItems.stream().filter(i -> "QUERY".equals(i.getSqlType()) && i.getData() != null && i.getSuccess()).findFirst().orElse(null);
                if (firstQuery != null) {
                    result.setColumns(firstQuery.getColumns());
                    result.setColumnTypes(firstQuery.getColumnTypes());
                    result.setData(firstQuery.getData());
                    result.setRowCount(firstQuery.getRowCount());
                    result.setTruncated(firstQuery.getTruncated());
                    result.setMaxRows(firstQuery.getMaxRows());
                }
                int queryCount = (int) batchItems.stream().filter(i -> "QUERY".equals(i.getSqlType()) && i.getSuccess()).count();
                if (stmtCount > 1) {
                    if (hasErrors) {
                        result.setMessage("执行完成，" + successCount + "/" + stmtCount + " 条成功，" + (stmtCount - successCount) + " 条失败");
                    } else {
                        result.setMessage(queryCount + " 个查询结果，共 " + totalRowCount + " 行" + (anyTruncated ? "（部分已截断）" : ""));
                    }
                } else if (anyTruncated) {
                    result.setMessage("查询成功，仅返回前 " + result.getMaxRows() + " 行");
                }
            } else {
                result.setSqlType("OTHER");
                result.setUpdateCount(totalUpdateCount);
                if (stmtCount > 1) {
                    if (hasErrors) {
                        result.setMessage("执行完成，" + successCount + "/" + stmtCount + " 条成功，" + (stmtCount - successCount) + " 条失败");
                    } else {
                        result.setMessage(stmtCount + " 条语句执行完成，共影响 " + totalUpdateCount + " 行");
                    }
                } else {
                    if (hasErrors) {
                        String errorMsg = batchItems.isEmpty() ? "执行失败" : batchItems.get(0).getMessage();
                        result.setMessage(errorMsg != null ? errorMsg : "执行失败");
                    } else {
                        result.setMessage(totalUpdateCount > 0 ? "执行成功，影响 " + totalUpdateCount + " 行" : "执行成功");
                    }
                }
            }

            // 传 stats.firstError()：批量路径的异常被收进 batchItems 没往外抛，
            // 不给它异常就无法把超时和取消跟普通 SQL 错误区分开。
            applyTerminalStatus(result, registration, stats.firstError());
            if (stoppedByCancel && !"cancelled".equals(result.getStatus())) {
                // 脚本被中途停下、剩余语句没执行：即使已执行的那几条都成功了，
                // 也不能报 success —— 那会让用户以为整个脚本跑完了。
                result.setStatus("cancelled");
                result.setMessage("查询已取消，剩余语句未执行");
            }

        } catch (Exception e) {
            applyTerminalStatus(result, registration, e);
            if ("cancelled".equals(result.getStatus())) {
                // 用户主动取消不是故障，按 info 记一条即可，不刷 error 栈。
                log.info("[sql-cancel] execution cancelled executionId={}", executionId);
            } else {
                log.error("SQL execution failed", e);
            }
            result.setSuccess(false);
            if (result.getMessage() == null) {
                String msg = getRootCauseMessage(e);
                result.setMessage(msg != null ? msg : "执行失败");
            }
        } finally {
            executionRegistry.unregister(registration);
        }

        result.setExecutionTime(System.currentTimeMillis() - startTime);
        saveHistory(dto, result);
        return result;
    }

    @Override
    public SqlResultVO executeSelect(SqlExecuteDTO dto) {
        String sql = dto.getSql().trim();
        String sqlType = detectSqlType(sql);
        
        if (!"QUERY".equals(sqlType)) {
            throw new BusinessException("只允许执行查询语句");
        }
        
        if (dto.getOffset() == null && dto.getLimit() == null) {
            return execute(dto);
        }

        long startTime = System.currentTimeMillis();
        DataSource dataSource = dataSourceMapper.selectById(dto.getDataSourceId());
        if (dataSource == null) {
            throw new BusinessException("Data source not found");
        }
        enforceQueryCapability(dataSource.getDbType());

        if (sqlSafetyConfig.isGuardEnabled()) {
            var safetyCheck = sqlSafetyGuardService.inspect(sql, dataSource.getDbType());
            if (!safetyCheck.isSafe()) {
                throw new BusinessException(403, "[Safety Guard] " + safetyCheck.getReason());
            }
        }

        String executionId = resolveExecutionId(dto);
        SqlResultVO result = new SqlResultVO();
        result.setSqlType("QUERY");
        result.setExecutionId(executionId);

        SqlExecutionRegistry.Registration registration =
                registerExecution(executionId, dto.getDataSourceId(), dto.getDatabaseName());
        try {
            ExecutionOptions options = buildExecutionOptions(registration, dto);
            DataSource decrypted = withDecryptedPassword(dataSource);
            DbTypeEnum dbEnum = DbTypeEnum.fromName(dataSource.getDbType());
            ExecutionContext context = resolveExecutionContext(
                    dbEnum,
                    dto.getDatabaseName(),
                    dto.getSchemaName()
            );
            JdbcTemplate jdbcTemplate = DynamicDataSource.getJdbcTemplate(decrypted, context.databaseName());

            // Schema-only databases keep the original connection target (for example Oracle SID/service)
            // and switch the selected workspace schema on the established session.
            // 与 execute() 主路径同因：会话级切换必须与查询同一物理连接（Druid 池化借还
            // 不保证同连接，切在 A 查在 B 会落到连接默认 schema —— 2026-09-09 实测）。
            int offset = Math.max(dto.getOffset() == null ? 0 : dto.getOffset(), 0);
            final boolean pgNeedsSchemaPin = context.schemaName() != null;
            int limit = resolvePageLimit(dto);
            boolean includeTotal = Boolean.TRUE.equals(dto.getIncludeTotal());
            PaginatedQueryResult page;
            if (pgNeedsSchemaPin) {
                try (java.sql.Connection pinnedCon = org.springframework.jdbc.datasource.DataSourceUtils
                        .getConnection(Objects.requireNonNull(jdbcTemplate.getDataSource()))) {
                    try {
                        JdbcTemplate pinned = new JdbcTemplate(
                                new org.springframework.jdbc.datasource.SingleConnectionDataSource(pinnedCon, true));
                        switchSchema(pinned, dataSource.getDbType(), context.schemaName());
                        page = executePaginatedQuery(pinned, dataSource.getDbType(), sql, offset, limit, options, includeTotal);
                    } finally {
                        org.springframework.jdbc.datasource.DataSourceUtils.releaseConnection(
                                pinnedCon, jdbcTemplate.getDataSource());
                    }
                }
            } else {
                page = executePaginatedQuery(
                        jdbcTemplate, dataSource.getDbType(), sql, offset, limit, options, includeTotal);
            }

            result.setSuccess(true);
            result.setColumns(page.columns());
            result.setColumnTypes(page.columnTypes());
            result.setData(page.data());
            result.setRowCount(page.data().size());
            result.setTruncated(false);
            result.setMaxRows(limit);
            result.setTotalRows(page.totalRows());
            result.setTotalState(page.totalState());
            result.setOffset(offset);
            result.setLimit(limit);
            result.setMessage(buildPageMessage(page));
            applyTerminalStatus(result, registration, null);
        } catch (Exception e) {
            applyTerminalStatus(result, registration, e);
            if ("cancelled".equals(result.getStatus())) {
                log.info("[sql-cancel] select cancelled executionId={}", executionId);
            } else {
                log.error("SQL select execution failed", e);
            }
            result.setSuccess(false);
            if (result.getMessage() == null) {
                String msg = getRootCauseMessage(e);
                result.setMessage(msg != null ? msg : "Execution failed");
            }
        } finally {
            executionRegistry.unregister(registration);
        }

        result.setExecutionTime(System.currentTimeMillis() - startTime);
        saveHistory(dto, result);
        return result;
    }

    @Override
    public ResultQueryVO queryResultPage(ResultQueryDTO dto) {
        DataSource dataSource = requireResultQueryDataSource(dto);
        dto.setOffset(Math.max(dto.getOffset() == null ? 0 : dto.getOffset(), 0));
        dto.setLimit(resolveResultPageLimit(dto));
        ResultQueryCompiler.CompileResult compiled = resultQueryCompiler.compile(dto, dataSource.getDbType(), false);
        ResultQueryVO vo = resultQueryView(compiled);
        if (!compiled.supported()) return vo;
        ensureSafeResultQuery(dto, dataSource);

        long startTime = System.currentTimeMillis();
        String executionId = resolveResultExecutionId(dto);
        SqlResultVO result = new SqlResultVO();
        result.setSqlType("QUERY");
        result.setExecutionId(executionId);
        SqlExecutionRegistry.Registration registration =
                registerExecution(executionId, dto.getDataSourceId(), dto.getDatabaseName());
        try {
            JdbcTemplate jdbcTemplate = resultQueryJdbcTemplate(dto, dataSource);
            ExecutionOptions options = buildResultExecutionOptions(registration, dto);
            QueryExecutionResult queryResult = executePreparedQuery(
                    jdbcTemplate, compiled.pageSql(), compiled.parameters(), options);
            int offset = Math.max(dto.getOffset() == null ? 0 : dto.getOffset(), 0);
            int limit = resolveResultPageLimit(dto);
            int fetched = queryResult.data().size();
            result.setSuccess(true);
            result.setColumns(queryResult.columns());
            result.setColumnTypes(queryResult.columnTypes());
            result.setData(queryResult.data());
            result.setRowCount(fetched);
            result.setTruncated(false);
            result.setMaxRows(limit);
            result.setOffset(offset);
            result.setLimit(limit);
            if (fetched < limit) {
                result.setTotalRows((long) offset + fetched);
                result.setTotalState(TOTAL_STATE_EXACT);
            } else {
                result.setTotalRows(null);
                result.setTotalState(TOTAL_STATE_UNKNOWN);
            }
            result.setMessage(buildPageMessage(new PaginatedQueryResult(
                    queryResult.columns(), queryResult.data(), result.getTotalRows(), result.getTotalState())));
            applyTerminalStatus(result, registration, null);
        } catch (Exception e) {
            applyTerminalStatus(result, registration, e);
            result.setSuccess(false);
            if (result.getMessage() == null) {
                String message = getRootCauseMessage(e);
                result.setMessage(message != null ? message : "数据库筛选查询失败");
            }
            if (!"cancelled".equals(result.getStatus())) {
                log.warn("[result-query] page failed executionId={} reason={}", executionId, result.getMessage());
            }
        } finally {
            executionRegistry.unregister(registration);
        }
        result.setExecutionTime(System.currentTimeMillis() - startTime);
        vo.setResult(result);
        return vo;
    }

    @Override
    public ResultQueryCountVO countResultRows(ResultQueryDTO dto) {
        DataSource dataSource = requireResultQueryDataSource(dto);
        ResultQueryCompiler.CompileResult compiled = resultQueryCompiler.compile(dto, dataSource.getDbType(), true);
        ResultQueryCountVO vo = new ResultQueryCountVO();
        vo.setSupported(compiled.supported());
        vo.setReason(compiled.reason());
        vo.setPreviewSql(compiled.previewSql());
        if (!compiled.supported()) return vo;
        ensureSafeResultQuery(dto, dataSource);

        long startTime = System.currentTimeMillis();
        String executionId = resolveResultExecutionId(dto);
        SqlCountResultVO count = new SqlCountResultVO();
        count.setExecutionId(executionId);
        SqlExecutionRegistry.Registration registration =
                registerExecution(executionId, dto.getDataSourceId(), dto.getDatabaseName());
        try {
            JdbcTemplate jdbcTemplate = resultQueryJdbcTemplate(dto, dataSource);
            ExecutionOptions options = buildResultExecutionOptions(registration, dto);
            long total = executePreparedCount(jdbcTemplate, compiled.pageSql(), compiled.parameters(), options);
            count.setSuccess(true);
            count.setTotalRows(total);
            count.setTotalState(TOTAL_STATE_EXACT);
            count.setStatus(registration.isCancelRequested() ? "cancelled" : "success");
        } catch (Exception e) {
            count.setSuccess(false);
            count.setTotalRows(null);
            count.setTotalState(TOTAL_STATE_UNKNOWN);
            if (registration.isCancelRequested()) {
                count.setStatus("cancelled");
                count.setMessage("统计已取消");
            } else if (isTimeout(e)) {
                count.setStatus("timed_out");
                count.setMessage("统计超时");
            } else {
                count.setStatus("error");
                count.setMessage(Optional.ofNullable(getRootCauseMessage(e)).orElse("统计失败"));
                log.warn("[result-query] count failed executionId={} reason={}", executionId, count.getMessage());
            }
        } finally {
            executionRegistry.unregister(registration);
        }
        count.setExecutionTime(System.currentTimeMillis() - startTime);
        vo.setResult(count);
        return vo;
    }

    private DataSource requireResultQueryDataSource(ResultQueryDTO dto) {
        DataSource dataSource = dataSourceMapper.selectById(dto.getDataSourceId());
        if (dataSource == null) throw new BusinessException("Data source not found");
        enforceQueryCapability(dataSource.getDbType());
        return dataSource;
    }

    private void ensureSafeResultQuery(ResultQueryDTO dto, DataSource dataSource) {
        if (!sqlSafetyConfig.isGuardEnabled()) return;
        var safetyCheck = sqlSafetyGuardService.inspect(dto.getBaseSql().trim(), dataSource.getDbType());
        if (!safetyCheck.isSafe()) {
            throw new BusinessException(403, "[Safety Guard] " + safetyCheck.getReason());
        }
    }

    private JdbcTemplate resultQueryJdbcTemplate(ResultQueryDTO dto, DataSource dataSource) throws java.sql.SQLException {
        DataSource decrypted = withDecryptedPassword(dataSource);
        DbTypeEnum dbEnum = DbTypeEnum.fromName(dataSource.getDbType());
        ExecutionContext context = resolveExecutionContext(dbEnum, dto.getDatabaseName(), dto.getSchemaName());
        JdbcTemplate jdbcTemplate = DynamicDataSource.getJdbcTemplate(decrypted, context.databaseName());
        if (context.schemaName() != null) switchSchema(jdbcTemplate, dataSource.getDbType(), context.schemaName());
        return jdbcTemplate;
    }

    private ResultQueryVO resultQueryView(ResultQueryCompiler.CompileResult compiled) {
        ResultQueryVO vo = new ResultQueryVO();
        vo.setSupported(compiled.supported());
        vo.setReason(compiled.reason());
        vo.setBaseSql(compiled.baseSql());
        vo.setFilteredSql(compiled.filteredSql());
        vo.setSortedSql(compiled.sortedSql());
        vo.setPageSql(compiled.pageSql());
        vo.setPreviewSql(compiled.previewSql());
        return vo;
    }

    private static String resolveResultExecutionId(ResultQueryDTO dto) {
        return dto.getExecutionId() == null || dto.getExecutionId().isBlank()
                ? "srv-" + UUID.randomUUID()
                : dto.getExecutionId().trim();
    }

    private ExecutionOptions buildResultExecutionOptions(
            SqlExecutionRegistry.Registration registration, ResultQueryDTO dto) {
        return new ExecutionOptions(registration,
                clampPositive(dto.getTimeoutSecs(), maxQueryTimeoutSecs),
                clampPositive(dto.getFetchSize(), maxFetchSize));
    }

    private static int clampPositive(Integer requested, int max) {
        if (requested == null || requested <= 0) return 0;
        return max > 0 ? Math.min(requested, max) : requested;
    }

    private int resolveResultPageLimit(ResultQueryDTO dto) {
        int requested = dto.getLimit() == null || dto.getLimit() <= 0 ? defaultMaxRows : dto.getLimit();
        return Math.min(requested, hardMaxRows);
    }

    private static QueryExecutionResult executePreparedQuery(
            JdbcTemplate jdbcTemplate, String sql,
            List<ResultQueryCompiler.BoundParameter> parameters, ExecutionOptions options) {
        return jdbcTemplate.execute((java.sql.Connection con) -> {
            try (PreparedStatement stmt = con.prepareStatement(sql)) {
                tuneStatement(stmt, options);
                bindParameters(stmt, parameters);
                try (ResultSet rs = stmt.executeQuery()) {
                    ResultSetMetaData metaData = rs.getMetaData();
                    int columnCount = metaData.getColumnCount();
                    List<String> columns = buildColumnKeys(metaData);
                    Map<String, ColumnTypeDTO> columnTypes = buildColumnTypes(metaData, columns);
                    List<Map<String, Object>> rows = new ArrayList<>();
                    while (rs.next()) {
                        Map<String, Object> row = new LinkedHashMap<>();
                        for (int i = 1; i <= columnCount; i++) row.put(columns.get(i - 1), safeColumnValue(rs, i));
                        rows.add(row);
                    }
                    return new QueryExecutionResult(columns, columnTypes, rows, false, rows.size());
                }
            } finally {
                untuneStatement(options);
            }
        });
    }

    private static long executePreparedCount(
            JdbcTemplate jdbcTemplate, String sql,
            List<ResultQueryCompiler.BoundParameter> parameters, ExecutionOptions options) {
        Long total = jdbcTemplate.execute((java.sql.Connection con) -> {
            try (PreparedStatement stmt = con.prepareStatement(sql)) {
                stmt.setMaxRows(1);
                tuneStatement(stmt, options);
                bindParameters(stmt, parameters);
                try (ResultSet rs = stmt.executeQuery()) {
                    return rs.next() ? rs.getLong(1) : 0L;
                }
            } finally {
                untuneStatement(options);
            }
        });
        return total == null ? 0L : total;
    }

    private static void bindParameters(
            PreparedStatement stmt, List<ResultQueryCompiler.BoundParameter> parameters) throws SQLException {
        for (int i = 0; i < parameters.size(); i++) {
            ResultQueryCompiler.BoundParameter parameter = parameters.get(i);
            if (parameter.jdbcType() == null) stmt.setObject(i + 1, parameter.value());
            else stmt.setObject(i + 1, parameter.value(), parameter.jdbcType());
        }
    }

    @Override
    public List<SqlHistoryVO> getHistory(Long dataSourceId, Integer limit) {
        int resolvedLimit = (limit == null || limit <= 0) ? 50 : Math.min(limit, 200);

        LambdaQueryWrapper<SqlHistory> queryWrapper = new LambdaQueryWrapper<SqlHistory>()
                .orderByDesc(SqlHistory::getCreateTime)
                .last("LIMIT " + resolvedLimit);

        if (dataSourceId != null) {
            queryWrapper.eq(SqlHistory::getDataSourceId, dataSourceId);
        }

        return sqlHistoryMapper.selectList(queryWrapper).stream()
                .map(this::toHistoryVO)
                .collect(Collectors.toList());
    }

    @Override
    public PageResult<SqlHistoryVO> searchHistory(SqlHistoryQueryDTO query) {
        int page = query.getPage() == null || query.getPage() < 1 ? 1 : query.getPage();
        int pageSize = query.getPageSize() == null || query.getPageSize() < 1 ? 20 : Math.min(query.getPageSize(), 100);

        // Build base wrapper without ORDER BY (for count)
        LambdaQueryWrapper<SqlHistory> baseWrapper = new LambdaQueryWrapper<>();
        if (query.getDataSourceId() != null) {
            baseWrapper.eq(SqlHistory::getDataSourceId, query.getDataSourceId());
        }
        if (query.getKeyword() != null && !query.getKeyword().isBlank()) {
            baseWrapper.like(SqlHistory::getSqlContent, query.getKeyword().trim());
        }
        if (query.getStatus() != null) {
            baseWrapper.eq(SqlHistory::getStatus, query.getStatus());
        }
        if (query.getStartTime() != null) {
            baseWrapper.ge(SqlHistory::getCreateTime, query.getStartTime());
        }
        if (query.getEndTime() != null) {
            baseWrapper.le(SqlHistory::getCreateTime, query.getEndTime());
        }
        if (query.getDatabaseName() != null && !query.getDatabaseName().isBlank()) {
            baseWrapper.eq(SqlHistory::getDatabaseName, query.getDatabaseName().trim());
        }

        long total = sqlHistoryMapper.selectCount(baseWrapper);

        // Build list wrapper with ORDER BY and LIMIT
        LambdaQueryWrapper<SqlHistory> listWrapper = baseWrapper.clone()
                .orderByDesc(SqlHistory::getCreateTime)
                .last("LIMIT " + pageSize + " OFFSET " + (page - 1) * pageSize);

        List<SqlHistoryVO> records = sqlHistoryMapper.selectList(listWrapper).stream()
                .map(this::toHistoryVO)
                .collect(Collectors.toList());

        return PageResult.of(records, total, page, pageSize);
    }

    /**
     * 取客户端传入的 executionId，缺失时补一个。
     *
     * <p>补出来的 id 客户端并不知道，所以这次执行实际上无法被取消 —— 这对
     * MCP、AI 等非交互调用是可接受的：它们没有停止按钮。
     */
    private static String resolveExecutionId(SqlExecuteDTO dto) {
        String provided = dto.getExecutionId();
        if (provided != null && !provided.isBlank()) {
            return provided.trim();
        }
        return "srv-" + UUID.randomUUID();
    }

    /**
     * 注册这次执行。executionId 与运行中的执行冲突时按 409 拒绝。
     *
     * <p>不静默换一个新 id：那样前端手里的 id 会对不上正在跑的语句，停止按钮会静默失效。
     */
    private SqlExecutionRegistry.Registration registerExecution(String executionId, Long dataSourceId, String databaseName) {
        try {
            return executionRegistry.register(executionId, dataSourceId, databaseName);
        } catch (IllegalStateException e) {
            throw new BusinessException(409, "该执行标识正在使用中，请勿重复提交同一次执行");
        }
    }

    private ExecutionOptions buildExecutionOptions(SqlExecutionRegistry.Registration registration, SqlExecuteDTO dto) {
        return new ExecutionOptions(registration, resolveTimeoutSecs(dto), resolveFetchSize(dto));
    }

    /** 解析查询超时：null/<=0 视为不限制，其余收敛到 {@code maxQueryTimeoutSecs}。 */
    private int resolveTimeoutSecs(SqlExecuteDTO dto) {
        Integer requested = dto.getTimeoutSecs();
        if (requested == null || requested <= 0) {
            return 0;
        }
        if (maxQueryTimeoutSecs > 0) {
            return Math.min(requested, maxQueryTimeoutSecs);
        }
        return requested;
    }

    /** 解析 fetchSize：null/<=0 表示用驱动默认值，其余收敛到 {@code maxFetchSize}。 */
    private int resolveFetchSize(SqlExecuteDTO dto) {
        Integer requested = dto.getFetchSize();
        if (requested == null || requested <= 0) {
            return 0;
        }
        if (maxFetchSize > 0) {
            return Math.min(requested, maxFetchSize);
        }
        return requested;
    }

    /**
     * 判定执行终态。
     *
     * <p>不靠匹配驱动错误文案来识别取消和超时：那些文案随数据库、驱动版本和语言环境变化
     * （"Query execution was interrupted"、"statement canceled due to user request"、
     * "ORA-01013" …），靠字符串匹配一定会漏判，把取消显示成 SQL 语法错误。
     * 这里改为看两个确定的信号：注册表里的取消标记，和 {@link java.sql.SQLTimeoutException}。
     */
    private void applyTerminalStatus(SqlResultVO result, SqlExecutionRegistry.Registration registration, Exception error) {
        boolean cancelRequested = registration != null && registration.isCancelRequested();
        if (error == null) {
            if (!Boolean.FALSE.equals(result.getSuccess())) {
                // 取消请求发出后语句仍跑完了（取消到得太晚）：结果是完整的，如实报 success。
                result.setStatus("success");
                return;
            }
            // 批量执行把每条语句的异常收进 batchItems 而不往外抛，所以取消导致的失败
            // 到这里 error 是 null。此时仍要判成 cancelled，否则前端会把用户主动停止
            // 显示成一次 SQL 执行错误。
            if (cancelRequested) {
                result.setStatus("cancelled");
                result.setMessage("查询已取消");
                return;
            }
            result.setStatus("error");
            return;
        }
        // 先判取消再判超时：多数驱动（含 H2）把「语句被 cancel」也报成
        // SQLTimeoutException（SQLSTATE 57014），先判超时会把用户主动取消误报成超时。
        // 用户明确点了停止时，取消就是原因，无论驱动用哪个异常类型表达。
        if (cancelRequested) {
            result.setStatus("cancelled");
            result.setMessage("查询已取消");
            return;
        }
        if (isTimeout(error)) {
            result.setStatus("timed_out");
            result.setMessage("查询已超时并被中止");
            return;
        }
        result.setStatus("error");
    }

    /**
     * 沿 cause 链识别 JDBC 查询超时。
     * PostgreSQL JDBC 的 Statement.setQueryTimeout 会抛普通 SQLException，SQLState=57014，
     * 而不是 SQLTimeoutException；主动取消已在调用方通过 registration 标记优先判定。
     */
    private static boolean isTimeout(Throwable error) {
        Throwable cause = error;
        while (cause != null) {
            if (cause instanceof java.sql.SQLTimeoutException) {
                return true;
            }
            if (cause instanceof java.sql.SQLException sqlException
                    && "57014".equals(sqlException.getSQLState())) {
                return true;
            }
            if (cause.getCause() == cause) {
                break;
            }
            cause = cause.getCause();
        }
        return false;
    }

    @Override
    public SqlCancelResultVO cancelExecution(String executionId) {
        SqlCancelResultVO vo = new SqlCancelResultVO();
        vo.setExecutionId(executionId);

        SqlExecutionRegistry.CancelOutcome outcome = executionRegistry.cancelOrRemember(executionId);
        switch (outcome) {
            case CANCELLED -> {
                vo.setStatus("cancelled");
                vo.setFound(true);
                vo.setCancelRequested(true);
                vo.setMessage("已向数据库发出取消请求");
            }
            case PENDING -> {
                vo.setStatus("pending");
                vo.setFound(true);
                vo.setCancelRequested(true);
                vo.setMessage("取消请求已登记，语句开始执行后立即取消");
            }
            case ALREADY_FINISHED -> {
                vo.setStatus("already_finished");
                vo.setFound(true);
                vo.setCancelRequested(false);
                vo.setMessage("该查询已执行完成");
            }
            case UNSUPPORTED -> {
                vo.setStatus("unsupported");
                vo.setFound(true);
                vo.setCancelRequested(true);
                vo.setMessage("当前数据库驱动不支持取消查询");
            }
            case FAILED -> {
                vo.setStatus("failed");
                vo.setFound(true);
                vo.setCancelRequested(true);
                vo.setMessage("取消请求执行失败");
            }
            default -> {
                vo.setStatus("not_found");
                vo.setFound(false);
                vo.setCancelRequested(false);
                vo.setMessage("未找到对应的执行");
            }
        }
        return vo;
    }

    @Override
    public SqlCountResultVO countRows(SqlExecuteDTO dto) {
        String sql = dto.getSql().trim();
        if (!"QUERY".equals(detectSqlType(sql))) {
            throw new BusinessException("只允许统计查询语句的行数");
        }

        long startTime = System.currentTimeMillis();
        DataSource dataSource = dataSourceMapper.selectById(dto.getDataSourceId());
        if (dataSource == null) {
            throw new BusinessException("Data source not found");
        }
        enforceQueryCapability(dataSource.getDbType());

        if (sqlSafetyConfig.isGuardEnabled()) {
            var safetyCheck = sqlSafetyGuardService.inspect(sql, dataSource.getDbType());
            if (!safetyCheck.isSafe()) {
                throw new BusinessException(403, "[Safety Guard] " + safetyCheck.getReason());
            }
        }

        String executionId = resolveExecutionId(dto);
        SqlCountResultVO vo = new SqlCountResultVO();
        vo.setExecutionId(executionId);

        SqlExecutionRegistry.Registration registration =
                registerExecution(executionId, dto.getDataSourceId(), dto.getDatabaseName());
        try {
            ExecutionOptions options = buildExecutionOptions(registration, dto);
            DataSource decrypted = withDecryptedPassword(dataSource);
            DbTypeEnum dbEnum = DbTypeEnum.fromName(dataSource.getDbType());
            ExecutionContext context = resolveExecutionContext(
                    dbEnum, dto.getDatabaseName(), dto.getSchemaName());
            JdbcTemplate jdbcTemplate = DynamicDataSource.getJdbcTemplate(decrypted, context.databaseName());
            final long total;
            if (context.schemaName() != null) {
                try (java.sql.Connection pinnedCon = org.springframework.jdbc.datasource.DataSourceUtils
                        .getConnection(Objects.requireNonNull(jdbcTemplate.getDataSource()))) {
                    try {
                        JdbcTemplate pinned = new JdbcTemplate(
                                new org.springframework.jdbc.datasource.SingleConnectionDataSource(pinnedCon, true));
                        switchSchema(pinned, dataSource.getDbType(), context.schemaName());
                        total = countQueryRows(pinned, sql, options);
                    } finally {
                        org.springframework.jdbc.datasource.DataSourceUtils.releaseConnection(
                                pinnedCon, jdbcTemplate.getDataSource());
                    }
                }
            } else {
                total = countQueryRows(jdbcTemplate, sql, options);
            }
            vo.setSuccess(true);
            vo.setTotalRows(total);
            // 回退路径按 FALLBACK_COUNT_MAX_ROWS 截断，数到上限就说明真实总数只会更多。
            vo.setTotalState(total >= FALLBACK_COUNT_MAX_ROWS ? TOTAL_STATE_ESTIMATED : TOTAL_STATE_EXACT);
            vo.setStatus(registration.isCancelRequested() ? "cancelled" : "success");
        } catch (Exception e) {
            // 统计失败只影响总数这一个字段：调用方保留已经显示的结果集，只把总数标成失败。
            vo.setSuccess(false);
            vo.setTotalRows(null);
            vo.setTotalState(TOTAL_STATE_UNKNOWN);
            if (registration.isCancelRequested()) {
                vo.setStatus("cancelled");
                vo.setMessage("统计已取消");
                log.info("[sql-cancel] count cancelled executionId={}", executionId);
            } else if (isTimeout(e)) {
                vo.setStatus("timed_out");
                vo.setMessage("统计超时");
            } else {
                vo.setStatus("error");
                String msg = getRootCauseMessage(e);
                vo.setMessage(msg != null ? msg : "统计失败");
                log.warn("[sql-count] count failed executionId={} reason={}", executionId, vo.getMessage());
            }
        } finally {
            executionRegistry.unregister(registration);
        }

        vo.setExecutionTime(System.currentTimeMillis() - startTime);
        // 统计不写执行历史：它是同一次查询的附属动作，单独记一条会把历史刷满重复的 COUNT。
        return vo;
    }

    /**
     * 应用关闭时尽力取消所有在跑的语句，避免连接池里留下跑着长查询的连接。
     */
    @jakarta.annotation.PreDestroy
    public void shutdownExecutions() {
        int active = executionRegistry.activeCount();
        if (active > 0) {
            log.info("[sql-cancel] cancelling {} running execution(s) on shutdown", active);
        }
        executionRegistry.shutdown();
    }

    private int resolveMaxRows(SqlExecuteDTO dto) {
        int requested = dto.getMaxRows() == null ? defaultMaxRows : dto.getMaxRows();
        if (requested <= 0) {
            requested = defaultMaxRows;
        }
        return Math.min(requested, hardMaxRows);
    }

    /**
     * 结果集装载行数上限：优先 {@code limit}，其次 {@code maxRows}，最后落到 {@code defaultMaxRows}，
     * 统一再夹到 {@code hardMaxRows}。
     *
     * <p>前端（{@code WorkbenchView.runSql}）只发 {@code limit}，不发 {@code maxRows}，所以
     * 任何需要「用户要多少行」的执行路径都必须走这里而不是 {@link #resolveMaxRows}
     * —— 后者只看 {@code maxRows}，对前端请求恒等于 500，会把用户设置的行数上限静默吃掉。
     */
    private int resolvePageLimit(SqlExecuteDTO dto) {
        int requested = dto.getLimit() == null ? resolveMaxRows(dto) : dto.getLimit();
        if (requested <= 0) {
            requested = resolveMaxRows(dto);
        }
        return Math.min(requested, hardMaxRows);
    }

    private boolean shouldUseTransaction(SqlExecuteDTO dto) {
        return Boolean.TRUE.equals(dto.getTransactional());
    }

    private BatchExecutionStats executeBatch(
            JdbcTemplate jdbcTemplate,
            SqlExecuteDTO dto,
            List<String> statements,
            boolean stopOnError,
            boolean transactional
    ) {
        return executeBatch(jdbcTemplate, dto, statements, stopOnError, transactional, ExecutionOptions.NONE);
    }

    private BatchExecutionStats executeBatch(
            JdbcTemplate jdbcTemplate,
            SqlExecuteDTO dto,
            List<String> statements,
            boolean stopOnError,
            boolean transactional,
            ExecutionOptions options
    ) {
        if (!transactional) {
            return executeBatchInternal(jdbcTemplate, dto, statements, stopOnError, options);
        }
        DataSourceTransactionManager txManager = new DataSourceTransactionManager(Objects.requireNonNull(jdbcTemplate.getDataSource()));
        TransactionTemplate txTemplate = new TransactionTemplate(txManager);
        BatchExecutionStats stats = txTemplate.execute(status -> {
            BatchExecutionStats batchStats = executeBatchInternal(jdbcTemplate, dto, statements, stopOnError, options);
            if (batchStats.hasErrors()) {
                status.setRollbackOnly();
                markSuccessfulItemsRolledBack(batchStats.items());
            }
            return batchStats;
        });
        return Objects.requireNonNull(stats);
    }

    private BatchExecutionStats executeBatchInternal(JdbcTemplate jdbcTemplate, SqlExecuteDTO dto, List<String> statements, boolean stopOnError) {
        return executeBatchInternal(jdbcTemplate, dto, statements, stopOnError, ExecutionOptions.NONE);
    }

    private BatchExecutionStats executeBatchInternal(
            JdbcTemplate jdbcTemplate, SqlExecuteDTO dto, List<String> statements, boolean stopOnError, ExecutionOptions options) {
        List<SqlBatchItemVO> batchItems = new ArrayList<>();
        int idx = 0;
        int totalRowCount = 0;
        int totalUpdateCount = 0;
        boolean anyTruncated = false;
        boolean hasErrors = false;
        Exception firstError = null;
        boolean stoppedByCancel = false;
        // 空语句不计数，否则「还剩几条没执行」会把纯空白片段也算进去。
        long effectiveCount = statements.stream().filter(s -> s != null && !s.isBlank()).count();
        for (String stmt : statements) {
            String s = stmt == null ? "" : stmt.trim();
            if (s.isEmpty()) continue;
            idx++;
            SqlBatchItemVO item = new SqlBatchItemVO();
            item.setIndex(idx);
            item.setSql(s.length() > 200 ? s.substring(0, 200) + "..." : s);
            String kind = detectSqlType(s);
            item.setSqlType(kind);
            try {
                if ("QUERY".equals(kind)) {
                    // 用 resolvePageLimit 而非 resolveMaxRows：前端多语句执行发的是 limit，
                    // 只看 maxRows 会让每条 SELECT 都被截到 defaultMaxRows(500)。
                    QueryExecutionResult qr = executeQuery(jdbcTemplate, s, resolvePageLimit(dto), options);
                    item.setColumns(qr.columns().isEmpty() ? extractColumns(s) : qr.columns());
                    item.setColumnTypes(qr.columnTypes());
                    item.setData(qr.data());
                    item.setRowCount(qr.data().size());
                    item.setTruncated(qr.truncated());
                    item.setMaxRows(qr.maxRows());
                    item.setSuccess(true);
                    item.setMessage(qr.truncated() ? "返回前 " + qr.maxRows() + " 行" : "共 " + qr.data().size() + " 行");
                    totalRowCount += qr.data().size();
                    if (qr.truncated()) anyTruncated = true;
                } else if ("INSERT".equals(kind) || "UPDATE".equals(kind) || "DELETE".equals(kind)) {
                    int count = executeUpdate(jdbcTemplate, s, options);
                    item.setUpdateCount(count);
                    item.setSuccess(true);
                    item.setMessage(count > 0 ? "影响 " + count + " 行" : "执行成功");
                    totalUpdateCount += count;
                } else {
                    StatementExecutionResult execution = executeUnknownStatement(
                            jdbcTemplate, s, resolvePageLimit(dto), options);
                    if (execution.queryResult() != null) {
                        QueryExecutionResult qr = execution.queryResult();
                        item.setSqlType("QUERY");
                        item.setColumns(qr.columns());
                        item.setColumnTypes(qr.columnTypes());
                        item.setData(qr.data());
                        item.setRowCount(qr.data().size());
                        item.setTruncated(qr.truncated());
                        item.setMaxRows(qr.maxRows());
                        item.setSuccess(true);
                        item.setMessage(qr.truncated() ? "返回前 " + qr.maxRows() + " 行" : "共 " + qr.data().size() + " 行");
                        totalRowCount += qr.data().size();
                        if (qr.truncated()) anyTruncated = true;
                    } else {
                        if (execution.updateCount() > 0) {
                            item.setUpdateCount(execution.updateCount());
                            totalUpdateCount += execution.updateCount();
                        }
                        item.setSuccess(true);
                        item.setMessage(execution.updateCount() > 0
                                ? "影响 " + execution.updateCount() + " 行"
                                : "执行成功");
                    }
                }
            } catch (Exception e) {
                item.setSuccess(false);
                item.setMessage(getRootCauseMessage(e));
                hasErrors = true;
                if (firstError == null) {
                    firstError = e;
                }
                // 之前这里只把消息塞进 item 就返回，服务端日志只剩一行 success=false，
                // 排查失败语句时完全没有线索。WARN 记可读根因，堆栈留给 DEBUG。
                log.warn("[sql-exec] batch item failed index={} sqlType={} dataSourceId={} reason={}",
                        idx, kind, dto.getDataSourceId(), item.getMessage());
                log.debug("[sql-exec] batch item failed index={} sql={}", idx, item.getSql(), e);
            }
            batchItems.add(item);
            if (hasErrors && stopOnError) {
                break;
            }
            // 用户中途点了停止：不要继续执行脚本里剩下的语句。
            // 当前语句已被 cancel，后面的语句本来就不该再发出去。
            if (options.isCancelRequested()) {
                // 只有真的还剩语句没执行才算「被取消打断」。最后一条之后取消，
                // 脚本其实已经完整跑完了，报 cancelled 会是谎报。
                stoppedByCancel = idx < effectiveCount;
                break;
            }
        }
        return new BatchExecutionStats(
                batchItems, totalRowCount, totalUpdateCount, anyTruncated, hasErrors, firstError, stoppedByCancel);
    }

    /**
     * 执行无法仅凭首关键字判断结果形态的语句。IoTDB COUNT TIMESERIES、Spark SET、
     * Manticore CALL 等都可能由 {@link Statement#execute(String)} 返回 ResultSet；不能把它们
     * 当成 update 执行后丢弃结果。
     */
    private static StatementExecutionResult executeUnknownStatement(
            JdbcTemplate jdbcTemplate, String sql, int maxRows, ExecutionOptions options) {
        StatementExecutionResult result = jdbcTemplate.execute((java.sql.Connection con) -> {
            try (Statement stmt = con.createStatement()) {
                stmt.setMaxRows(maxRows + 1);
                tuneStatement(stmt, options);
                boolean hasResultSet = stmt.execute(sql);
                if (!hasResultSet) {
                    int count = stmt.getUpdateCount();
                    return new StatementExecutionResult(null, count < 0 ? 0 : count);
                }
                try (ResultSet rs = stmt.getResultSet()) {
                    ResultSetMetaData metaData = rs.getMetaData();
                    int columnCount = metaData.getColumnCount();
                    List<String> columns = buildColumnKeys(metaData);
                    Map<String, ColumnTypeDTO> columnTypes = buildColumnTypes(metaData, columns);
                    List<Map<String, Object>> rows = new ArrayList<>();
                    boolean truncated = false;
                    while (rs.next()) {
                        if (rows.size() >= maxRows) {
                            truncated = true;
                            break;
                        }
                        Map<String, Object> row = new LinkedHashMap<>();
                        for (int i = 1; i <= columnCount; i++) {
                            row.put(columns.get(i - 1), safeColumnValue(rs, i));
                        }
                        rows.add(row);
                    }
                    return new StatementExecutionResult(
                            new QueryExecutionResult(columns, columnTypes, rows, truncated, maxRows), 0);
                }
            } finally {
                untuneStatement(options);
            }
        });
        return result != null ? result : new StatementExecutionResult(null, 0);
    }

    /**
     * 执行 DML/DDL 并返回影响行数，语句可被取消。
     *
     * <p>{@code jdbcTemplate.update(sql)} / {@code execute(sql)} 内部自己创建并持有 Statement，
     * 外面拿不到句柄，长时间的 UPDATE / DELETE / CREATE INDEX 就没法取消。这里改为显式
     * 创建 Statement 并注册，保持返回值语义与 {@code update()} 一致。
     */
    private static int executeUpdate(JdbcTemplate jdbcTemplate, String sql, ExecutionOptions options) {
        Integer affected = jdbcTemplate.execute((java.sql.Connection con) -> {
            try (Statement stmt = con.createStatement()) {
                tuneStatement(stmt, options);
                // 用 execute() 而不是 executeUpdate()：DDL 分支原本走 jdbcTemplate.execute()，
                // 而 executeUpdate() 对返回结果集的语句（如 CALL proc()）在部分驱动上直接报错。
                stmt.execute(sql);
                int count = stmt.getUpdateCount();
                return count < 0 ? 0 : count;
            } finally {
                untuneStatement(options);
            }
        });
        return affected != null ? affected : 0;
    }

    private void markSuccessfulItemsRolledBack(List<SqlBatchItemVO> items) {
        for (SqlBatchItemVO item : items) {
            if (Boolean.TRUE.equals(item.getSuccess()) && !"QUERY".equals(item.getSqlType())) {
                item.setMessage((item.getMessage() == null ? "执行成功" : item.getMessage()) + "，已回滚");
            }
        }
    }

    private static final Pattern LEADING_COMMENTS = Pattern.compile(
            "^(\\s*(--[^\\n]*\\n|/\\*[\\s\\S]*?\\*/))*\\s*", Pattern.CASE_INSENSITIVE);

    private String detectSqlType(String sql) {
        String stripped = LEADING_COMMENTS.matcher(sql).replaceFirst("");
        if (QUERY_PATTERN.matcher(stripped).find()) {
            return "QUERY";
        } else if (INSERT_PATTERN.matcher(stripped).find()) {
            return "INSERT";
        } else if (UPDATE_PATTERN.matcher(stripped).find()) {
            return "UPDATE";
        } else if (DELETE_PATTERN.matcher(stripped).find()) {
            return "DELETE";
        } else if (DDL_PATTERN.matcher(stripped).find()) {
            return "DDL";
        }
        return "OTHER";
    }

    private void enforceExecutionCapabilities(String dbType, List<String> statements, SqlExecuteDTO dto) {
        enforceExecutionCapabilities(dbType, statements, dto, false);
    }

    private void enforceExecutionCapabilities(String dbType, List<String> statements, SqlExecuteDTO dto,
                                              boolean importExecution) {
        DatabaseCapabilityDto capability = DatabaseCapabilityManifest.resolve(dbType);
        if (!capability.knownType()) {
            throw new BusinessException(422, "[能力清单] 未知数据库类型，拒绝执行 SQL: " + dbType);
        }
        if (importExecution) {
            enforceCapability(dbType, "数据导入", capability.features().importData());
        }
        if (Boolean.TRUE.equals(dto.getTransactional())) {
            enforceCapability(dbType, "事务执行", capability.features().transactions());
        }
        for (String statement : statements) {
            String sql = statement == null ? "" : statement.trim();
            if (sql.isEmpty()) {
                continue;
            }
            String kind = detectSqlType(sql);
            switch (kind) {
                case "QUERY" -> enforceQueryCapability(dbType);
                case "DDL" -> enforceCapability(dbType, "DDL", capability.features().ddl());
                case "INSERT", "UPDATE", "DELETE" -> {
                    if (!importExecution) {
                        enforceCapability(dbType, "表数据编辑", capability.features().tableDataEdit());
                    }
                }
                default -> enforceOtherStatementCapability(dbType, sql, capability);
            }
        }
    }

    private void enforceQueryCapability(String dbType) {
        DatabaseCapabilityDto capability = DatabaseCapabilityManifest.resolve(dbType);
        if (!capability.knownType()) {
            throw new BusinessException(422, "[能力清单] 未知数据库类型，拒绝执行查询: " + dbType);
        }
        if (capability.dialectFamily() == DatabaseCapabilityDialectFamily.NOSQL) {
            throw new BusinessException(422, "[能力清单] " + capability.displayName() + " 不支持 SQL 查询");
        }
    }

    private void enforceOtherStatementCapability(String dbType, String sql, DatabaseCapabilityDto capability) {
        String normalized = LEADING_COMMENTS.matcher(sql).replaceFirst("");
        if (isVerifiedReadResultCommand(capability.databaseType(), normalized)) {
            enforceQueryCapability(dbType);
            return;
        }
        if (ROUTINE_PATTERN.matcher(normalized).find()) {
            enforceCapability(dbType, "存储过程执行", capability.features().routineExecution());
            return;
        }
        var inspection = sqlSafetyGuardService.inspect(sql, dbType);
        if (inspection.isReadOnly()) {
            enforceQueryCapability(dbType);
            return;
        }
        if (!capability.features().tableDataEdit().supported()) {
            throw unsupportedCapability(dbType, "未识别的非只读 SQL", capability.features().tableDataEdit());
        }
    }

    private boolean areVerifiedReadResultCommands(String dbType, List<String> statements) {
        DatabaseCapabilityDto capability = DatabaseCapabilityManifest.resolve(dbType);
        return capability.knownType()
                && statements != null
                && !statements.isEmpty()
                && statements.stream()
                .map(statement -> statement == null ? "" : LEADING_COMMENTS.matcher(statement).replaceFirst(""))
                .allMatch(statement -> !statement.isBlank()
                        && isVerifiedReadResultCommand(capability.databaseType(), statement));
    }

    private boolean isVerifiedReadResultCommand(String databaseType, String sql) {
        return ("IOTDB".equals(databaseType) && IOTDB_READ_COMMAND_PATTERN.matcher(sql).find())
                || ("MANTICORE".equals(databaseType) && MANTICORE_READ_CALL_PATTERN.matcher(sql).find());
    }

    private void enforceCapability(String dbType, String operation, DatabaseCapabilitySupport support) {
        if (!support.supported()) {
            throw unsupportedCapability(dbType, operation, support);
        }
    }

    private BusinessException unsupportedCapability(String dbType, String operation,
                                                    DatabaseCapabilitySupport support) {
        DatabaseCapabilityDto capability = DatabaseCapabilityManifest.resolve(dbType);
        return new BusinessException(422, "[能力清单] " + capability.displayName() + " 不支持" + operation
                + ": " + support.reason());
    }

    private List<SqlBatchItemVO> executeScript(JdbcTemplate jdbcTemplate, String dbType, String sql) {
        List<String> statements = splitStatements(dbType, sql);
        List<SqlBatchItemVO> items = new ArrayList<>();
        int idx = 0;
        for (String stmt : statements) {
            String s = stmt == null ? "" : stmt.trim();
            if (s.isEmpty()) continue;
            idx++;
            SqlBatchItemVO item = new SqlBatchItemVO();
            item.setIndex(idx);
            item.setSql(s.length() > 200 ? s.substring(0, 200) + "..." : s);
            String kind = detectSqlType(s);
            item.setSqlType(kind);
            try {
                if ("INSERT".equals(kind) || "UPDATE".equals(kind) || "DELETE".equals(kind)) {
                    int count = jdbcTemplate.update(s);
                    item.setUpdateCount(count);
                    item.setSuccess(true);
                    item.setMessage(count > 0 ? "影响 " + count + " 行" : "执行成功");
                } else {
                    jdbcTemplate.execute(s);
                    item.setSuccess(true);
                    item.setMessage("执行成功");
                }
            } catch (Exception e) {
                item.setSuccess(false);
                item.setMessage(getRootCauseMessage(e));
            }
            items.add(item);
        }
        return items;
    }

    /**
     * 脚本切分委托给共享的 {@link SqlScriptSplitter}（Phase 3 抽取，补齐注释/转义/GO/Oracle "/" 缺口）。
     */
    private List<String> splitStatements(String dbType, String sql) {
        return sqlScriptSplitter.split(dbType, sql);
    }

    private void switchDatabase(JdbcTemplate jdbcTemplate, String dbType, String databaseName, String schemaName) {
        String sql = DbContextSwitcher.buildContextSwitchSql(dbType, databaseName, schemaName);
        if (sql != null) {
            jdbcTemplate.execute(sql);
        }
    }

    /** Switch schema only (database is handled via connection pool isolation) */
    private void switchSchema(JdbcTemplate jdbcTemplate, String dbType, String schemaName) {
        String sql = DbContextSwitcher.buildContextSwitchSql(dbType, null, schemaName);
        if (sql != null) {
            jdbcTemplate.execute(sql);
        }
    }

    private static final Set<String> DOUBLE_QUOTE_DB = Set.of(
            "POSTGRESQL", "OPENGAUSS", "GAUSSDB", "KINGBASE", "KINGBASE_ES", "SUNDB",
            "COCKROACHDB", "REDSHIFT", "DUCKDB",
            "ORACLE", "DM", "GBASE8S", "INFORMIX", "OCEANBASE_ORACLE", "XUGUDB",
            "DB2", "H2", "BIGQUERY"
    );
    // Oracle/DB2/DM 等数据库默认将未引号标识符存储为 UPPERCASE
    private static final Set<String> UPPER_CASE_DB = Set.of(
            "ORACLE", "DM", "DB2", "H2", "OCEANBASE_ORACLE", "XUGUDB"
    );



    /**
     * 从 ResultSetMetaData 构造"可直接当 JSON key 用"的列名列表。
     *
     * 结果集的列标签有两个客户端工具必须自己兜住的现实：
     * 1. 可能为 null / 空白。MySQL 对 {@code SELECT ''} 或 {@code SELECT 1 AS " "} 返回空标签，
     *    getColumnName 同样为空，直接 put 进 Map 会得到 null / "" key，Jackson 序列化时抛
     *    "Null key for a Map not allowed in JSON"，整个请求 500，用户只看到"系统暂时无法完成该操作"。
     * 2. 可能重复。{@code SELECT 1, 1} 或 {@code SELECT 1 AS x, 2 AS x} 是合法 SQL，
     *    但同名 key 在 LinkedHashMap 里会互相覆盖 —— 前端拿到的第一列会显示最后一列的值（静默错数据）。
     *
     * 因此这里统一：空标签补 {@code column_N}（N 为 1 基列序），重名补 {@code _N} 后缀，
     * 保证列名非空、唯一、且与 data 里的 key 一一对应。SQL 本身不做任何拦截或改写。
     */
    static List<String> buildColumnKeys(ResultSetMetaData metaData) throws java.sql.SQLException {
        int columnCount = metaData.getColumnCount();
        List<String> columns = new ArrayList<>(columnCount);
        Set<String> used = new java.util.HashSet<>();
        for (int i = 1; i <= columnCount; i++) {
            String label = metaData.getColumnLabel(i);
            if (label == null || label.isBlank()) {
                label = metaData.getColumnName(i);
            }
            if (label == null || label.isBlank()) {
                label = "column_" + i;
            }
            String candidate = label;
            if (!used.add(candidate)) {
                // 同名列：追加列序后缀，必要时继续递增直到唯一
                int suffix = i;
                do {
                    candidate = label + "_" + suffix;
                    suffix++;
                } while (!used.add(candidate));
            }
            columns.add(candidate);
        }
        return columns;
    }

    private static Map<String, ColumnTypeDTO> buildColumnTypes(
            ResultSetMetaData metaData, List<String> columns) throws SQLException {
        Map<String, ColumnTypeDTO> columnTypes = new LinkedHashMap<>();
        for (int i = 1; i <= columns.size(); i++) {
            ColumnTypeDTO columnType = new ColumnTypeDTO();
            columnType.setJdbcType(metaData.getColumnType(i));
            columnType.setTypeName(metaData.getColumnTypeName(i));
            columnTypes.put(columns.get(i - 1), columnType);
        }
        return columnTypes;
    }

    private List<String> extractColumns(String sql) {
        // 简单的列名提取，用于空结果集时
        List<String> columns = new ArrayList<>();
        Pattern pattern = Pattern.compile("SELECT\\s+(.*?)\\s+FROM", Pattern.CASE_INSENSITIVE);
        Matcher matcher = pattern.matcher(sql);
        
        if (matcher.find()) {
            String cols = matcher.group(1).trim();
            if (!"*".equals(cols)) {
                String[] parts = cols.split(",");
                for (String part : parts) {
                    String col = part.trim();
                    // 处理别名
                    if (col.contains(" AS ")) {
                        col = col.substring(col.lastIndexOf(" AS ") + 4).trim();
                    } else if (col.contains(" ")) {
                        col = col.substring(col.lastIndexOf(" ") + 1).trim();
                    } else if (col.contains(".")) {
                        col = col.substring(col.lastIndexOf(".") + 1);
                    }
                    columns.add(col);
                }
            }
        }
        
        return columns;
    }

    /**
     * 一次执行的语句级参数：取消注册项 + 查询超时 + fetchSize。
     *
     * <p>{@link #NONE} 表示不注册、不设超时、用驱动默认 fetchSize —— 内部调用
     * （元数据探测等）和保持旧签名的重载走这个，行为与改造前完全一致。
     */
    private record ExecutionOptions(
            SqlExecutionRegistry.Registration registration,
            int timeoutSecs,
            int fetchSize
    ) {
        static final ExecutionOptions NONE = new ExecutionOptions(null, 0, 0);

        boolean isCancelRequested() {
            return registration != null && registration.isCancelRequested();
        }
    }

    /**
     * 把执行参数应用到 Statement，并把它登记到注册表以便取消。
     *
     * <p>登记必须在 {@code executeQuery()} 之前完成：一旦阻塞在 executeQuery 上，
     * 这个线程就再没有机会去注册了，取消请求会找不到句柄。
     */
    private static void tuneStatement(Statement stmt, ExecutionOptions options) throws java.sql.SQLException {
        if (options.timeoutSecs() > 0) {
            try {
                stmt.setQueryTimeout(options.timeoutSecs());
            } catch (Exception e) {
                // 部分驱动不支持；超时不是正确性要求，不能因此让整条查询失败。
                log.debug("[sql-exec] setQueryTimeout unsupported: {}", e.getMessage());
            }
        }
        if (options.fetchSize() > 0) {
            try {
                stmt.setFetchSize(options.fetchSize());
            } catch (Exception e) {
                log.debug("[sql-exec] setFetchSize unsupported: {}", e.getMessage());
            }
        }
        if (options.registration() != null) {
            options.registration().attach(stmt);
        }
    }

    /** 语句执行完毕后解绑，避免对已关闭的 Statement 调 cancel。 */
    private static void untuneStatement(ExecutionOptions options) {
        if (options.registration() != null) {
            options.registration().detach();
        }
    }

    private QueryExecutionResult executeQuery(JdbcTemplate jdbcTemplate, String sql, int maxRows) {
        return executeQuery(jdbcTemplate, sql, maxRows, ExecutionOptions.NONE);
    }

    private QueryExecutionResult executeQuery(JdbcTemplate jdbcTemplate, String sql, int maxRows, ExecutionOptions options) {
        return jdbcTemplate.execute((java.sql.Connection con) -> {
            try (Statement stmt = con.createStatement()) {
                stmt.setMaxRows(maxRows + 1);
                tuneStatement(stmt, options);
                try (ResultSet rs = stmt.executeQuery(sql)) {
                    ResultSetMetaData metaData = rs.getMetaData();
                    int columnCount = metaData.getColumnCount();
                    List<String> columns = buildColumnKeys(metaData);
                    Map<String, ColumnTypeDTO> columnTypes = buildColumnTypes(metaData, columns);

                    List<Map<String, Object>> rows = new ArrayList<>();
                    boolean truncated = false;
                    while (rs.next()) {
                        if (rows.size() >= maxRows) {
                            truncated = true;
                            break;
                        }
                        Map<String, Object> row = new LinkedHashMap<>();
                        for (int i = 1; i <= columnCount; i++) {
                            row.put(columns.get(i - 1), safeColumnValue(rs, i));
                        }
                        rows.add(row);
                    }
                    return new QueryExecutionResult(columns, columnTypes, rows, truncated, maxRows);
                }
            } finally {
                untuneStatement(options);
            }
        });
    }

    /**
     * 执行带服务端分页的查询（OFFSET/LIMIT）
     */
    private PaginatedQueryResult executePaginatedQuery(JdbcTemplate jdbcTemplate, String dbType, String sql, int offset, int limit) {
        return executePaginatedQuery(jdbcTemplate, dbType, sql, offset, limit, ExecutionOptions.NONE, false);
    }

    private PaginatedQueryResult executePaginatedQuery(
            JdbcTemplate jdbcTemplate, String dbType, String sql, int offset, int limit, ExecutionOptions options) {
        return executePaginatedQuery(jdbcTemplate, dbType, sql, offset, limit, options, false);
    }

    /**
     * @param includeTotal 是否在本次请求内同步统计总数。默认 {@code false}：第一页不等 COUNT。
     *                     大表上 {@code COUNT(*) FROM (...)} 常比取一页数据慢一到两个数量级，
     *                     让首屏为它买单是没必要的 —— 总数改由 {@code /sql/count} 单独统计，
     *                     期间结果栏显示"总数未知"。
     */
    private PaginatedQueryResult executePaginatedQuery(
            JdbcTemplate jdbcTemplate, String dbType, String sql, int offset, int limit,
            ExecutionOptions options, boolean includeTotal) {
        String cleaned = stripLeadingComments(sql.trim());
        if (cleaned.endsWith(";")) {
            cleaned = cleaned.substring(0, cleaned.length() - 1);
        }

        // SHOW/DESC/DESCRIBE/EXPLAIN: cannot append LIMIT/OFFSET, paginate in memory.
        // 整个结果集已经在内存里，总数就是它的大小，不需要再统计。
        if (NON_SUBQUERY_PATTERN.matcher(cleaned).find()) {
            QueryExecutionResult allResult = executeQuery(jdbcTemplate, cleaned, hardMaxRows, options);
            List<Map<String, Object>> allRows = allResult.data();
            // 被 hardMaxRows 截断时，实际总数比拿到的行数更多，只能算估计值。
            String state = allResult.truncated() ? TOTAL_STATE_ESTIMATED : TOTAL_STATE_EXACT;
            return new PaginatedQueryResult(
                    allResult.columns(), allResult.columnTypes(), slicePage(allRows, offset, limit),
                    (long) allRows.size(), state);
        }

        if (isScalarSelectWithoutFrom(cleaned)) {
            QueryExecutionResult scalarResult = executeQuery(jdbcTemplate, cleaned, 1, options);
            return new PaginatedQueryResult(
                    scalarResult.columns(), scalarResult.columnTypes(), scalarResult.data(),
                    (long) scalarResult.data().size(), TOTAL_STATE_EXACT);
        }

        // 用户 SQL 已包含 LIMIT/OFFSET/FETCH/TOP 分页子句：不再追加方言分页，但仍按请求的
        // offset/limit 在内存切片，保证翻页生效。totalRows 取切片前实际获取行数；
        // 若被 hardMaxRows 截断，则按截断后的行数如实返回（此时只是估计值）。
        if (hasExistingPagination(cleaned)) {
            QueryExecutionResult directResult = executeQuery(jdbcTemplate, cleaned, hardMaxRows, options);
            List<Map<String, Object>> rows = directResult.data();
            String state = directResult.truncated() ? TOTAL_STATE_ESTIMATED : TOTAL_STATE_EXACT;
            return new PaginatedQueryResult(
                    directResult.columns(), directResult.columnTypes(), slicePage(rows, offset, limit),
                    (long) rows.size(), state);
        }

        // Standard SELECT: 只有调用方显式要求时才在这里同步 COUNT。
        Long syncTotal = includeTotal ? countQueryRows(jdbcTemplate, sql, options) : null;

        String paginatedSql = buildPaginatedSql(cleaned, dbType, offset, limit);

        final String finalSql = paginatedSql;
        QueryExecutionResult queryResult = jdbcTemplate.execute((java.sql.Connection con) -> {
            try (Statement stmt = con.createStatement()) {
                tuneStatement(stmt, options);
                try (ResultSet rs = stmt.executeQuery(finalSql)) {
                    ResultSetMetaData metaData = rs.getMetaData();
                    int columnCount = metaData.getColumnCount();
                    List<String> allColumns = buildColumnKeys(metaData);
                    // 分页包装注入的行号列不属于用户查询结果,从列键里剔掉它
                    List<String> columns = allColumns.stream()
                            .filter(c -> !isPaginationAliasColumn(c))
                            .collect(java.util.stream.Collectors.toList());
                    Map<String, ColumnTypeDTO> allColumnTypes = buildColumnTypes(metaData, allColumns);
                    Map<String, ColumnTypeDTO> columnTypes = new LinkedHashMap<>();
                    columns.forEach(column -> columnTypes.put(column, allColumnTypes.get(column)));
                    // 下面的 row.put 仍按 columnCount 循环,但只有非别名的列会真正进 row——
                    // 别名列的值被取了但丢弃（row key set 里没有它的键,下游取不到）
                    List<Map<String, Object>> rows = new ArrayList<>();
                    while (rs.next()) {
                        Map<String, Object> row = new LinkedHashMap<>();
                        for (int i = 1; i <= columnCount; i++) {
                            String colKey = allColumns.get(i - 1);
                            if (!isPaginationAliasColumn(colKey)) {
                                row.put(colKey, safeColumnValue(rs, i));
                            }
                        }
                        rows.add(row);
                    }
                    return new QueryExecutionResult(columns, columnTypes, rows, false, limit);
                }
            } finally {
                untuneStatement(options);
            }
        });

        if (syncTotal != null) {
            return new PaginatedQueryResult(
                    queryResult.columns(), queryResult.columnTypes(), queryResult.data(), syncTotal, TOTAL_STATE_EXACT);
        }

        // 没同步统计时，仍有一种情况能免费拿到精确总数：这一页没装满，说明后面没有更多行了。
        // 这覆盖了绝大多数"结果集本来就不大"的查询，它们根本不需要额外的 COUNT 请求。
        int fetched = queryResult.data().size();
        if (fetched < limit) {
            return new PaginatedQueryResult(
                    queryResult.columns(), queryResult.columnTypes(), queryResult.data(),
                    (long) offset + fetched, TOTAL_STATE_EXACT);
        }

        // 这一页装满了，后面还有多少行只能靠 COUNT。总数留空而不是填 0 ——
        // 0 是"空表"这个确定事实，不能用来表示"还不知道"。
        return new PaginatedQueryResult(
                queryResult.columns(), queryResult.columnTypes(), queryResult.data(), null, TOTAL_STATE_UNKNOWN);
    }

    /** 总数状态：{@link SqlResultVO#getTotalState()} 的取值。 */
    static final String TOTAL_STATE_UNKNOWN = "unknown";
    static final String TOTAL_STATE_EXACT = "exact";
    static final String TOTAL_STATE_ESTIMATED = "estimated";

    /**
     * 分页结果的消息文案。总数未知时不能写"total null rows"，也不能写"total 0 rows"
     * —— 后者会被当成空表。
     */
    private static String buildPageMessage(PaginatedQueryResult page) {
        int loaded = page.data().size();
        if (page.totalRows() == null) {
            return "Query succeeded, loaded " + loaded + " rows, total unknown";
        }
        if (TOTAL_STATE_ESTIMATED.equals(page.totalState())) {
            return "Query succeeded, total at least " + page.totalRows() + " rows";
        }
        return "Query succeeded, total " + page.totalRows() + " rows";
    }

    /**
     * 内存分页切片。offset + limit 用 long 计算防 int 溢出；
     * offset 超出实际行数时返回空页而不是抛异常。
     */
    private static List<Map<String, Object>> slicePage(List<Map<String, Object>> rows, int offset, int limit) {
        if (offset >= rows.size()) {
            return List.of();
        }
        int toIndex = (int) Math.min((long) offset + limit, rows.size());
        return rows.subList(offset, toIndex);
    }

    /** DB2 使用 FETCH FIRST 语法；Oracle 系改走 ROWNUM 包装（见 ROWNUM_DB） */
    private static final Set<String> FETCH_FIRST_DB = Set.of("DB2");

    /**
     * Oracle 系（Oracle / DM / OceanBase Oracle 模式）使用 ROWNUM 包装分页：
     * OFFSET/FETCH FIRST 是 Oracle 12c+ 语法，11g 执行会报 ORA-00933；
     * ROWNUM 在 11g 与 12c+（含 DM、OceanBase Oracle 模式）均可用。
     */
    private static final Set<String> ROWNUM_DB = Set.of("ORACLE", "DM", "OCEANBASE_ORACLE");

    /**
     * Oracle 分页包装注入的行号列别名。带 magic_ 前缀避免撞业务真列名。
     * buildPaginatedSql 会把它投影进结果,取数后必须从列键里剔掉,否则用户会在结果网格看到它。
     */
    static final String ROWNUM_PAGE_ALIAS = "magic_exec_prn_";

    /**
     * 判断一列是否为分页包装注入的系统别名。Oracle 把标识符折大写,忽略大小写匹配。
     */
    static boolean isPaginationAliasColumn(String columnName) {
        return columnName != null && columnName.equalsIgnoreCase(ROWNUM_PAGE_ALIAS);
    }

    private static final Pattern EXISTING_LIMIT_PATTERN = Pattern.compile(
            "\\bLIMIT\\s+\\d+", Pattern.CASE_INSENSITIVE);
    private static final Pattern EXISTING_OFFSET_PATTERN = Pattern.compile(
            "\\bOFFSET\\s+\\d+", Pattern.CASE_INSENSITIVE);
    private static final Pattern EXISTING_FETCH_PATTERN = Pattern.compile(
            "\\bFETCH\\s+(FIRST|NEXT)\\s+\\d+\\s+ROWS\\s+ONLY", Pattern.CASE_INSENSITIVE);
    private static final Pattern EXISTING_TOP_PATTERN = Pattern.compile(
            "\\bSELECT\\s+TOP\\s*(\\d+|\\()", Pattern.CASE_INSENSITIVE);

    private boolean hasExistingPagination(String sql) {
        // 先剥离字符串字面量（单/双引号、反引号）与注释，避免
        // WHERE remark='limit 100' 或 -- offset 5 这类内容被误判为已有分页
        String stripped = stripLiteralsAndComments(sql);
        // SQL Server SELECT TOP n / TOP (n)（TOP (n) 的括号在移除子查询括号前检测）
        if (EXISTING_TOP_PATTERN.matcher(stripped).find()) {
            return true;
        }
        String withoutSubqueries = removeParenthesizedBlocks(stripped);
        return EXISTING_LIMIT_PATTERN.matcher(withoutSubqueries).find()
                || EXISTING_OFFSET_PATTERN.matcher(withoutSubqueries).find()
                || EXISTING_FETCH_PATTERN.matcher(withoutSubqueries).find();
    }

    /**
     * 剥离字符串字面量（单/双引号、反引号）与行/块注释的内容（以空白替代），
     * 供分页/关键字检测使用，避免字面量或注释内容被误判为 SQL 关键字。
     */
    private static String stripLiteralsAndComments(String sql) {
        StringBuilder sb = new StringBuilder(sql.length());
        boolean inSingle = false;
        boolean inDouble = false;
        boolean inBacktick = false;
        boolean lineComment = false;
        boolean blockComment = false;
        for (int i = 0; i < sql.length(); i++) {
            char c = sql.charAt(i);
            char next = i + 1 < sql.length() ? sql.charAt(i + 1) : '\0';
            if (lineComment) {
                if (c == '\n' || c == '\r') {
                    lineComment = false;
                    sb.append(c);
                }
                continue;
            }
            if (blockComment) {
                if (c == '*' && next == '/') {
                    blockComment = false;
                    i++;
                }
                continue;
            }
            if (inSingle) {
                if (c == '\\' && next != '\0') {
                    i++;
                } else if (c == '\'' && next == '\'') {
                    i++;
                } else if (c == '\'') {
                    inSingle = false;
                }
                continue;
            }
            if (inDouble) {
                if (c == '"' && next == '"') {
                    i++;
                } else if (c == '"') {
                    inDouble = false;
                }
                continue;
            }
            if (inBacktick) {
                if (c == '`' && next == '`') {
                    i++;
                } else if (c == '`') {
                    inBacktick = false;
                }
                continue;
            }
            if (c == '-' && next == '-') {
                lineComment = true;
                i++;
                continue;
            }
            if (c == '/' && next == '*') {
                blockComment = true;
                i++;
                continue;
            }
            if (c == '\'') {
                inSingle = true;
                sb.append(' ');
                continue;
            }
            if (c == '"') {
                inDouble = true;
                sb.append(' ');
                continue;
            }
            if (c == '`') {
                inBacktick = true;
                sb.append(' ');
                continue;
            }
            sb.append(c);
        }
        return sb.toString();
    }

    private static String removeParenthesizedBlocks(String sql) {
        StringBuilder sb = new StringBuilder(sql.length());
        int depth = 0;
        for (int i = 0; i < sql.length(); i++) {
            char c = sql.charAt(i);
            if (c == '(') { depth++; continue; }
            if (c == ')') { depth = Math.max(0, depth - 1); continue; }
            if (depth == 0) sb.append(c);
        }
        return sb.toString();
    }

    private String buildPaginatedSql(String baseSql, String dbType, int offset, int limit) {
        String upper = normalizeDbTypeName(dbType);
        if ("SQLSERVER".equals(upper)) {
            String ordered = baseSql;
            if (!baseSql.toUpperCase().contains(" ORDER BY ")) {
                ordered = "SELECT * FROM (" + baseSql + ") sub ORDER BY (SELECT NULL)";
            }
            return ordered + " OFFSET " + offset + " ROWS FETCH NEXT " + limit + " ROWS ONLY";
        }
        if (ROWNUM_DB.contains(upper)) {
            // Oracle 11g 无 OFFSET/FETCH（12c+ 才有），ROWNUM 包装全版本可用
            if (offset <= 0) {
                return "SELECT * FROM (" + baseSql + ") WHERE ROWNUM <= " + limit;
            }
            // 包装注入的行号列会跟着 ResultSetMetaData 一路进结果网格,用户翻到第二页就会
            // 多出一列。别名带 magic_ 前缀避免撞业务真列,取数后由 isPaginationAliasColumn 剔掉。
            return "SELECT * FROM (SELECT p0_.*, ROWNUM " + ROWNUM_PAGE_ALIAS + " FROM (" + baseSql + ") p0_"
                    + " WHERE ROWNUM <= " + (offset + limit) + ") WHERE " + ROWNUM_PAGE_ALIAS + " > " + offset;
        }
        if (FETCH_FIRST_DB.contains(upper)) {
            return baseSql + " OFFSET " + offset + " ROWS FETCH FIRST " + limit + " ROWS ONLY";
        }
        if ("INFORMIX".equals(upper) || "GBASE8S".equals(upper)) {
            // Informix/GBase8s 不支持 LIMIT/OFFSET，SKIP/FIRST 必须紧跟 SELECT 关键字
            return injectAfterLeadingSelect(baseSql, "SKIP " + offset + " FIRST " + limit);
        }
        if ("CASSANDRA".equals(upper) || "SCYLLADB".equals(upper)) {
            // CQL supports LIMIT but has no numeric OFFSET; later pages require paging state.
            if (offset > 0) {
                throw new BusinessException("Cassandra/ScyllaDB 不支持 OFFSET 分页，仅支持首页（OFFSET=0）的 LIMIT 查询");
            }
            return baseSql + " LIMIT " + limit;
        }
        if ("HIVE".equals(upper)) {
            // Hive SQL 支持 LIMIT n，但不支持通用 OFFSET 子句。
            if (offset > 0) {
                throw new BusinessException("Hive 不支持 OFFSET 分页，仅支持首页（OFFSET=0）的 LIMIT 查询");
            }
            return baseSql + " LIMIT " + limit;
        }
        if ("SPARK".equals(upper)) {
            // Spark SQL uses LIMIT count OFFSET offset.
            return baseSql + " LIMIT " + limit + " OFFSET " + offset;
        }
        if ("QUESTDB".equals(upper)) {
            // QuestDB uses LIMIT for both bounds: LIMIT m,n returns the range (m,n].
            return offset <= 0
                    ? baseSql + " LIMIT " + limit
                    : baseSql + " LIMIT " + offset + ", " + ((long) offset + limit);
        }
        if ("MANTICORE".equals(upper)) {
            // Manticore's SQL dialect supports MySQL's LIMIT offset,count form,
            // but not the LIMIT count OFFSET offset spelling.
            return baseSql + " LIMIT " + offset + ", " + limit;
        }
        if ("TRINO".equals(upper)) {
            return offset <= 0
                    ? baseSql + " LIMIT " + limit
                    : baseSql + " OFFSET " + offset + " ROWS LIMIT " + limit;
        }
        // MySQL/PostgreSQL/SQLite/ClickHouse/IoTDB 等已验证支持 LIMIT ... OFFSET；
        // 未逐一验证的类型暂沿用该语法，如某方言不支持需在此显式增加分支
        return baseSql + " LIMIT " + limit + " OFFSET " + offset;
    }

    /**
     * Informix/GBase8s 的 SKIP/FIRST 子句需插入到首个 SELECT 关键字之后；
     * 非 SELECT 开头（理论上不会走到，这里兜底）时退回尾部追加。
     */
    private static String injectAfterLeadingSelect(String baseSql, String skipFirstClause) {
        Matcher m = Pattern.compile("^\\s*SELECT\\b", Pattern.CASE_INSENSITIVE).matcher(baseSql);
        if (m.find()) {
            return baseSql.substring(0, m.end()) + " " + skipFirstClause + baseSql.substring(m.end());
        }
        return baseSql + " " + skipFirstClause;
    }

    private String normalizeDbTypeName(String dbType) {
        if (dbType == null) {
            return "";
        }
        try {
            return DbTypeEnum.fromName(dbType).name();
        } catch (IllegalArgumentException e) {
            return dbType.toUpperCase(Locale.ROOT).replace(" ", "");
        }
    }

    private static final long JS_MAX_SAFE_INTEGER = 9007199254740991L; // 2^53 - 1
    private static final java.time.format.DateTimeFormatter DATE_FORMAT =
            java.time.format.DateTimeFormatter.ofPattern("yyyy-MM-dd");

    /**
     * 安全读取 ResultSet 列值，将驱动特有类型转为标准 Java 类型（防止 Jackson 序列化失败）
     * 覆盖 Oracle/PostgreSQL/DB2/SQL Server/ClickHouse/DM 等驱动的非标准类型
     */
    private static Object safeColumnValue(ResultSet rs, int index) {
        try {
            Object val = rs.getObject(index);
            if (val == null) return null;
            // 精确十进制与任意精度整数必须在 JSON 边界转字符串，避免 JavaScript Number 舍入。
            if (val instanceof java.math.BigDecimal decimal) return decimal.toPlainString();
            if (val instanceof java.math.BigInteger integer) return integer.toString();
            // Long 超出 JS 安全整数范围 → String，防止前端精度丢失
            // （按主键 UPDATE/DELETE 会因精度丢失定位到错误行）
            if (val instanceof Long l && (l > JS_MAX_SAFE_INTEGER || l < -JS_MAX_SAFE_INTEGER)) {
                return l.toString();
            }
            // 标准 JDBC 时间类型 → 固定格式字符串
            // （前端网格展示与无主键全列匹配 WHERE 都依赖该格式，不能序列化为 epoch 数字）
            if (val instanceof java.sql.Timestamp ts) {
                if (isJdbcType(rs, index, java.sql.Types.TIMESTAMP_WITH_TIMEZONE)) {
                    Object offset = typedTemporalValue(rs, index, java.time.OffsetDateTime.class);
                    if (offset != null) return TemporalFormatter.format((java.time.OffsetDateTime) offset);
                }
                return formatTimestamp(ts);
            }
            if (val instanceof java.sql.Date d) {
                return d.toLocalDate().format(DATE_FORMAT);
            }
            if (val instanceof java.sql.Time t) {
                Class<? extends java.time.temporal.TemporalAccessor> target =
                        isJdbcType(rs, index, java.sql.Types.TIME_WITH_TIMEZONE)
                                ? java.time.OffsetTime.class : java.time.LocalTime.class;
                Object preciseTime = typedTemporalValue(rs, index, target);
                if (preciseTime instanceof java.time.temporal.TemporalAccessor temporal) {
                    return TemporalFormatter.format(temporal);
                }
                return TemporalFormatter.format(t.toLocalTime());
            }
            // java.time.* — 本地值保留小数秒；带时区值保留 offset，Instant 固定 UTC Z。
            if (val instanceof java.time.temporal.TemporalAccessor temporal) {
                return TemporalFormatter.format(temporal);
            }
            // String / 普通 Number / Boolean — Jackson 原生支持
            if (val instanceof String || val instanceof Number || val instanceof Boolean) {
                return val;
            }
            // byte[] — Base64 编码
            if (val instanceof byte[]) {
                return java.util.Base64.getEncoder().encodeToString((byte[]) val);
            }
            // java.util.UUID — 转为 String
            if (val instanceof java.util.UUID) {
                return val.toString();
            }
            // CLOB → String（Oracle CLOB, DB2 CLOB 等）
            if (val instanceof java.sql.Clob clob) {
                return clob.getSubString(1, (int) clob.length());
            }
            // BLOB → Base64 String
            if (val instanceof java.sql.Blob blob) {
                byte[] bytes = blob.getBytes(1, (int) blob.length());
                return java.util.Base64.getEncoder().encodeToString(bytes);
            }
            // SQLXML → String
            if (val instanceof java.sql.SQLXML xml) {
                return xml.getString();
            }
            // SQL Array → 字符串表示（PG Array, ClickHouse Array 等）
            if (val instanceof java.sql.Array array) {
                return Arrays.toString((Object[]) array.getArray());
            }
            // 标准 Java 类型（java.*/javax.*）— 直接返回
            String pkg = val.getClass().getName();
            if (pkg.startsWith("java.") || pkg.startsWith("javax.")) {
                return val;
            }
            // 驱动特有类型：oracle.sql.*, org.postgresql.*, com.ibm.db2.*,
            // com.microsoft.sqlserver.*, com.clickhouse.*, dm.jdbc.*, 等
            // 统一回退到 getString() 让 JDBC 驱动自行转换
            return rs.getString(index);
        } catch (Exception e) {
            try { return rs.getString(index); } catch (Exception ex) { return null; }
        }
    }

    private static boolean isJdbcType(ResultSet rs, int index, int expectedType) {
        try {
            return rs.getMetaData() != null && rs.getMetaData().getColumnType(index) == expectedType;
        } catch (Exception ignored) {
            return false;
        }
    }

    private static <T> T typedTemporalValue(ResultSet rs, int index, Class<T> targetType) {
        try {
            return rs.getObject(index, targetType);
        } catch (Exception ignored) {
            return null;
        }
    }

    /** Timestamp → "yyyy-MM-dd HH:mm:ss[.SSSSSSSSS]"。 */
    private static String formatTimestamp(java.sql.Timestamp ts) {
        return TemporalFormatter.formatTimestamp(ts);
    }

    /**
     * 清理 queryForList 返回的行数据，将驱动特有类型转为安全类型
     * 适用于通过 JdbcTemplate.queryForList 获取的结果（内部用 rs.getObject）
     */
    static List<Map<String, Object>> sanitizeRows(List<Map<String, Object>> rows) {
        if (rows == null || rows.isEmpty()) return rows;
        for (Map<String, Object> row : rows) {
            for (Map.Entry<String, Object> entry : row.entrySet()) {
                entry.setValue(sanitizeValue(entry.getValue()));
            }
        }
        return rows;
    }

    private static Object sanitizeValue(Object val) {
        if (val == null) return null;
        if (val instanceof java.math.BigDecimal decimal) return decimal.toPlainString();
        if (val instanceof java.math.BigInteger integer) return integer.toString();
        if (val instanceof Long l && (l > JS_MAX_SAFE_INTEGER || l < -JS_MAX_SAFE_INTEGER)) return l.toString();
        if (val instanceof java.sql.Timestamp ts) return TemporalFormatter.formatTimestamp(ts);
        if (val instanceof java.sql.Date d) return d.toLocalDate().format(java.time.format.DateTimeFormatter.ISO_LOCAL_DATE);
        if (val instanceof java.sql.Time t) return TemporalFormatter.format(t.toLocalTime());
        if (val instanceof java.time.temporal.TemporalAccessor temporal) return TemporalFormatter.format(temporal);
        if (val instanceof String || val instanceof Number || val instanceof Boolean) return val;
        if (val instanceof byte[]) return java.util.Base64.getEncoder().encodeToString((byte[]) val);
        if (val instanceof java.util.UUID) return val.toString();
        String pkg = val.getClass().getName();
        if (pkg.startsWith("java.") || pkg.startsWith("javax.")) return val;
        // 驱动特有类型 → toString()
        return val.toString();
    }

    /**
     * 获取查询的总行数（通过COUNT包装）
     */
    private long countQueryRows(JdbcTemplate jdbcTemplate, String sql) {
        return countQueryRows(jdbcTemplate, sql, ExecutionOptions.NONE);
    }

    /**
     * COUNT 也必须可取消：大表上 {@code SELECT COUNT(*) FROM (...)} 往往比取数据页本身更慢，
     * 如果只有数据页那条语句可取消，用户点了停止仍要等 COUNT 跑完。
     */
    private long countQueryRows(JdbcTemplate jdbcTemplate, String sql, ExecutionOptions options) {
        String cleaned = stripLeadingComments(sql.trim());
        if (cleaned.endsWith(";")) {
            cleaned = cleaned.substring(0, cleaned.length() - 1);
        }
        // SHOW/DESC/DESCRIBE/EXPLAIN cannot be wrapped in subquery
        if (NON_SUBQUERY_PATTERN.matcher(cleaned).find()) {
            return countRowsWithCap(jdbcTemplate, cleaned, FALLBACK_COUNT_MAX_ROWS, options);
        }
        if (isScalarSelectWithoutFrom(cleaned)) {
            return countRowsWithCap(jdbcTemplate, cleaned, FALLBACK_COUNT_MAX_ROWS, options);
        }
        String countSql = "SELECT COUNT(*) FROM (" + cleaned + ") t";
        try {
            return countScalar(jdbcTemplate, countSql, options);
        } catch (Exception e) {
            // 用户已请求取消时不要再发回退查询：那会让"已取消"的执行又跑一条重查询。
            if (options.isCancelRequested()) {
                throw e instanceof RuntimeException re ? re : new RuntimeException(e);
            }
            // 关键字冲突或子查询语法不支持时，回退到直接执行原始 SQL 数行数；
            // 必须通过 setMaxRows 带上限，避免 COUNT 失败后无上限全表加载
            return countRowsWithCap(jdbcTemplate, cleaned, FALLBACK_COUNT_MAX_ROWS, options);
        }
    }

    /** 执行单值 COUNT 查询，走 Statement 以便注册取消和应用超时。 */
    private static long countScalar(JdbcTemplate jdbcTemplate, String countSql, ExecutionOptions options) {
        Long counted = jdbcTemplate.execute((java.sql.Connection con) -> {
            try (Statement stmt = con.createStatement()) {
                stmt.setMaxRows(1);
                tuneStatement(stmt, options);
                try (ResultSet rs = stmt.executeQuery(countSql)) {
                    return rs.next() ? rs.getLong(1) : 0L;
                }
            } finally {
                untuneStatement(options);
            }
        });
        return counted != null ? counted : 0;
    }

    /** COUNT 包装失败时回退数行数的上限，超出即按该上限值返回 */
    private static final int FALLBACK_COUNT_MAX_ROWS = 100000;

    /**
     * 直接执行 SQL 并逐行计数，Statement.setMaxRows 限制最大读取行数，
     * 结果超过上限时按上限值返回（调用方据此知道总数至少为该值）。
     */
    private static long countRowsWithCap(JdbcTemplate jdbcTemplate, String sql, int maxRows) {
        return countRowsWithCap(jdbcTemplate, sql, maxRows, ExecutionOptions.NONE);
    }

    private static long countRowsWithCap(JdbcTemplate jdbcTemplate, String sql, int maxRows, ExecutionOptions options) {
        Long counted = jdbcTemplate.execute((java.sql.Connection con) -> {
            try (Statement stmt = con.createStatement()) {
                stmt.setMaxRows(maxRows);
                tuneStatement(stmt, options);
                try (ResultSet rs = stmt.executeQuery(sql)) {
                    long n = 0;
                    while (rs.next()) {
                        n++;
                    }
                    return n;
                }
            } finally {
                untuneStatement(options);
            }
        });
        return counted != null ? counted : 0;
    }

    /**
     * 取可读的根因描述。
     *
     * <p>不能简单地钻到最内层 cause：某些驱动（典型是 MySQL Connector/J）最内层异常的
     * {@code getMessage()} 返回的是类名本身（如 {@code com.mysql.cj.exceptions.ExceptionFactory}），
     * 真正带厂商错误码的 {@link SQLException} 反而在链条中段。所以这里取链上最深的、
     * 消息有实质内容的 SQLException，并带上 errorCode / SQLState 便于定位（例如 MySQL 1419
     * 表示 binlog 开启且缺少 SUPER 权限时不允许建触发器）。
     */
    private static String getRootCauseMessage(Throwable t) {
        if (t == null) {
            return null;
        }

        List<Throwable> chain = new ArrayList<>();
        Throwable cursor = t;
        while (cursor != null && !chain.contains(cursor)) {
            chain.add(cursor);
            cursor = cursor.getCause();
        }

        // 1) 优先 SQLException：它携带厂商错误码，信息量最大。取链上最深的那个。
        SQLException sqlEx = null;
        for (Throwable candidate : chain) {
            if (candidate instanceof SQLException se && isMeaningfulMessage(se.getMessage())) {
                sqlEx = se;
            }
        }
        if (sqlEx != null) {
            StringBuilder sb = new StringBuilder(sqlEx.getMessage().trim());
            List<String> codes = new ArrayList<>();
            if (sqlEx.getErrorCode() != 0) {
                codes.add("errorCode=" + sqlEx.getErrorCode());
            }
            if (sqlEx.getSQLState() != null && !sqlEx.getSQLState().isBlank()) {
                codes.add("SQLState=" + sqlEx.getSQLState());
            }
            if (!codes.isEmpty()) {
                sb.append(" [").append(String.join(", ", codes)).append(']');
            }
            return sb.toString();
        }

        // 2) 没有可用 SQLException：从最内层往外找第一条不像类名的消息。
        for (int i = chain.size() - 1; i >= 0; i--) {
            String msg = chain.get(i).getMessage();
            if (isMeaningfulMessage(msg)) {
                return msg.trim();
            }
        }

        // 3) 整条链都没有可读消息，退回类名，至少不返回 null。
        return t.getClass().getName();
    }

    /**
     * 判断异常消息是否有实质内容。非空，且不是驱动回填的类名（形如 a.b.C，无空格）。
     */
    private static boolean isMeaningfulMessage(String msg) {
        if (msg == null || msg.isBlank()) {
            return false;
        }
        String trimmed = msg.trim();
        return !trimmed.matches("^[\\w$]+(\\.[\\w$]+)+$");
    }

    private static String stripLeadingComments(String sql) {
        return LEADING_COMMENTS.matcher(sql).replaceFirst("");
    }

    private static boolean isScalarSelectWithoutFrom(String sql) {
        String cleaned = stripLeadingComments(sql.trim());
        if (cleaned.endsWith(";")) {
            cleaned = cleaned.substring(0, cleaned.length() - 1);
        }
        return cleaned.regionMatches(true, 0, "SELECT", 0, "SELECT".length())
                && !FROM_KEYWORD_PATTERN.matcher(cleaned).find()
                && !hasTopLevelSetOperator(cleaned);
    }

    /**
     * UNION/INTERSECT/EXCEPT can combine multiple SELECT statements even when none contains FROM.
     * Such queries are not scalar and must go through normal count + pagination handling.
     */
    private static boolean hasTopLevelSetOperator(String sql) {
        int depth = 0;
        boolean singleQuoted = false;
        boolean doubleQuoted = false;
        boolean backtickQuoted = false;
        boolean bracketQuoted = false;
        boolean lineComment = false;
        boolean blockComment = false;

        for (int i = 0; i < sql.length(); i++) {
            char c = sql.charAt(i);
            char next = i + 1 < sql.length() ? sql.charAt(i + 1) : '\0';

            if (lineComment) {
                if (c == '\n' || c == '\r') {
                    lineComment = false;
                }
                continue;
            }
            if (blockComment) {
                if (c == '*' && next == '/') {
                    blockComment = false;
                    i++;
                }
                continue;
            }
            if (singleQuoted) {
                if (c == '\\' && next != '\0') {
                    i++;
                } else if (c == '\'' && next == '\'') {
                    i++;
                } else if (c == '\'') {
                    singleQuoted = false;
                }
                continue;
            }
            if (doubleQuoted) {
                if (c == '"' && next == '"') {
                    i++;
                } else if (c == '"') {
                    doubleQuoted = false;
                }
                continue;
            }
            if (backtickQuoted) {
                if (c == '`' && next == '`') {
                    i++;
                } else if (c == '`') {
                    backtickQuoted = false;
                }
                continue;
            }
            if (bracketQuoted) {
                if (c == ']' && next == ']') {
                    i++;
                } else if (c == ']') {
                    bracketQuoted = false;
                }
                continue;
            }

            if ((c == '-' && next == '-') || c == '#') {
                lineComment = true;
                if (c == '-') {
                    i++;
                }
                continue;
            }
            if (c == '/' && next == '*') {
                blockComment = true;
                i++;
                continue;
            }
            if (c == '\'') {
                singleQuoted = true;
                continue;
            }
            if (c == '"') {
                doubleQuoted = true;
                continue;
            }
            if (c == '`') {
                backtickQuoted = true;
                continue;
            }
            if (c == '[') {
                bracketQuoted = true;
                continue;
            }
            if (c == '(') {
                depth++;
                continue;
            }
            if (c == ')') {
                depth = Math.max(0, depth - 1);
                continue;
            }
            if (depth == 0 && Character.isLetter(c)) {
                int end = i + 1;
                while (end < sql.length() && (Character.isLetterOrDigit(sql.charAt(end)) || sql.charAt(end) == '_')) {
                    end++;
                }
                String token = sql.substring(i, end);
                if ("UNION".equalsIgnoreCase(token)
                        || "INTERSECT".equalsIgnoreCase(token)
                        || "EXCEPT".equalsIgnoreCase(token)) {
                    return true;
                }
                i = end - 1;
            }
        }
        return false;
    }

    private DataSource withDecryptedPassword(DataSource entity) {
        DataSource copy = new DataSource();
        BeanUtils.copyProperties(entity, copy);
        copy.setPassword(passwordCrypto.decryptIfPresent(entity.getPassword()));
        return copy;
    }

    private void saveHistory(SqlExecuteDTO dto, SqlResultVO result) {
        try {
            SqlHistory history = new SqlHistory();
            history.setDataSourceId(dto.getDataSourceId());
            history.setDatabaseName(dto.getDatabaseName());
            history.setSqlContent(dto.getSql());
            history.setExecutionTime(Math.toIntExact(result.getExecutionTime()));
            history.setRowCount(result.getRowCount() == null ? 0 : result.getRowCount());
            history.setStatus(Boolean.TRUE.equals(result.getSuccess()) ? 1 : 0);
            history.setErrorMessage(Boolean.TRUE.equals(result.getSuccess()) ? null : result.getMessage());
            sqlHistoryMapper.insert(history);
        } catch (Exception e) {
            log.warn("Failed to save sql history: {}", e.getMessage());
        }
    }

    private SqlHistoryVO toHistoryVO(SqlHistory history) {
        SqlHistoryVO vo = new SqlHistoryVO();
        vo.setId(history.getId());
        vo.setDataSourceId(history.getDataSourceId());
        if (history.getDataSourceId() != null) {
            DataSource ds = dataSourceMapper.selectById(history.getDataSourceId());
            vo.setDataSourceName(ds != null ? ds.getName() : "未知");
        }
        vo.setDatabaseName(history.getDatabaseName());
        vo.setSqlContent(history.getSqlContent());
        vo.setExecutionTime(history.getExecutionTime());
        vo.setRowCount(history.getRowCount());
        vo.setStatus(history.getStatus());
        vo.setErrorMessage(history.getErrorMessage());
        vo.setCreateTime(history.getCreateTime());
        return vo;
    }

    private record QueryExecutionResult(
            List<String> columns,
            Map<String, ColumnTypeDTO> columnTypes,
            List<Map<String, Object>> data,
            boolean truncated,
            int maxRows
    ) {
    }

    private record StatementExecutionResult(QueryExecutionResult queryResult, int updateCount) {
    }

    static ExecutionContext resolveExecutionContext(
            DbTypeEnum dbEnum,
            String databaseName,
            String schemaName
    ) {
        String requestedDatabase = nonBlankOrNull(databaseName);
        String targetDatabase = null;
        String targetSchema = nonBlankOrNull(schemaName);

        switch (dbEnum.getSchemaStrategy()) {
            case CATALOG_ONLY -> targetDatabase = requestedDatabase;
            case CATALOG_THEN_SCHEMA -> {
                targetDatabase = requestedDatabase;
                // PostgreSQL-style workspaces may send the selected schema in both fields.
                // In that case, keep the data source's original database instead of reconnecting
                // to a database whose name is actually a schema.
                if (dbEnum != DbTypeEnum.TRINO
                        && targetDatabase != null && targetDatabase.equals(targetSchema)) {
                    targetDatabase = null;
                }
            }
            case SCHEMA_ONLY -> {
                // Oracle/DM workspaces expose schemas in the database selector. Never rebuild
                // the JDBC URL with that value because it would replace the configured SID/service.
                if (targetSchema == null) {
                    targetSchema = requestedDatabase;
                }
            }
            case FLAT -> {
                // FLAT databases (e.g. SQLite) have no database context; any requested
                // schema is passed through unchanged and handled by switchSchema.
            }
        }

        return new ExecutionContext(targetDatabase, targetSchema);
    }

    private static String nonBlankOrNull(String value) {
        return value == null || value.isBlank() ? null : value;
    }

    record ExecutionContext(String databaseName, String schemaName) {
    }

    private record BatchExecutionStats(
            List<SqlBatchItemVO> items,
            int totalRowCount,
            int totalUpdateCount,
            boolean anyTruncated,
            boolean hasErrors,
            /**
             * 批量执行里第一条失败语句的原始异常。
             *
             * <p>批量路径把每条语句的异常收进 {@code batchItems} 而不往外抛，外层就拿不到
             * 异常类型，超时会被当成普通 SQL 错误。留着它让终态判定能识别
             * {@link java.sql.SQLTimeoutException}。
             */
            Exception firstError,
            /** 循环是否因为用户取消而提前退出（脚本里还有语句没执行）。 */
            boolean stoppedByCancel
    ) {
    }

    private record PaginatedQueryResult(
            List<String> columns,
            Map<String, ColumnTypeDTO> columnTypes,
            List<Map<String, Object>> data,
            /** 总行数；未知时为 null（不要用 0 代替，0 表示确实是空表）。 */
            Long totalRows,
            /** {@link #TOTAL_STATE_UNKNOWN} / {@link #TOTAL_STATE_EXACT} / {@link #TOTAL_STATE_ESTIMATED} */
            String totalState
    ) {
        private PaginatedQueryResult(
                List<String> columns, List<Map<String, Object>> data, Long totalRows, String totalState) {
            this(columns, Map.of(), data, totalRows, totalState);
        }
    }

    @Override
    public SqlResultVO explain(SqlExecuteDTO dto) {
        DataSource dataSource = dataSourceMapper.selectById(dto.getDataSourceId());
        if (dataSource == null) {
            throw new BusinessException("数据源不存在");
        }
        enforceCapability(dataSource.getDbType(), "EXPLAIN",
                DatabaseCapabilityManifest.resolve(dataSource.getDbType()).features().explain());
        String sql = dto.getSql().trim();
        if (sql.isEmpty()) {
            throw new BusinessException("SQL 不能为空");
        }
        String explainSql = "EXPLAIN " + sql;
        String executionId = resolveExecutionId(dto);
        SqlExecutionRegistry.Registration registration =
                registerExecution(executionId, dto.getDataSourceId(), dto.getDatabaseName());
        try {
            ExecutionOptions options = buildExecutionOptions(registration, dto);
            JdbcTemplate jdbcTemplate = DynamicDataSource.getJdbcTemplate(withDecryptedPassword(dataSource));
            if (dto.getDatabaseName() != null && !dto.getDatabaseName().isEmpty() || dto.getSchemaName() != null && !dto.getSchemaName().isEmpty()) {
                switchDatabase(jdbcTemplate, dataSource.getDbType(), dto.getDatabaseName(), dto.getSchemaName());
            }
            QueryExecutionResult result = executeQuery(jdbcTemplate, explainSql, hardMaxRows, options);
            SqlResultVO vo = new SqlResultVO();
            vo.setSuccess(true);
            vo.setSqlType("EXPLAIN");
            vo.setColumns(result.columns());
            vo.setData(result.data());
            vo.setRowCount(result.data().size());
            vo.setExecutionId(executionId);
            vo.setStatus("success");
            return vo;
        } catch (Exception e) {
            log.warn("EXPLAIN 执行失败: {}", e.getMessage());
            SqlResultVO vo = new SqlResultVO();
            vo.setSuccess(false);
            vo.setMessage("EXPLAIN 执行失败: " + e.getMessage());
            vo.setSqlType("EXPLAIN");
            vo.setExecutionId(executionId);
            applyTerminalStatus(vo, registration, e);
            return vo;
        } finally {
            executionRegistry.unregister(registration);
        }
    }
}
