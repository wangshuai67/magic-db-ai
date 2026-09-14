package com.magicsqlai.service.impl;

import static com.magicsqlai.common.SqlDialectHelper.q;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.common.DbContextSwitcher;
import com.magicsqlai.common.SqlDialectHelper;
import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.dto.DataGeneratorDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataGeneratorService;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.MetadataService;
import com.magicsqlai.vo.DataGeneratorTaskVO;
import com.magicsqlai.vo.TableVO;
import jakarta.annotation.PreDestroy;
import java.sql.Date;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.*;
import java.util.concurrent.CancellationException;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.BooleanSupplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.BeanUtils;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
@RequiredArgsConstructor
@Slf4j
public class DataGeneratorServiceImpl implements DataGeneratorService {

    private static final int DEFAULT_BATCH_SIZE = 500;
    private static final int MAX_BATCH_SIZE = 10_000;
    private static final int MAX_ERROR_SAMPLES = 10;
    private static final String ERROR_STRATEGY_CONTINUE = "CONTINUE_ON_ERROR";
    private static final Set<String> TERMINAL_TASK_STATUSES = Set.of(
        "SUCCESS",
        "PARTIAL_SUCCESS",
        "FAILED",
        "CANCELLED"
    );

    private final MetadataService metadataService;
    private final DataSourceMapper dataSourceMapper;
    private final DataSourcePasswordCrypto passwordCrypto;
    private final Map<String, GenerationTask> tasks = new ConcurrentHashMap<>();
    private final Object taskLifecycleLock = new Object();
    private final ExecutorService executor = Executors.newFixedThreadPool(2);

    @Value("${data.generator.task-retention-hours:24}")
    private long taskRetentionHours = 24;

    @Value("${data.generator.max-tasks:1000}")
    private int maxTasks = 1000;

    private static final String[] CN_SURNAMES = {
        "王",
        "李",
        "张",
        "刘",
        "陈",
        "杨",
        "赵",
        "黄",
        "周",
        "吴",
        "徐",
        "孙",
        "胡",
        "朱",
        "高",
        "林",
        "何",
        "郭",
        "马",
        "罗",
    };
    private static final String[] CN_NAMES = {
        "伟",
        "芳",
        "娜",
        "秀英",
        "敏",
        "静",
        "丽",
        "强",
        "磊",
        "军",
        "洋",
        "勇",
        "艳",
        "杰",
        "娟",
        "涛",
        "明",
        "超",
        "秀兰",
        "霞",
    };
    private static final String[] REGIONS = {
        "华东",
        "华北",
        "华南",
        "西南",
        "西北",
        "东北",
        "华中",
    };
    private static final String[] DOMAINS = {
        "gmail.com",
        "qq.com",
        "163.com",
        "126.com",
        "hotmail.com",
        "example.com",
    };
    private static final Pattern CHECK_ENUM_OPERATOR_PATTERN = Pattern.compile(
        "(?i)\\b(IN|ANY)\\s*\\("
    );
    private static final Pattern SINGLE_QUOTED_VALUE_PATTERN = Pattern.compile(
        "'((?:''|[^'])*)'"
    );
    private static final Pattern DUPLICATE_ENTRY_PATTERN = Pattern.compile(
        "Duplicate entry '([^']*)' for key '([^']*)'",
        Pattern.CASE_INSENSITIVE
    );
    private static final Pattern COLUMN_ERROR_PATTERN = Pattern.compile(
        "column '([^']*)'",
        Pattern.CASE_INSENSITIVE
    );

    @Override
    public List<DataGeneratorDTO.ColumnRule> inferRules(
        Long dataSourceId,
        String databaseName,
        String schemaName,
        String tableName
    ) throws SQLException {
        TableVO table = metadataService.getTableDetail(
            dataSourceId,
            databaseName,
            schemaName,
            tableName
        );
        List<DataGeneratorDTO.ColumnRule> rules = new ArrayList<>();
        Map<String, TableVO.ForeignKeyVO> fkMap = new HashMap<>();
        if (table.getForeignKeys() != null) {
            for (TableVO.ForeignKeyVO fk : table.getForeignKeys()) {
                fkMap.put(fk.getColumnName().toLowerCase(), fk);
            }
        }
        Map<String, List<String>> checkEnumValues = extractCheckEnumValues(table);
        String dbType = "MYSQL";
        JdbcTemplate jdbc = null;
        try {
            DataSource config = dataSourceMapper != null ? dataSourceMapper.selectById(dataSourceId) : null;
            if (config != null) {
                DataSource copy = new DataSource();
                BeanUtils.copyProperties(config, copy);
                copy.setPassword(passwordCrypto.decryptIfPresent(config.getPassword()));
                jdbc = DynamicDataSource.getJdbcTemplate(copy);
                dbType = config.getDbType().toUpperCase(Locale.ROOT);
                DbContextSwitcher.switchContext(jdbc, dbType, databaseName, schemaName);
            }
        } catch (Exception e) {
            log.debug("[data-generator] infer sequence start skipped table={}", tableName, e);
        }
        for (TableVO.ColumnVO col : table.getColumns()) {
            DataGeneratorDTO.ColumnRule rule =
                new DataGeneratorDTO.ColumnRule();
            rule.setColumnName(col.getColumnName());
            rule.setParams(new HashMap<>());
            rule.setNullable(col.getNullable());
            if (Boolean.TRUE.equals(col.getAutoIncrement())) {
                rule.setRuleType("SKIP");
            } else {
                TableVO.ForeignKeyVO fk = fkMap.get(
                    col.getColumnName().toLowerCase()
                );
                if (fk != null) {
                    rule.setRuleType("FK_REFERENCE");
                    rule.getParams().put(
                        "refTable",
                        fk.getReferencedTableName()
                    );
                    rule.getParams().put(
                        "refColumn",
                        fk.getReferencedColumnName()
                    );
                } else {
                    inferRuleFromColumn(col, rule);
                }
            }
            List<String> checkValues = checkEnumValues.get(
                col.getColumnName().toLowerCase()
            );
            if (
                checkValues != null &&
                !checkValues.isEmpty() &&
                !"SKIP".equals(rule.getRuleType())
            ) {
                rule.setRuleType("DICTIONARY");
                rule.setParams(new HashMap<>());
                rule.getParams().put("values", String.join(",", checkValues));
            }
            enrichSequenceStart(rule, jdbc, dbType, tableName, col);
            rules.add(rule);
        }
        return rules;
    }

    private void inferRuleFromColumn(
        TableVO.ColumnVO col,
        DataGeneratorDTO.ColumnRule rule
    ) {
        String name = col.getColumnName().toLowerCase();
        String rawType = col.getDataType() != null ? col.getDataType() : "";
        String type = rawType.toLowerCase();
        String comment = col.getColumnComment() != null ? col.getColumnComment() : "";
        boolean integerType = isIntegerType(type, col.getDecimalDigits());

        // 尝试从列注释中提取枚举值（格式如：0-xxx，1-yyy 或 0:xxx, 1:yyy）
        java.util.List<String> enumValues = extractEnumValuesFromComment(comment);
        java.util.List<String> typeEnumValues = extractSingleQuotedValues(rawType);

        if (Boolean.TRUE.equals(col.getPrimaryKey()) && integerType) {
            rule.setRuleType("SEQUENCE");
            rule.getParams().put("start", "1");
        } else if ((type.contains("enum") || type.contains("set")) && !typeEnumValues.isEmpty()) {
            rule.setRuleType("DICTIONARY");
            rule.getParams().put("values", String.join(",", typeEnumValues));
        } else if (isStatusLikeColumn(name)) {
            inferStatusRule(col, rule, integerType);
        } else if (!integerType && (name.contains("no") || name.contains("code") || name.contains("编号") || name.contains("编码"))) {
            rule.setRuleType("UUID");
        } else if (name.contains("name") || name.contains("姓名")) {
            rule.setRuleType("RANDOM_NAME");
        } else if (name.contains("email") || name.contains("mail")) {
            rule.setRuleType("RANDOM_EMAIL");
        } else if (
            name.contains("phone") ||
            name.contains("mobile") ||
            name.contains("tel")
        ) {
            rule.setRuleType("RANDOM_PHONE");
        } else if (
            name.contains("region") ||
            name.contains("area") ||
            name.contains("province")
        ) {
            rule.setRuleType("DICTIONARY");
            rule.getParams().put("values", String.join(",", REGIONS));
        } else if (name.contains("uuid") || name.contains("guid")) {
            rule.setRuleType("UUID");
        } else if (type.contains("bool")) {
            rule.setRuleType("BOOLEAN");
        } else if (type.contains("tinyint")) {
            if (!enumValues.isEmpty()) {
                // 从注释提取到枚举值，使用 DICTIONARY
                rule.setRuleType("DICTIONARY");
                rule.getParams().put("values", String.join(",", enumValues));
            } else if (name.contains("deleted") || name.contains("is_") || name.contains("flag") || name.contains("enable")) {
                // 布尔语义字段，生成 0/1
                rule.setRuleType("BOOLEAN");
            } else {
                rule.setRuleType("RANDOM_INT");
                rule.getParams().put("min", "0");
                rule.getParams().put("max", "255");
            }
        } else if (type.contains("smallint") || type.contains("mediumint")) {
            // mediumint: -8388608 ~ 8388607 (3 bytes)
            if (!enumValues.isEmpty()) {
                rule.setRuleType("DICTIONARY");
                rule.getParams().put("values", String.join(",", enumValues));
            } else {
                rule.setRuleType("RANDOM_INT");
                rule.getParams().put("min", "0");
                rule.getParams().put("max", "32767");
            }
        } else if (integerType) {
            if (!enumValues.isEmpty()) {
                rule.setRuleType("DICTIONARY");
                rule.getParams().put("values", String.join(",", enumValues));
            } else {
                rule.setRuleType("RANDOM_INT");
                rule.getParams().put("min", "1");
                rule.getParams().put("max", "100000");
            }
        } else if (
            type.contains("decimal") ||
            type.contains("float") ||
            type.contains("double") ||
            type.contains("numeric") ||
            type.contains("number") ||
            type.contains("real")
        ) {
            rule.setRuleType("RANDOM_DECIMAL");
            rule.getParams().put("min", "0");
            rule.getParams().put("max", "9999.99");
            rule.getParams().put("scale", "2");
        } else if (type.contains("datetime") || type.contains("timestamp")) {
            rule.setRuleType("RANDOM_DATETIME");
            rule.getParams().put("min", "2024-01-01");
            rule.getParams().put("max", "2026-04-24");
        } else if (type.contains("date")) {
            rule.setRuleType("RANDOM_DATE");
            rule.getParams().put("min", "2024-01-01");
            rule.getParams().put("max", "2026-04-24");
        } else if (type.contains("year")) {
            rule.setRuleType("RANDOM_INT");
            rule.getParams().put("min", "1901");
            rule.getParams().put("max", "2155");
        } else if (
            type.contains("blob") ||
            type.contains("binary") ||
            type.contains("bytea")
        ) {
            rule.setRuleType("FIXED");
            rule.getParams().put("value", "");
        } else if (
            type.contains("text") ||
            type.contains("clob") ||
            type.contains("json") ||
            type.contains("xml")
        ) {
            rule.setRuleType("RANDOM_NAME");
        } else if (type.contains("time") && !type.contains("datetime") && !type.contains("timestamp")) {
            rule.setRuleType("FIXED");
            rule.getParams().put("value", "12:00:00");
        } else if (type.contains("enum") || type.contains("set")) {
            rule.setRuleType("DICTIONARY");
            rule.getParams().put("values", "0,1");
        } else {
            rule.setRuleType("RANDOM_NAME");
        }
    }

    private boolean isStatusLikeColumn(String name) {
        return "status".equals(name) ||
            "state".equals(name) ||
            name.endsWith("_status") ||
            name.endsWith("_state") ||
            name.contains("status_") ||
            name.contains("state_");
    }

    private void inferStatusRule(
        TableVO.ColumnVO col,
        DataGeneratorDTO.ColumnRule rule,
        boolean integerType
    ) {
        if (integerType || isBooleanType(col.getDataType())) {
            rule.setRuleType("DICTIONARY");
            rule.getParams().put("values", "0,1");
            return;
        }
        Integer size = col.getColumnSize();
        rule.setRuleType("DICTIONARY");
        if (size != null && size <= 1) {
            rule.getParams().put("values", "0,1");
        } else if (size != null && size <= 2) {
            rule.getParams().put("values", "OK,NO");
        } else {
            rule.getParams().put("values", "active,inactive");
        }
    }

    private boolean isBooleanType(String type) {
        return type != null && type.toLowerCase().contains("bool");
    }

    /**
     * 从列注释中提取枚举值
     * 支持的格式：
     * - 0-xxx，1-yyy，2-zzz
     * - 0:xxx, 1:yyy, 2:zzz
     * - 0—xxx，1—yyy（中文破折号）
     * - 状态：0-待分配，1-已分配，2-运输中
     */
    private java.util.List<String> extractEnumValuesFromComment(String comment) {
        java.util.List<String> values = new java.util.ArrayList<>();
        if (comment == null || comment.isBlank()) {
            return values;
        }
        // 匹配模式：数字后跟分隔符（-、:、—）再跟非分隔符文本
        // 如：0-普通运输，1-紧急运输 或 0:普通运输, 1:紧急运输
        java.util.regex.Pattern pattern = java.util.regex.Pattern.compile(
            "(\\d+)(?:[-:—])([^，,；;\\s]+)"
        );
        java.util.regex.Matcher matcher = pattern.matcher(comment);
        while (matcher.find()) {
            String num = matcher.group(1);
            if (!values.contains(num)) {
                values.add(num);
            }
        }
        // 如果找到至少2个连续的数字枚举值，则认为这是枚举列
        if (values.size() >= 2) {
            return values;
        }
        return new java.util.ArrayList<>();
    }

    @Override
    public List<Map<String, Object>> preview(DataGeneratorDTO dto)
        throws SQLException {
        DataSource config = dataSourceMapper.selectById(dto.getDataSourceId());
        String dbType =
            config != null
                ? config.getDbType().toUpperCase(Locale.ROOT)
                : "MYSQL";
        JdbcTemplate jdbc = null;
        if (config != null) {
            DataSource copy = new DataSource();
            BeanUtils.copyProperties(config, copy);
            copy.setPassword(
                passwordCrypto.decryptIfPresent(config.getPassword())
            );
            jdbc = DynamicDataSource.getJdbcTemplate(copy);
            DbContextSwitcher.switchContext(
                jdbc,
                dbType,
                dto.getDatabaseName(),
                dto.getSchemaName()
            );
        }
        Map<String, List<Object>> fkCache =
            jdbc != null ? loadFkCache(jdbc, dbType, dto) : Map.of();
        List<DataGeneratorDTO.ColumnRule> validatedRules = validateRules(
            dto,
            jdbc,
            dbType
        );

        int count = Math.min(dto.getRowCount(), 10);
        List<Map<String, Object>> rows = new ArrayList<>();
        Random rnd = new Random();
        for (int i = 0; i < count; i++) {
            Map<String, Object> row = new LinkedHashMap<>();
            for (DataGeneratorDTO.ColumnRule rule : validatedRules) {
                if ("SKIP".equals(rule.getRuleType())) continue;
                row.put(
                    rule.getColumnName(),
                    generateValue(rule, i, dto.getNullPct(), rnd, fkCache)
                );
            }
            rows.add(row);
        }
        return rows;
    }

    @Override
    public int execute(DataGeneratorDTO dto) throws SQLException {
        return executeInternal(dto, this::noopProgress, () -> false).insertedRows();
    }

    @Override
    public DataGeneratorTaskVO createTask(DataGeneratorDTO dto) {
        if (dto == null || dto.getDataSourceId() == null) {
            throw new BusinessException("Data source is required");
        }
        if (dto.getTableName() == null || dto.getTableName().isBlank()) {
            throw new BusinessException("Target table is required");
        }
        String taskId = UUID.randomUUID().toString().replace("-", "");
        GenerationTask task = new GenerationTask();
        task.request = copyDto(dto);
        task.vo = DataGeneratorTaskVO.builder()
            .taskId(taskId)
            .status("PENDING")
            .tableName(dto.getTableName())
            .totalRows(Math.max(dto.getRowCount(), 0))
            .insertedRows(0)
            .failedRows(0)
            .skippedRows(0)
            .progress(0)
            .message("Waiting")
            .errorSamples(new ArrayList<>())
            .createTime(LocalDateTime.now())
            .build();
        synchronized (taskLifecycleLock) {
            pruneTasksLocked(LocalDateTime.now(), true);
            tasks.put(taskId, task);
        }
        executor.submit(() -> runGenerateTask(taskId, task));
        return task.vo;
    }

    @Override
    public List<DataGeneratorTaskVO> listTasks() {
        synchronized (taskLifecycleLock) {
            pruneTasksLocked(LocalDateTime.now(), false);
            return tasks
                .values()
                .stream()
                .map(task -> task.vo)
                .sorted(Comparator.comparing(DataGeneratorTaskVO::getCreateTime, Comparator.nullsLast(Comparator.reverseOrder())))
                .toList();
        }
    }

    @Override
    public DataGeneratorTaskVO getTask(String taskId) {
        GenerationTask task = tasks.get(taskId);
        if (task == null) {
            throw new BusinessException(404, "Data generator task not found: " + taskId);
        }
        return task.vo;
    }

    @Override
    public DataGeneratorTaskVO cancelTask(String taskId) {
        GenerationTask task = tasks.get(taskId);
        if (task == null) {
            throw new BusinessException("Data generator task not found: " + taskId);
        }
        String status = task.vo.getStatus();
        if ("PENDING".equals(status) || "RUNNING".equals(status)) {
            task.cancelled.set(true);
            task.vo.setMessage("Cancel requested");
            if ("PENDING".equals(status)) {
                task.vo.setStatus("CANCELLED");
                task.vo.setProgress(100);
                task.vo.setFinishTime(LocalDateTime.now());
            }
        }
        return task.vo;
    }

    @Override
    public void deleteTask(String taskId) {
        synchronized (taskLifecycleLock) {
            GenerationTask task = tasks.get(taskId);
            if (task == null) {
                throw new BusinessException(404, "Data generator task not found: " + taskId);
            }
            if (!TERMINAL_TASK_STATUSES.contains(task.vo.getStatus())) {
                throw new BusinessException(409, "Active data generator task cannot be deleted");
            }
            if (!tasks.remove(taskId, task)) {
                throw new BusinessException(404, "Data generator task not found: " + taskId);
            }
        }
    }

    private void pruneTasksLocked(LocalDateTime now, boolean reserveSlot) {
        long retentionHours = Math.max(0, taskRetentionHours);
        LocalDateTime cutoff = now.minusHours(retentionHours);
        tasks.forEach((taskId, task) -> {
            LocalDateTime terminalTime = task.vo.getFinishTime() != null
                ? task.vo.getFinishTime()
                : task.vo.getCreateTime();
            if (
                TERMINAL_TASK_STATUSES.contains(task.vo.getStatus()) &&
                terminalTime != null &&
                !terminalTime.isAfter(cutoff)
            ) {
                tasks.remove(taskId, task);
            }
        });

        int limit = Math.max(1, maxTasks);
        int targetSize = reserveSlot ? limit - 1 : limit;
        while (tasks.size() > targetSize) {
            Map.Entry<String, GenerationTask> oldestTerminal = tasks
                .entrySet()
                .stream()
                .filter(entry -> TERMINAL_TASK_STATUSES.contains(entry.getValue().vo.getStatus()))
                .min(Comparator.comparing(
                    entry -> {
                        DataGeneratorTaskVO vo = entry.getValue().vo;
                        return vo.getFinishTime() != null ? vo.getFinishTime() : vo.getCreateTime();
                    },
                    Comparator.nullsFirst(Comparator.naturalOrder())
                ))
                .orElse(null);
            if (oldestTerminal == null) {
                if (reserveSlot) {
                    throw new BusinessException(409, "Too many active data generator tasks");
                }
                return;
            }
            tasks.remove(oldestTerminal.getKey(), oldestTerminal.getValue());
        }
    }

    private void pruneTasksQuietly() {
        try {
            synchronized (taskLifecycleLock) {
                pruneTasksLocked(LocalDateTime.now(), false);
            }
        } catch (Exception e) {
            log.warn("[data-generator] task retention cleanup failed", e);
        }
    }

    @PreDestroy
    public void shutdown() {
        executor.shutdownNow();
    }

    private void runGenerateTask(String taskId, GenerationTask task) {
        try {
            if (task.cancelled.get() || "CANCELLED".equals(task.vo.getStatus())) {
                task.vo.setStatus("CANCELLED");
                task.vo.setProgress(100);
                task.vo.setMessage("Cancelled");
                task.vo.setFinishTime(LocalDateTime.now());
                return;
            }
            task.vo.setStatus("RUNNING");
            task.vo.setStartTime(LocalDateTime.now());
            task.vo.setMessage("Running");
            try {
                GenerationResult result = executeInternal(
                    task.request,
                    resultSnapshot -> updateTaskProgress(task, resultSnapshot),
                    task.cancelled::get
                );
                task.vo.setInsertedRows(result.insertedRows());
                task.vo.setFailedRows(result.failedRows());
                task.vo.setSkippedRows(result.failedRows());
                task.vo.setErrorSamples(result.errorSamples());
                task.vo.setProgress(100);
                task.vo.setStatus(result.failedRows() > 0 ? "PARTIAL_SUCCESS" : "SUCCESS");
                task.vo.setMessage(result.failedRows() > 0
                    ? "Completed with " + result.failedRows() + " skipped rows"
                    : "Completed");
                task.vo.setFinishTime(LocalDateTime.now());
                log.info(
                    "[data-generator] task success taskId={} rowsInserted={} rowsSkipped={}",
                    taskId,
                    result.insertedRows(),
                    result.failedRows()
                );
            } catch (CancellationException e) {
                task.vo.setStatus("CANCELLED");
                task.vo.setProgress(100);
                task.vo.setMessage("Cancelled");
                task.vo.setFinishTime(LocalDateTime.now());
                log.info("[data-generator] task cancelled taskId={} rowsInserted={}", taskId, task.vo.getInsertedRows());
            } catch (Exception e) {
                String message = formatGenerationError(e);
                task.vo.setStatus("FAILED");
                task.vo.setMessage(message);
                task.vo.setErrorMessage(message);
                task.vo.setFinishTime(LocalDateTime.now());
                log.error("[data-generator] task failed taskId={}", taskId, e);
            }
        } finally {
            pruneTasksQuietly();
        }
    }

    private void updateTaskProgress(GenerationTask task, GenerationResult result) {
        task.vo.setInsertedRows(result.insertedRows());
        task.vo.setFailedRows(result.failedRows());
        task.vo.setSkippedRows(result.failedRows());
        task.vo.setErrorSamples(result.errorSamples());
        long total = Math.max(task.vo.getTotalRows(), 1);
        long handledRows = result.insertedRows() + result.failedRows();
        task.vo.setProgress((int) Math.min(99, handledRows * 100L / total));
        task.vo.setMessage(
            "Inserted " + result.insertedRows() + " of " + task.vo.getTotalRows() +
            (result.failedRows() > 0 ? ", skipped " + result.failedRows() : "")
        );
    }

    private GenerationResult executeInternal(
        DataGeneratorDTO dto,
        java.util.function.Consumer<GenerationResult> progressConsumer,
        BooleanSupplier cancelRequested
    ) throws SQLException {
        DataSource config = dataSourceMapper.selectById(dto.getDataSourceId());
        if (config == null) throw new BusinessException("数据源不存在");
        DataSource copy = new DataSource();
        BeanUtils.copyProperties(config, copy);
        copy.setPassword(passwordCrypto.decryptIfPresent(config.getPassword()));
        JdbcTemplate jdbc = DynamicDataSource.getJdbcTemplate(copy);
        String dbType = config.getDbType().toUpperCase(Locale.ROOT);
        DbContextSwitcher.switchContext(
            jdbc,
            dbType,
            dto.getDatabaseName(),
            dto.getSchemaName()
        );

        // 临时禁用外键检查（MySQL/MariaDB），避免父表为空导致外键约束失败
        boolean fkDisabled = false;
        if (dbType.contains("MYSQL") || dbType.contains("MARIADB") || dbType.contains("OCEANBASE")) {
            try {
                jdbc.execute("SET FOREIGN_KEY_CHECKS = 0");
                fkDisabled = true;
            } catch (Exception e) {
                // ignore: 如果禁用失败，继续尝试
            }
        }

        try {
            if (cancelRequested.getAsBoolean()) {
                throw new CancellationException("Data generation cancelled");
            }
            Map<String, List<Object>> fkCache = loadFkCache(jdbc, dbType, dto);
            if (cancelRequested.getAsBoolean()) {
                throw new CancellationException("Data generation cancelled");
            }

        // 服务端规则校验：根据表结构重新推断，修正前端传来的不安全规则
        List<DataGeneratorDTO.ColumnRule> validatedRules = validateRules(
            dto,
            jdbc,
            dbType
        );

        List<DataGeneratorDTO.ColumnRule> activeRules = validatedRules
            .stream()
            .filter(r -> !"SKIP".equals(r.getRuleType()))
            .toList();
        if (activeRules.isEmpty()) {
            // 前端未传规则（快速生成直进，或 AI 推断不可用）时，validateRules 返回空
            // 会让任务「SUCCESS 但插入 0 行」——静默无效操作（2026-09-08 实测
            // totalRows=10/insertedRows=0）。回退服务端 inferRules 按表结构自推：
            // 自增列 SKIP、外键列 FK_REFERENCE、其余按类型推断。
            List<DataGeneratorDTO.ColumnRule> inferred = inferRules(
                dto.getDataSourceId(), dto.getDatabaseName(), dto.getSchemaName(), dto.getTableName());
            activeRules = inferred.stream()
                .filter(r -> !"SKIP".equals(r.getRuleType()))
                .toList();
            validatedRules = inferred;
        }
        if (activeRules.isEmpty()) return new GenerationResult(0, 0, List.of());

        String cols = activeRules
            .stream()
            .map(r -> q(r.getColumnName(), dbType))
            .reduce((a, b) -> a + "," + b)
            .orElse("");
        String placeholders = activeRules
            .stream()
            .map(r -> "?")
            .reduce((a, b) -> a + "," + b)
            .orElse("");
        String sql =
            "INSERT INTO " +
            q(dto.getTableName(), dbType) +
            " (" +
            cols +
            ") VALUES (" +
            placeholders +
            ")";

        Random rnd = new Random();
        int total = dto.getRowCount();
        int inserted = 0;
        int failed = 0;
        int batchSize = normalizeBatchSize(dto.getBatchSize());
        boolean continueOnError = ERROR_STRATEGY_CONTINUE.equalsIgnoreCase(dto.getErrorStrategy());
        int maxErrorRows = Math.max(0, dto.getMaxErrorRows());
        List<String> errorSamples = new ArrayList<>();
        List<Object[]> batch = new ArrayList<>();
        for (int i = 0; i < total; i++) {
            if (cancelRequested.getAsBoolean()) {
                throw new CancellationException("Data generation cancelled");
            }
            final int rowIdx = i;
            Object[] params = activeRules
                .stream()
                .map(r ->
                    generateValue(r, rowIdx, dto.getNullPct(), rnd, fkCache)
                )
                .toArray();
            batch.add(params);
            if (batch.size() >= batchSize) {
                GenerationResult result = insertBatch(
                    jdbc,
                    sql,
                    batch,
                    continueOnError,
                    maxErrorRows,
                    inserted,
                    failed,
                    errorSamples
                );
                inserted = result.insertedRows();
                failed = result.failedRows();
                progressConsumer.accept(result);
                batch.clear();
            }
        }
        if (!batch.isEmpty()) {
            GenerationResult result = insertBatch(
                jdbc,
                sql,
                batch,
                continueOnError,
                maxErrorRows,
                inserted,
                failed,
                errorSamples
            );
            inserted = result.insertedRows();
            failed = result.failedRows();
            progressConsumer.accept(result);
        }
        return new GenerationResult(inserted, failed, List.copyOf(errorSamples));
        } finally {
            // 恢复外键检查
            if (fkDisabled) {
                try {
                    jdbc.execute("SET FOREIGN_KEY_CHECKS = 1");
                } catch (Exception e) {
                    // ignore
                }
            }
        }
    }

    private void batchUpdateWithFriendlyErrors(
        JdbcTemplate jdbc,
        String sql,
        List<Object[]> batch
    ) {
        try {
            jdbc.batchUpdate(sql, batch);
        } catch (Exception e) {
            throw new BusinessException(formatGenerationError(e), e);
        }
    }

    private GenerationResult insertBatch(
        JdbcTemplate jdbc,
        String sql,
        List<Object[]> batch,
        boolean continueOnError,
        int maxErrorRows,
        int insertedRows,
        int failedRows,
        List<String> errorSamples
    ) {
        try {
            jdbc.batchUpdate(sql, batch);
            return new GenerationResult(insertedRows + batch.size(), failedRows, List.copyOf(errorSamples));
        } catch (Exception e) {
            if (!continueOnError) {
                throw new BusinessException(formatGenerationError(e), e);
            }
        }

        int inserted = insertedRows;
        int failed = failedRows;
        for (Object[] params : batch) {
            try {
                jdbc.update(sql, params);
                inserted++;
            } catch (Exception e) {
                failed++;
                addErrorSample(errorSamples, failed, e);
                if (maxErrorRows > 0 && failed >= maxErrorRows) {
                    throw new BusinessException(
                        "Data generation stopped after reaching max error rows: " + maxErrorRows,
                        e
                    );
                }
            }
        }
        return new GenerationResult(inserted, failed, List.copyOf(errorSamples));
    }

    private int normalizeBatchSize(int batchSize) {
        if (batchSize <= 0) {
            return DEFAULT_BATCH_SIZE;
        }
        return Math.min(batchSize, MAX_BATCH_SIZE);
    }

    private void addErrorSample(List<String> errorSamples, int failedRows, Exception error) {
        if (errorSamples.size() >= MAX_ERROR_SAMPLES) {
            return;
        }
        errorSamples.add("#" + failedRows + " " + formatGenerationError(error));
    }

    private void noopProgress(GenerationResult result) {}

    private String formatGenerationError(Throwable error) {
        if (error instanceof BusinessException && error.getMessage() != null) {
            return error.getMessage();
        }
        String message = rootMessage(error);
        if (message == null || message.isBlank()) {
            return "数据生成失败，请检查列生成规则和目标表约束。";
        }
        Matcher duplicate = DUPLICATE_ENTRY_PATTERN.matcher(message);
        if (duplicate.find()) {
            String value = duplicate.group(1);
            String key = duplicate.group(2);
            String keyLabel = key != null && key.toUpperCase(Locale.ROOT).contains("PRIMARY")
                ? "主键"
                : "唯一键 " + key;
            return "生成数据与现有" + keyLabel + "冲突，值 " + value +
                " 已存在。建议把对应列改为“序列递增”并从当前最大值后开始，或先清空目标表后重试。";
        }
        String lower = message.toLowerCase(Locale.ROOT);
        if (lower.contains("data truncated") || lower.contains("out of range")) {
            String column = extractColumnName(message);
            return "列 " + column +
                " 的生成值不符合字段类型或长度。建议改成“字典随机”，只填写表约束允许的值，例如 0,1。";
        }
        if (lower.contains("cannot be null") || lower.contains("null value")) {
            String column = extractColumnName(message);
            return "列 " + column +
                " 不允许为空。请把该列的空值比例设为 0，或改用固定值/字典值。";
        }
        if (lower.contains("check constraint") || lower.contains("violates check")) {
            String column = extractColumnName(message);
            return "列 " + column +
                " 的生成值不满足 CHECK 约束。请使用 AI 推断或手动把该列改为“字典随机”，并填写数据库允许的枚举值。";
        }
        if (lower.contains("foreign key") || lower.contains("constraint fails")) {
            return "外键值不存在或父表数据不足。请先为父表生成数据，或把外键列规则改为引用已有父表值。";
        }
        if (lower.contains("incorrect integer value")) {
            String column = extractColumnName(message);
            return "列 " + column + " 需要整数值。请把该列改为“随机整数”“序列递增”或“字典随机 0,1”。";
        }
        return "数据生成失败：" + trimMessage(message);
    }

    private String rootMessage(Throwable error) {
        Throwable current = error;
        String message = null;
        while (current != null) {
            if (current.getMessage() != null && !current.getMessage().isBlank()) {
                message = current.getMessage();
            }
            current = current.getCause();
        }
        return message != null ? message : error.getMessage();
    }

    private String extractColumnName(String message) {
        Matcher matcher = COLUMN_ERROR_PATTERN.matcher(message);
        if (matcher.find() && matcher.group(1) != null && !matcher.group(1).isBlank()) {
            return matcher.group(1);
        }
        return "相关字段";
    }

    private String trimMessage(String message) {
        String normalized = message.replaceAll("\\s+", " ").trim();
        return normalized.length() > 180
            ? normalized.substring(0, 180) + "..."
            : normalized;
    }

    /**
     * 校验并修正前端传来的规则，防止超出数据库列范围
     */
    private List<DataGeneratorDTO.ColumnRule> validateRules(DataGeneratorDTO dto) throws SQLException {
        return validateRules(dto, null, "MYSQL");
    }

    private List<DataGeneratorDTO.ColumnRule> validateRules(
        DataGeneratorDTO dto,
        JdbcTemplate jdbc,
        String dbType
    ) throws SQLException {
        if (dto.getRules() == null || dto.getRules().isEmpty()) {
            return List.of();
        }
        // 获取表结构
        TableVO table = metadataService.getTableDetail(
            dto.getDataSourceId(),
            dto.getDatabaseName(),
            dto.getSchemaName(),
            dto.getTableName()
        );
        if (table == null || table.getColumns() == null) {
            return dto.getRules();
        }

        // 收集单列唯一索引的列名
        Set<String> uniqueCols = new HashSet<>();
        if (table.getIndices() != null) {
            for (TableVO.IndexVO idx : table.getIndices()) {
                if (
                    Boolean.TRUE.equals(idx.getUnique()) &&
                    idx.getColumnNames() != null &&
                    idx.getColumnNames().size() == 1
                ) {
                    uniqueCols.add(idx.getColumnNames().get(0).toLowerCase());
                }
            }
        }

        Map<String, TableVO.ColumnVO> colMap = new HashMap<>();
        for (TableVO.ColumnVO col : table.getColumns()) {
            colMap.put(col.getColumnName().toLowerCase(), col);
        }
        Map<String, List<String>> checkEnumValues = extractCheckEnumValues(table);

        List<DataGeneratorDTO.ColumnRule> result = new ArrayList<>();
        for (DataGeneratorDTO.ColumnRule rule : dto.getRules()) {
            TableVO.ColumnVO col = colMap.get(rule.getColumnName().toLowerCase());
            if (col == null) {
                result.add(rule);
                continue;
            }

            String type = (col.getDataType() != null ? col.getDataType() : "").toLowerCase();
            String comment = col.getColumnComment() != null ? col.getColumnComment() : "";
            boolean isUnique = uniqueCols.contains(rule.getColumnName().toLowerCase()) ||
                Boolean.TRUE.equals(col.getPrimaryKey());

            List<String> checkValues = checkEnumValues.get(rule.getColumnName().toLowerCase());
            if (checkValues != null && !checkValues.isEmpty() && shouldApplyCheckDictionary(rule, checkValues)) {
                result.add(copyAsDictionaryRule(rule, checkValues));
                continue;
            }

            if (isStatusLikeColumn(rule.getColumnName().toLowerCase()) && shouldApplyStatusDictionary(rule)) {
                result.add(copyAsStatusRule(rule, col, isIntegerType(type, col.getDecimalDigits())));
                continue;
            }

            if (isUnique && isIntegerType(type, col.getDecimalDigits()) && !"SKIP".equals(rule.getRuleType())) {
                result.add(copyAsSequenceRule(rule, jdbc, dbType, dto, type, col.getColumnSize()));
                continue;
            }

            // 优先检查列注释中的枚举值（最严格的约束）
            java.util.List<String> enumValues = extractEnumValuesFromComment(comment);
            if (!enumValues.isEmpty() && "RANDOM_INT".equals(rule.getRuleType())) {
                // 注释中有枚举值，前端却传了RANDOM_INT，强制修正为DICTIONARY
                DataGeneratorDTO.ColumnRule fixed = new DataGeneratorDTO.ColumnRule();
                fixed.setColumnName(rule.getColumnName());
                fixed.setNullable(rule.getNullable());
                fixed.setRuleType("DICTIONARY");
                fixed.setParams(new HashMap<>());
                fixed.getParams().put("values", String.join(",", enumValues));
                result.add(fixed);
                continue;
            }

            // 对于布尔语义字段，强制修正为 BOOLEAN
            if ("RANDOM_INT".equals(rule.getRuleType()) && type.contains("tinyint") &&
                (rule.getColumnName().toLowerCase().contains("deleted") ||
                 rule.getColumnName().toLowerCase().contains("is_") ||
                 rule.getColumnName().toLowerCase().contains("flag") ||
                 rule.getColumnName().toLowerCase().contains("enable"))) {
                DataGeneratorDTO.ColumnRule fixed = new DataGeneratorDTO.ColumnRule();
                fixed.setColumnName(rule.getColumnName());
                fixed.setNullable(rule.getNullable());
                fixed.setRuleType("BOOLEAN");
                fixed.setParams(new HashMap<>());
                result.add(fixed);
                continue;
            }

            // 对于唯一键列且使用RANDOM_NAME的，修正为UUID确保唯一性
            if (isUnique && "RANDOM_NAME".equals(rule.getRuleType())) {
                DataGeneratorDTO.ColumnRule fixed = new DataGeneratorDTO.ColumnRule();
                fixed.setColumnName(rule.getColumnName());
                fixed.setNullable(rule.getNullable());
                fixed.setRuleType("UUID");
                fixed.setParams(new HashMap<>());
                result.add(fixed);
                continue;
            }

            // 对于整数类型，检查前端传来的范围是否超出列的实际范围
            if ("RANDOM_INT".equals(rule.getRuleType()) && isIntegerType(type, col.getDecimalDigits())) {
                long maxAllowed = getMaxValueForIntegerType(type, col.getColumnSize());
                Map<String, String> params = rule.getParams() != null ? rule.getParams() : new HashMap<>();

                try {
                    long frontendMax = Long.parseLong(params.getOrDefault("max", String.valueOf(maxAllowed)));
                    if (frontendMax > maxAllowed) {
                        DataGeneratorDTO.ColumnRule fixed = new DataGeneratorDTO.ColumnRule();
                        fixed.setColumnName(rule.getColumnName());
                        fixed.setNullable(rule.getNullable());
                        fixed.setParams(new HashMap<>());
                        fixed.setRuleType("RANDOM_INT");
                        fixed.getParams().put("min", params.getOrDefault("min", "0"));
                        fixed.getParams().put("max", String.valueOf(maxAllowed));
                        result.add(fixed);
                        continue;
                    }
                } catch (NumberFormatException ignored) {
                }
            }

            result.add(rule);
        }
        return result;
    }

    private Map<String, List<String>> extractCheckEnumValues(TableVO table) {
        Map<String, List<String>> result = new HashMap<>();
        if (table.getCheckConstraints() == null || table.getCheckConstraints().isEmpty()) {
            return result;
        }
        Set<String> columnNames = new HashSet<>();
        for (TableVO.ColumnVO column : table.getColumns()) {
            columnNames.add(column.getColumnName().toLowerCase());
        }
        for (TableVO.CheckConstraintVO check : table.getCheckConstraints()) {
            String clause = check.getCheckClause();
            if (clause == null || clause.isBlank()) {
                continue;
            }
            if (!CHECK_ENUM_OPERATOR_PATTERN.matcher(clause).find()) {
                continue;
            }
            List<String> referencedColumns = columnNames
                .stream()
                .filter(columnName -> referencesCheckColumn(clause, columnName))
                .toList();
            if (referencedColumns.size() != 1) {
                continue;
            }
            List<String> values = extractSingleQuotedValues(clause);
            if (values.size() >= 2) {
                result.put(referencedColumns.get(0).toLowerCase(), values);
            }
        }
        return result;
    }

    private boolean referencesCheckColumn(String clause, String columnName) {
        String quoted = Pattern.quote(columnName);
        Pattern unquoted = Pattern.compile("(?i)(?<![a-z0-9_])" + quoted + "(?![a-z0-9_])");
        if (unquoted.matcher(clause).find()) {
            return true;
        }
        return clause.contains("\"" + columnName + "\"") ||
            clause.contains("`" + columnName + "`") ||
            clause.contains("[" + columnName + "]");
    }

    private List<String> extractSingleQuotedValues(String inValues) {
        List<String> values = new ArrayList<>();
        Matcher matcher = SINGLE_QUOTED_VALUE_PATTERN.matcher(inValues);
        while (matcher.find()) {
            String value = matcher.group(1).replace("''", "'");
            if (!values.contains(value)) {
                values.add(value);
            }
        }
        return values;
    }

    private boolean shouldApplyCheckDictionary(
        DataGeneratorDTO.ColumnRule rule,
        List<String> checkValues
    ) {
        if ("SKIP".equals(rule.getRuleType())) {
            return false;
        }
        if (!"DICTIONARY".equals(rule.getRuleType())) {
            return true;
        }
        Map<String, String> params = rule.getParams() != null ? rule.getParams() : Map.of();
        Set<String> providedValues = new HashSet<>(
            Arrays.stream(params.getOrDefault("values", "").split(","))
                .map(String::trim)
                .filter(s -> !s.isEmpty())
                .toList()
        );
        return providedValues.isEmpty() || !new HashSet<>(checkValues).containsAll(providedValues);
    }

    private boolean shouldApplyStatusDictionary(DataGeneratorDTO.ColumnRule rule) {
        return !"SKIP".equals(rule.getRuleType()) &&
            !"DICTIONARY".equals(rule.getRuleType()) &&
            !"FIXED".equals(rule.getRuleType()) &&
            !"BOOLEAN".equals(rule.getRuleType());
    }

    private DataGeneratorDTO.ColumnRule copyAsStatusRule(
        DataGeneratorDTO.ColumnRule rule,
        TableVO.ColumnVO col,
        boolean integerType
    ) {
        DataGeneratorDTO.ColumnRule fixed = new DataGeneratorDTO.ColumnRule();
        fixed.setColumnName(rule.getColumnName());
        fixed.setNullable(rule.getNullable());
        fixed.setParams(new HashMap<>());
        inferStatusRule(col, fixed, integerType);
        return fixed;
    }

    private DataGeneratorDTO.ColumnRule copyAsDictionaryRule(
        DataGeneratorDTO.ColumnRule rule,
        List<String> values
    ) {
        DataGeneratorDTO.ColumnRule fixed = new DataGeneratorDTO.ColumnRule();
        fixed.setColumnName(rule.getColumnName());
        fixed.setNullable(rule.getNullable());
        fixed.setRuleType("DICTIONARY");
        fixed.setParams(new HashMap<>());
        fixed.getParams().put("values", String.join(",", values));
        return fixed;
    }

    private DataGeneratorDTO.ColumnRule copyAsSequenceRule(
        DataGeneratorDTO.ColumnRule rule,
        JdbcTemplate jdbc,
        String dbType,
        DataGeneratorDTO dto,
        String columnType,
        Integer columnSize
    ) {
        DataGeneratorDTO.ColumnRule fixed = new DataGeneratorDTO.ColumnRule();
        fixed.setColumnName(rule.getColumnName());
        fixed.setNullable(rule.getNullable());
        fixed.setRuleType("SEQUENCE");
        fixed.setParams(new HashMap<>());
        long maxAllowed = getMaxValueForIntegerType(columnType, columnSize);
        long requestedStart = parseLongParam(rule, "start", 1L);
        long start = resolveSequenceStart(
            jdbc,
            dbType,
            dto,
            rule.getColumnName(),
            requestedStart,
            maxAllowed
        );
        fixed.getParams().put("start", String.valueOf(start));
        return fixed;
    }

    private void enrichSequenceStart(
        DataGeneratorDTO.ColumnRule rule,
        JdbcTemplate jdbc,
        String dbType,
        String tableName,
        TableVO.ColumnVO col
    ) {
        String colType = col.getDataType() != null ? col.getDataType().toLowerCase() : "";
        if (
            !"SEQUENCE".equals(rule.getRuleType()) ||
            !isIntegerType(colType, col.getDecimalDigits())
        ) {
            return;
        }
        long maxAllowed = getMaxValueForIntegerType(colType, col.getColumnSize());
        Long currentMax = queryCurrentMax(jdbc, dbType, tableName, rule.getColumnName());
        if (currentMax == null || currentMax >= maxAllowed) {
            return;
        }
        if (rule.getParams() == null) {
            rule.setParams(new HashMap<>());
        }
        long currentStart = parseLongParam(rule, "start", 1L);
        rule.getParams().put("start", String.valueOf(Math.max(currentStart, currentMax + 1)));
    }

    private long parseLongParam(
        DataGeneratorDTO.ColumnRule rule,
        String name,
        long defaultValue
    ) {
        Map<String, String> params = rule.getParams() != null ? rule.getParams() : Map.of();
        try {
            return Long.parseLong(params.getOrDefault(name, String.valueOf(defaultValue)).trim());
        } catch (Exception ignored) {
            return defaultValue;
        }
    }

    private long resolveSequenceStart(
        JdbcTemplate jdbc,
        String dbType,
        DataGeneratorDTO dto,
        String columnName,
        long requestedStart,
        long maxAllowed
    ) {
        long start = Math.max(1L, requestedStart);
        Long currentMax = queryCurrentMax(jdbc, dbType, dto.getTableName(), columnName);
        if (currentMax != null) {
            if (currentMax >= maxAllowed) {
                throw new BusinessException(
                    "列 " + columnName + " 已达到当前整数类型上限，无法继续按序列生成。请扩大字段类型或清理目标表后重试。"
                );
            }
            start = Math.max(start, currentMax + 1);
        }
        int rowCount = Math.max(dto.getRowCount(), 0);
        if (rowCount > 0 && maxAllowed - start + 1 < rowCount) {
            throw new BusinessException(
                "列 " + columnName + " 的序列范围不足以生成 " + rowCount +
                    " 行，请减少生成行数或扩大字段类型。"
            );
        }
        return start;
    }

    private Long queryCurrentMax(
        JdbcTemplate jdbc,
        String dbType,
        String tableName,
        String columnName
    ) {
        if (jdbc == null || tableName == null || tableName.isBlank()) {
            return null;
        }
        try {
            Object value = jdbc.queryForObject(
                "SELECT MAX(" + q(columnName, dbType) + ") FROM " + q(tableName, dbType),
                Object.class
            );
            if (value instanceof Number number) {
                return number.longValue();
            }
            if (value != null) {
                return Long.parseLong(value.toString());
            }
        } catch (Exception e) {
            log.debug(
                "[data-generator] query current max ignored table={} column={}",
                tableName,
                columnName,
                e
            );
        }
        return null;
    }

    private boolean isIntegerType(String type) {
        return isIntegerTypeName(type);
    }

    /**
     * Oracle / DM 的整数列声明成 NUMBER(p)，JDBC 的 TYPE_NAME 只给 "NUMBER"，
     * 不含 "int" 也不含 "numeric"，光看类型名会既不算整数也不算小数，
     * 最后掉到 inferRuleFromColumn 末尾的 RANDOM_NAME 兜底，
     * 往 NUMBER 列里插中文姓名 —— 就是 ORA-01722「无效数字」。
     * 这里用 DECIMAL_DIGITS（标度）来判整数：Oracle 对 NUMBER(9) 返回 0，
     * 对无精度的裸 NUMBER 返回 -127，两者都当整数处理（整数写进任何 NUMBER 都合法）；
     * NUMBER(10,2) 返回 2，交给小数分支。
     */
    static boolean isScaleFreeNumeric(String type, Integer decimalDigits) {
        if (!isExactNumericFamily(type)) return false;
        return decimalDigits == null || decimalDigits <= 0;
    }

    /**
     * 定点数族：number（Oracle/DM）/ decimal / numeric。
     * 故意不含 float / double / real —— 那些是近似数，标度本来就取不到，
     * 归到这里会把 MySQL FLOAT 列从 RANDOM_DECIMAL 退化成 RANDOM_INT。
     */
    static boolean isExactNumericFamily(String type) {
        if (type == null) return false;
        String lower = type.toLowerCase();
        return lower.contains("number") || lower.contains("decimal") || lower.contains("numeric");
    }

    /** 类型名 + 标度联合判定「该按整数生成」。 */
    private boolean isIntegerType(String type, Integer decimalDigits) {
        return isIntegerType(type) || isScaleFreeNumeric(type, decimalDigits);
    }

    /**
     * NUMBER(p) 的上界由精度决定（10^p - 1），不是 int 的 2^31-1：
     * 往 NUMBER(9) 里写 2147483647 会报 ORA-01438（值大于列指定的精度）。
     * COLUMN_SIZE 就是 Oracle 的 precision；裸 NUMBER 精度取不到时退回按类型名判。
     */
    static long getMaxValueForIntegerType(String type, Integer columnSize) {
        if (isExactNumericFamily(type) && !isIntegerTypeName(type) &&
            columnSize != null && columnSize > 0 && columnSize <= 18) {
            long max = 1;
            for (int i = 0; i < columnSize; i++) max *= 10;
            return max - 1;
        }
        if (type.contains("tinyint")) return 255;
        if (type.contains("smallint")) return 32767;
        if (type.contains("mediumint")) return 8388607;
        if (type.contains("bigint")) return Long.MAX_VALUE;
        return Integer.MAX_VALUE;
    }

    private static boolean isIntegerTypeName(String type) {
        return type.contains("tinyint") || type.contains("smallint") ||
               type.contains("mediumint") || type.contains("int") ||
               type.contains("bigint");
    }

    /**
     * FK 父表候选值查询。LIMIT 是 MySQL/PG 系语法：Oracle 系用 ROWNUM，
     * SQL Server 用 TOP，否则在 Oracle 11g 等库上直接报语法错误（ORA-00933）。
     */
    static String buildDistinctRefValuesSql(String dbType, String refTable, String refColumn) {
        String col = q(refColumn, dbType);
        String table = q(refTable, dbType);
        String upper = dbType == null ? "" : dbType.toUpperCase(Locale.ROOT);
        if (SqlDialectHelper.isOracleFamily(dbType)) {
            return "SELECT DISTINCT " + col + " FROM " + table
                    + " WHERE " + col + " IS NOT NULL AND ROWNUM <= 10000";
        }
        if ("SQLSERVER".equals(upper)) {
            return "SELECT DISTINCT TOP 10000 " + col + " FROM " + table
                    + " WHERE " + col + " IS NOT NULL";
        }
        return "SELECT DISTINCT " + col + " FROM " + table
                + " WHERE " + col + " IS NOT NULL LIMIT 10000";
    }

    private Map<String, List<Object>> loadFkCache(
        JdbcTemplate jdbc,
        String dbType,
        DataGeneratorDTO dto
    ) {
        Map<String, List<Object>> cache = new HashMap<>();
        try {
            TableVO table = metadataService.getTableDetail(
                dto.getDataSourceId(),
                dto.getDatabaseName(),
                dto.getSchemaName(),
                dto.getTableName()
            );
            List<TableVO.ForeignKeyVO> fks = table.getForeignKeys();
            if (fks == null || fks.isEmpty()) return cache;
            for (TableVO.ForeignKeyVO fk : fks) {
                String colName = fk.getColumnName();
                String refTable = fk.getReferencedTableName();
                String refColumn = fk.getReferencedColumnName();
                if (refTable == null || refColumn == null) continue;
                try {
                    String sql = buildDistinctRefValuesSql(dbType, refTable, refColumn);
                    List<Map<String, Object>> rows = jdbc.queryForList(sql);
                    List<Object> values = rows
                        .stream()
                        .map(r -> r.get(refColumn))
                        .filter(Objects::nonNull)
                        .distinct()
                        .toList();
                    if (!values.isEmpty()) {
                        cache.put(colName, values);
                    } else {
                        // 父表为空，自动生成父表数据
                        List<Object> generatedValues = generateParentTableData(
                            jdbc, dbType, refTable, refColumn, dto.getRowCount()
                        );
                        if (!generatedValues.isEmpty()) {
                            cache.put(colName, generatedValues);
                        }
                    }
                } catch (Exception e) {
                    // ignore: 如果父表查询失败，保持原有生成逻辑
                }
            }
        } catch (Exception e) {
            // ignore
        }
        return cache;
    }

    /**
     * 为父表自动生成数据，确保外键引用有效
     */
    private List<Object> generateParentTableData(
        JdbcTemplate jdbc,
        String dbType,
        String refTable,
        String refColumn,
        int minRows
    ) {
        List<Object> values = new ArrayList<>();
        try {
            // 尝试直接插入简单的整数序列到父表
            // 假设父表的主键是自增的，或者可以接受整数
            String insertSql = "INSERT INTO " + q(refTable, dbType) +
                " (" + q(refColumn, dbType) + ") VALUES (?)";
            List<Object[]> batch = new ArrayList<>();
            for (int i = 1; i <= minRows; i++) {
                batch.add(new Object[]{i});
                values.add(i);
            }
            jdbc.batchUpdate(insertSql, batch);
        } catch (Exception e) {
            // 插入失败(父表还有其它 NOT NULL 列等约束)说明这些值并未真正入库。
            // 绝不能返回 1..N 作为"有效外键值"——那样子表会引用不存在的父行，
            // 造成孤儿记录。此处返回空,让调用方走原有生成逻辑(可能置 NULL 或报错)。
            log.warn("父表 {} 自动填充失败,不再伪造外键值以免产生孤儿行: {}", refTable, e.getMessage());
            return List.of();
        }
        return values;
    }

    private Object generateValue(
        DataGeneratorDTO.ColumnRule rule,
        int idx,
        int nullPct,
        Random rnd
    ) {
        return generateValue(rule, idx, nullPct, rnd, Map.of());
    }

    private Object generateValue(
        DataGeneratorDTO.ColumnRule rule,
        int idx,
        int nullPct,
        Random rnd,
        Map<String, List<Object>> fkCache
    ) {
        // NOT NULL 列不允许生成空值
        if (
            nullPct > 0 &&
            !Boolean.FALSE.equals(rule.getNullable()) &&
            rnd.nextInt(100) < nullPct
        ) return null;
        Map<String, String> p =
            rule.getParams() != null ? rule.getParams() : Map.of();

        // 外键优先：从父表缓存中随机选择有效值
        List<Object> fkValues = fkCache.get(rule.getColumnName());
        if (fkValues != null && !fkValues.isEmpty()) {
            return fkValues.get(rnd.nextInt(fkValues.size()));
        }

        return switch (rule.getRuleType()) {
            case "RANDOM_NAME" -> CN_SURNAMES[rnd.nextInt(CN_SURNAMES.length)] +
                CN_NAMES[rnd.nextInt(CN_NAMES.length)];
            case "RANDOM_EMAIL" -> randomAlpha(rnd, 5) +
                "@" +
                DOMAINS[rnd.nextInt(DOMAINS.length)];
            case "RANDOM_PHONE" -> "1" +
                (3 + rnd.nextInt(7)) +
                randomDigits(rnd, 9);
            case "RANDOM_INT" -> {
                long min = Long.parseLong(p.getOrDefault("min", "1"));
                long max = Long.parseLong(p.getOrDefault("max", "100000"));
                if (max < min) {
                    throw new BusinessException(
                        "列 " + rule.getColumnName() + " 的随机整数范围不正确，最大值不能小于最小值。"
                    );
                }
                if (max == min) {
                    yield min;
                }
                double range = (double) max - (double) min + 1D;
                yield min + (long) (rnd.nextDouble() * range);
            }
            case "RANDOM_DECIMAL" -> {
                double min = Double.parseDouble(p.getOrDefault("min", "0"));
                double max = Double.parseDouble(
                    p.getOrDefault("max", "9999.99")
                );
                int scale = Integer.parseInt(p.getOrDefault("scale", "2"));
                double val = min + rnd.nextDouble() * (max - min);
                yield Math.round(val * Math.pow(10, scale)) /
                    Math.pow(10, scale);
            }
            case "RANDOM_DATE" -> {
                LocalDate min = LocalDate.parse(
                    p.getOrDefault("min", "2024-01-01")
                );
                LocalDate max = LocalDate.parse(
                    p.getOrDefault("max", "2026-04-24")
                );
                long days =
                    min.toEpochDay() +
                    (long) (rnd.nextDouble() *
                        (max.toEpochDay() - min.toEpochDay()));
                yield Date.valueOf(LocalDate.ofEpochDay(days));
            }
            case "RANDOM_DATETIME" -> {
                String minStr = p.getOrDefault("min", "2024-01-01");
                String maxStr = p.getOrDefault("max", "2026-04-24");
                LocalDateTime minDt = minStr.contains(" ")
                    ? LocalDateTime.parse(minStr.replace(" ", "T"))
                    : LocalDate.parse(minStr).atStartOfDay();
                LocalDateTime maxDt = maxStr.contains(" ")
                    ? LocalDateTime.parse(maxStr.replace(" ", "T"))
                    : LocalDate.parse(maxStr).atStartOfDay();
                long minSec = minDt.toEpochSecond(java.time.ZoneOffset.UTC);
                long maxSec = maxDt.toEpochSecond(java.time.ZoneOffset.UTC);
                long sec =
                    minSec + (long) (rnd.nextDouble() * (maxSec - minSec));
                yield Timestamp.valueOf(
                    java.time.Instant.ofEpochSecond(sec)
                        .atOffset(java.time.ZoneOffset.UTC)
                        .toLocalDateTime()
                );
            }
            case "DICTIONARY" -> {
                String[] vals = Arrays.stream(p.getOrDefault("values", "A,B,C").split(","))
                    .map(String::trim)
                    .filter(s -> !s.isEmpty())
                    .toArray(String[]::new);
                if (vals.length == 0) {
                    throw new BusinessException(
                        "列 " + rule.getColumnName() + " 的字典值不能为空。"
                    );
                }
                yield vals[rnd.nextInt(vals.length)].trim();
            }
            case "UUID" -> UUID.randomUUID().toString();
            case "SEQUENCE" -> {
                long start = Long.parseLong(p.getOrDefault("start", "1"));
                yield start + idx;
            }
            case "FIXED" -> p.getOrDefault("value", "");
            // 产 Boolean 而非 0/1 整数：PostgreSQL 的真 BOOLEAN 列不接受 integer 绑定
            // （ERROR: column is of type boolean but expression is of type integer，2026-09-10 实测），
            // MySQL TINYINT(1) 与 SQLServer BIT 都能正常接收 Boolean（JDBC 驱动各自转换）。
            case "BOOLEAN" -> rnd.nextBoolean();
            case "FK_REFERENCE" -> {
                // 外键引用：优先从缓存中获取（在 switch 之前已处理）
                // 如果缓存为空，生成随机整数作为兜底值
                yield 1 + rnd.nextInt(100000);
            }
            default -> null;
        };
    }

    private String randomAlpha(Random rnd, int len) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < len; i++) sb.append((char) ('a' + rnd.nextInt(26)));
        return sb.toString();
    }

    private String randomDigits(Random rnd, int len) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < len; i++) sb.append(rnd.nextInt(10));
        return sb.toString();
    }

    private DataGeneratorDTO copyDto(DataGeneratorDTO dto) {
        DataGeneratorDTO copy = new DataGeneratorDTO();
        BeanUtils.copyProperties(dto, copy);
        if (dto.getRules() != null) {
            copy.setRules(dto.getRules().stream().map(this::copyRule).toList());
        }
        return copy;
    }

    private DataGeneratorDTO.ColumnRule copyRule(DataGeneratorDTO.ColumnRule rule) {
        DataGeneratorDTO.ColumnRule copy = new DataGeneratorDTO.ColumnRule();
        BeanUtils.copyProperties(rule, copy);
        if (rule.getParams() != null) {
            copy.setParams(new HashMap<>(rule.getParams()));
        }
        return copy;
    }

    private static class GenerationTask {
        DataGeneratorDTO request;
        DataGeneratorTaskVO vo;
        AtomicBoolean cancelled = new AtomicBoolean(false);
    }

    private record GenerationResult(int insertedRows, int failedRows, List<String> errorSamples) {}
}
