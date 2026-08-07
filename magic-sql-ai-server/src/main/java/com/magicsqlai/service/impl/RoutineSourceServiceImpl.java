package com.magicsqlai.service.impl;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.dto.RoutineSourceSaveDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.DdlExportService;
import com.magicsqlai.service.RoutineSourceService;
import com.magicsqlai.utils.SqlIdentifierUtils;
import com.magicsqlai.vo.RoutineSourceSaveVO;
import com.magicsqlai.vo.RoutineSourceVO;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.BeanUtils;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@Service
@RequiredArgsConstructor
public class RoutineSourceServiceImpl implements RoutineSourceService {

    private static final String SQL_SERVER_ENCRYPTED_REASON =
            "SQL Server 模块已加密，sys.sql_modules.definition 不可读，不能用空编辑器覆盖。";
    private static final Pattern DEFINITION_VERB = Pattern.compile(
            "(?is)^\\s*(?:CREATE\\s+OR\\s+(?:REPLACE|ALTER)|CREATE|ALTER)\\s+");

    private final DdlExportService ddlExportService;
    private final DataSourceMapper dataSourceMapper;
    private final DataSourcePasswordCrypto passwordCrypto;

    @Override
    public RoutineSourceVO getSource(Long dataSourceId, String databaseName, String schemaName,
                                     String objectKind, String objectName, String argSignature)
            throws SQLException {
        String dbType = resolveDbType(dataSourceId);
        requireReadSupported(dbType, objectKind);

        if ("SQLSERVER".equals(dbType)) {
            return getSqlServerSource(dataSourceId, databaseName, schemaName, objectKind, objectName);
        }

        // MySQL 系：只读，通过 SHOW CREATE 获取源码
        if ("MYSQL".equals(dbType) || "MARIADB".equals(dbType) || "TIDB".equals(dbType)) {
            return getMySqlSource(dataSourceId, databaseName, objectKind, objectName);
        }

        // PostgreSQL 系：只读，通过 pg_get_functiondef 获取源码
        if ("POSTGRESQL".equals(dbType) || "OPENGAUSS".equals(dbType)) {
            return getPostgresSource(dataSourceId, databaseName, schemaName, objectKind, objectName, argSignature);
        }

        // Oracle 等：通过 DDL 导出服务获取，可编辑
        String source = ddlExportService.exportObjectDdl(
                dataSourceId, databaseName, schemaName, objectKind, objectName);
        if (isUnavailableSource(source)) {
            return readOnlySource(source, "数据库未返回可编辑的程序源码。", dbType);
        }
        return RoutineSourceVO.builder().source(source).editable(true).dbType(dbType).build();
    }

    @Override
    public String previewSource(RoutineSourceSaveDTO request) {
        String dbType = resolveDbType(request.getDataSourceId());
        requireWriteSupported(dbType, request.getObjectKind());
        return prepareExecutableSql(request.getSource(), dbType, request.getDataSourceId(), request.getDatabaseName());
    }

    @Override
    public RoutineSourceSaveVO saveSource(RoutineSourceSaveDTO request) throws SQLException {
        String dbType = resolveDbType(request.getDataSourceId());
        requireWriteSupported(dbType, request.getObjectKind());
        String executableSql = prepareExecutableSql(request.getSource(), dbType, request.getDataSourceId(), request.getDatabaseName());
        JdbcTemplate jdbc = getJdbcTemplate(request.getDataSourceId(), request.getDatabaseName(), dbType);

        executeScript(jdbc, executableSql, dbType);
        DynamicDataSource.evictCacheForDataSource(request.getDataSourceId());

        RoutineSourceVO reread = getSource(
                request.getDataSourceId(), request.getDatabaseName(), request.getSchemaName(),
                request.getObjectKind(), request.getObjectName(), null);
        if (!reread.isEditable() || isUnavailableSource(reread.getSource())) {
            throw new BusinessException("源码已执行，但重新读取失败，无法确认保存结果");
        }
        if (!sourcesEquivalent(executableSql, reread.getSource(), dbType)) {
            throw new BusinessException("源码已执行，但重新读取的定义与提交内容不一致，请刷新后核对数据库中的实际定义");
        }
        return RoutineSourceSaveVO.builder().source(reread.getSource()).verified(true).build();
    }

    String prepareExecutableSql(String source, String dbType, Long dataSourceId, String databaseName) {
        String normalized = source == null ? "" : source.trim();
        if (normalized.isEmpty()) {
            throw new BusinessException("源码不能为空");
        }
        if ("ORACLE".equals(dbType)) {
            normalized = normalized.replaceFirst(
                    "(?is)^\\s*CREATE\\s+(?!OR\\s+REPLACE\\b)", "CREATE OR REPLACE ");
            return stripTrailingOracleSlash(normalized);
        }
        if ("SQLSERVER".equals(dbType)) {
            if (!normalized.matches("(?is)^\\s*(CREATE(?:\\s+OR\\s+ALTER)?|ALTER)\\s+.*")) {
                throw new BusinessException("SQL Server 源码必须以 CREATE、CREATE OR ALTER 或 ALTER 开头");
            }
            // 检测 CREATE OR ALTER 语法是否受版本支持（需要 SQL Server 2016 SP1+ 即 13.0.4001+）
            if (normalized.matches("(?is)^\\s*CREATE\\s+OR\\s+ALTER\\s+.*")) {
                requireSqlServerVersion(dataSourceId, databaseName, 13, 0, 4001,
                    "CREATE OR ALTER 语法需要 SQL Server 2016 SP1 或更高版本");
            }
            splitSqlServerBatches(normalized);
            return normalized;
        }
        throw new BusinessException("仅支持 Oracle 和 SQL Server 程序源码保存");
    }

    void executeScript(JdbcTemplate jdbc, String sql, String dbType) throws SQLException {
        List<String> batches = "SQLSERVER".equals(dbType) ? splitSqlServerBatches(sql) : List.of(sql);
        jdbc.execute((ConnectionCallback<Void>) connection -> {
            try (Statement statement = connection.createStatement()) {
                for (String batch : batches) {
                    if (!batch.isBlank()) {
                        statement.execute(batch);
                    }
                }
            }
            return null;
        });
    }

    List<String> splitSqlServerBatches(String source) {
        List<String> batches = new ArrayList<>();
        StringBuilder current = new StringBuilder();
        for (String line : source.replace("\r\n", "\n").replace('\r', '\n').split("\n", -1)) {
            String separator = line.trim();
            if (separator.matches("(?i)^GO\\s+\\d+$")) {
                throw new BusinessException("不支持 GO 重复次数，请将批次显式展开后再保存");
            }
            if (separator.equalsIgnoreCase("GO")) {
                addBatch(batches, current);
            } else {
                current.append(line).append('\n');
            }
        }
        addBatch(batches, current);
        if (batches.isEmpty()) {
            throw new BusinessException("SQL Server 源码不包含可执行批次");
        }
        return batches;
    }

    boolean sourcesEquivalent(String submitted, String reread, String dbType) {
        if (isUnavailableSource(reread)) {
            return false;
        }
        String actual = canonicalSource(reread, dbType);
        if ("SQLSERVER".equals(dbType)) {
            return splitSqlServerBatches(submitted).stream()
                    .map(batch -> canonicalSource(batch, dbType))
                    .anyMatch(actual::equals);
        }
        return canonicalSource(submitted, dbType).equals(actual);
    }

    private RoutineSourceVO getSqlServerSource(Long dataSourceId, String databaseName, String schemaName,
                                                String objectKind, String objectName) throws SQLException {
        JdbcTemplate jdbc = getJdbcTemplate(dataSourceId, databaseName, "SQLSERVER");
        String typePredicate = "procedure".equalsIgnoreCase(objectKind)
                ? "o.type IN ('P', 'PC')"
                : "o.type IN ('FN', 'IF', 'TF', 'FS', 'FT')";
        SqlServerSourceRef objectRef = parseSqlServerSourceRef(databaseName, schemaName, objectName);
        String catalogPrefix = objectRef.databaseName() == null
                ? ""
                : SqlIdentifierUtils.quoteId(objectRef.databaseName(), "SQLSERVER") + ".";
        String sql = "SELECT m.definition, CAST(OBJECTPROPERTYEX(o.object_id, 'IsEncrypted') AS int) AS is_encrypted "
                + "FROM " + catalogPrefix + "sys.objects o "
                + "JOIN " + catalogPrefix + "sys.schemas s ON o.schema_id = s.schema_id "
                + "LEFT JOIN " + catalogPrefix + "sys.sql_modules m ON m.object_id = o.object_id "
                + "WHERE s.name = ? AND o.name = ? AND " + typePredicate;
        List<Map<String, Object>> rows = jdbc.queryForList(
                sql, objectRef.schemaName(), objectRef.objectName());
        if (rows.isEmpty()) {
            return readOnlySource("", "未找到指定的 SQL Server 程序对象。", "SQLSERVER");
        }
        Map<String, Object> row = rows.get(0);
        String definition = row.get("definition") == null ? null : String.valueOf(row.get("definition"));
        boolean encrypted = numberValue(row.get("is_encrypted")) == 1;
        if (definition == null || definition.isBlank()) {
            return readOnlySource("", encrypted ? SQL_SERVER_ENCRYPTED_REASON :
                    "SQL Server 未返回模块定义，当前对象只能只读查看。", "SQLSERVER");
        }
        return RoutineSourceVO.builder()
                .source(definition.trim() + "\nGO\n")
                .editable(true)
                .dbType("SQLSERVER")
                .build();
    }

    private String canonicalSource(String source, String dbType) {
        String value = source.replace("\r\n", "\n").replace('\r', '\n').trim();
        if ("ORACLE".equals(dbType)) {
            value = stripTrailingOracleSlash(value);
        } else if ("SQLSERVER".equals(dbType)) {
            value = value.replaceFirst("(?is)\\s*\\n\\s*GO\\s*$", "").trim();
        }
        Matcher definitionVerb = DEFINITION_VERB.matcher(value);
        if (definitionVerb.find()) {
            value = value.substring(definitionVerb.end());
        }
        return collapseWhitespaceOutsideLiterals(value).replaceFirst(";\\s*$", "").trim();
    }

    private String collapseWhitespaceOutsideLiterals(String source) {
        StringBuilder result = new StringBuilder(source.length());
        boolean singleQuoted = false;
        boolean doubleQuoted = false;
        boolean whitespace = false;
        for (int i = 0; i < source.length(); i++) {
            char ch = source.charAt(i);
            if (singleQuoted) {
                result.append(ch);
                if (ch == '\'' && i + 1 < source.length() && source.charAt(i + 1) == '\'') {
                    result.append(source.charAt(++i));
                } else if (ch == '\'') {
                    singleQuoted = false;
                }
                continue;
            }
            if (doubleQuoted) {
                result.append(ch);
                if (ch == '"' && i + 1 < source.length() && source.charAt(i + 1) == '"') {
                    result.append(source.charAt(++i));
                } else if (ch == '"') {
                    doubleQuoted = false;
                }
                continue;
            }
            if (ch == '\'') {
                if (whitespace && result.length() > 0) result.append(' ');
                whitespace = false;
                singleQuoted = true;
                result.append(ch);
            } else if (ch == '"') {
                if (whitespace && result.length() > 0) result.append(' ');
                whitespace = false;
                doubleQuoted = true;
                result.append(ch);
            } else if (Character.isWhitespace(ch)) {
                whitespace = true;
            } else {
                if (whitespace && result.length() > 0) result.append(' ');
                whitespace = false;
                result.append(Character.toUpperCase(ch));
            }
        }
        return result.toString();
    }

    private void addBatch(List<String> batches, StringBuilder current) {
        String batch = current.toString().trim();
        if (!batch.isEmpty()) batches.add(batch);
        current.setLength(0);
    }

    private String stripTrailingOracleSlash(String source) {
        return source.replaceFirst("(?s)\\s*\\n\\s*/\\s*$", "").trim();
    }

    private boolean isUnavailableSource(String source) {
        if (source == null || source.isBlank()) return true;
        String trimmed = source.trim().toLowerCase(Locale.ROOT);
        return trimmed.startsWith("-- ddl not found")
                || trimmed.startsWith("-- failed to get ddl")
                || trimmed.startsWith("-- ddl not found for");
    }

    private RoutineSourceVO readOnlySource(String source, String reason, String dbType) {
        return RoutineSourceVO.builder()
                .source(source == null ? "" : source)
                .editable(false)
                .readOnlyReason(reason)
                .dbType(dbType)
                .build();
    }

    private SqlServerSourceRef parseSqlServerSourceRef(String databaseName, String schemaName, String objectName) {
        String catalog = blankToNull(databaseName);
        String schema = blankToNull(schemaName);
        List<String> parts = splitQualifiedIdentifier(objectName);
        String name = parts.isEmpty() ? "" : parts.get(parts.size() - 1);
        if (parts.size() >= 2) {
            schema = parts.get(parts.size() - 2);
        }
        if (parts.size() >= 3) {
            catalog = parts.get(parts.size() - 3);
        }
        return new SqlServerSourceRef(catalog, schema == null ? "dbo" : schema, name);
    }

    private List<String> splitQualifiedIdentifier(String identifier) {
        if (identifier == null || identifier.isBlank()) return List.of("");
        List<String> parts = new ArrayList<>();
        StringBuilder current = new StringBuilder();
        char quote = 0;
        for (int i = 0; i < identifier.length(); i++) {
            char ch = identifier.charAt(i);
            if (quote == 0 && (ch == '[' || ch == '"' || ch == '`')) {
                quote = ch == '[' ? ']' : ch;
                continue;
            }
            if (quote != 0 && ch == quote) {
                if (i + 1 < identifier.length() && identifier.charAt(i + 1) == quote) {
                    current.append(ch);
                    i++;
                } else {
                    quote = 0;
                }
                continue;
            }
            if (quote == 0 && ch == '.') {
                if (!current.isEmpty()) parts.add(current.toString().trim());
                current.setLength(0);
            } else {
                current.append(ch);
            }
        }
        if (!current.isEmpty()) parts.add(current.toString().trim());
        return parts;
    }

    private String stripIdentifierQuotes(String value) {
        if (value == null) return "";
        String trimmed = value.trim();
        if (trimmed.length() >= 2) {
            char first = trimmed.charAt(0);
            char last = trimmed.charAt(trimmed.length() - 1);
            if ((first == '[' && last == ']') || (first == '"' && last == '"') || (first == '`' && last == '`')) {
                trimmed = trimmed.substring(1, trimmed.length() - 1);
            }
        }
        return trimmed.replace("]]", "]").replace("\"\"", "\"").replace("``", "`");
    }

    private String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value.trim();
    }

    private int numberValue(Object value) {
        return value instanceof Number number ? number.intValue() : 0;
    }

    private record SqlServerSourceRef(String databaseName, String schemaName, String objectName) {
    }

    /**
     * 检查数据库和对象类型是否支持源码读取（只读或可编辑）
     */
    private void requireReadSupported(String dbType, String objectKind) {
        String kind = objectKind == null ? "" : objectKind.toLowerCase(Locale.ROOT);
        if ("ORACLE".equals(dbType)) {
            if (List.of("function", "procedure", "package", "package_body").contains(kind)) return;
        } else if ("SQLSERVER".equals(dbType)) {
            if (List.of("function", "procedure").contains(kind)) return;
        } else if ("MYSQL".equals(dbType) || "MARIADB".equals(dbType) || "TIDB".equals(dbType)) {
            if (List.of("function", "procedure").contains(kind)) return;
        } else if ("POSTGRESQL".equals(dbType) || "OPENGAUSS".equals(dbType)) {
            if (List.of("function", "procedure").contains(kind)) return;
        }
        throw new BusinessException("当前数据库或对象类型不支持源码查看");
    }

    /**
     * 检查数据库和对象类型是否支持源码编辑保存（写操作）
     */
    private void requireWriteSupported(String dbType, String objectKind) {
        String kind = objectKind == null ? "" : objectKind.toLowerCase(Locale.ROOT);
        if ("ORACLE".equals(dbType)) {
            if (List.of("function", "procedure", "package", "package_body").contains(kind)) return;
        } else if ("SQLSERVER".equals(dbType)) {
            if (List.of("function", "procedure").contains(kind)) return;
        }
        throw new BusinessException("当前数据库或对象类型不支持源码编辑保存");
    }

    /**
     * 获取 MySQL 系数据库的存储过程/函数源码（只读）
     */
    private RoutineSourceVO getMySqlSource(Long dataSourceId, String databaseName,
                                           String objectKind, String objectName) throws SQLException {
        JdbcTemplate jdbc = getJdbcTemplate(dataSourceId, databaseName, "MYSQL");
        String kind = objectKind == null ? "" : objectKind.toLowerCase(Locale.ROOT);
        String showSql;
        if ("procedure".equals(kind)) {
            showSql = "SHOW CREATE PROCEDURE " + quoteMySqlIdentifier(objectName);
        } else if ("function".equals(kind)) {
            showSql = "SHOW CREATE FUNCTION " + quoteMySqlIdentifier(objectName);
        } else {
            throw new BusinessException("MySQL 仅支持查看 PROCEDURE 和 FUNCTION 源码");
        }

        try {
            Map<String, Object> row = jdbc.queryForMap(showSql);
            String source = null;
            if ("procedure".equals(kind)) {
                source = (String) row.get("Create Procedure");
            } else {
                source = (String) row.get("Create Function");
            }
            if (source == null || source.isBlank()) {
                return readOnlySource("", "数据库未返回源码", "MYSQL");
            }

            // 清理 DEFINER 子句，避免用户复制到其他环境时报权限错误
            source = stripMySqlDefiner(source);

            return readOnlySource(source, "MySQL 存储过程/函数源码为只读", "MYSQL");
        } catch (Exception e) {
            throw new BusinessException("获取 MySQL 源码失败: " + e.getMessage());
        }
    }

    /** 一次取回同名的全部重载：oid、参数签名（两种写法）与完整定义。 */
    private static final String PG_ROUTINE_SQL =
            "SELECT p.oid AS oid, "
            + "pg_get_function_identity_arguments(p.oid) AS identity_args, "
            + "oidvectortypes(p.proargtypes) AS arg_types, "
            + "pg_get_functiondef(p.oid) AS source "
            + "FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace "
            + "WHERE p.proname = ? AND n.nspname = ? ORDER BY p.oid";

    /**
     * 获取 PostgreSQL 系数据库的存储过程/函数源码（只读）。
     *
     * <p>同名重载处理：传入 {@code argSignature}（或 {@code objectName} 自带 {@code fn(int, text)}
     * 形式的签名）时按参数类型精确定位；未指定且存在多个重载时返回全部定义，不再静默取第一个。
     */
    private RoutineSourceVO getPostgresSource(Long dataSourceId, String databaseName, String schemaName,
                                              String objectKind, String objectName,
                                              String argSignature) throws SQLException {
        JdbcTemplate jdbc = getJdbcTemplate(dataSourceId, databaseName, "POSTGRESQL");
        String kind = objectKind == null ? "" : objectKind.toLowerCase(Locale.ROOT);

        if (!"procedure".equals(kind) && !"function".equals(kind)) {
            throw new BusinessException("PostgreSQL 仅支持查看 PROCEDURE 和 FUNCTION 源码");
        }

        String effectiveSchema = schemaName == null || schemaName.isBlank() ? "public" : schemaName;
        // objectName 可能是 "fn(integer, text)"，拆出裸名与内嵌签名
        String bareName = stripPgArgSignature(objectName);
        String wantedSignature = argSignature != null && !argSignature.isBlank()
                ? argSignature
                : extractPgArgSignature(objectName);

        List<Map<String, Object>> rows;
        try {
            rows = jdbc.queryForList(PG_ROUTINE_SQL, bareName, effectiveSchema);
        } catch (EmptyResultDataAccessException e) {
            throw new BusinessException("未找到对象: " + effectiveSchema + "." + bareName);
        } catch (Exception e) {
            throw new BusinessException("获取 PostgreSQL 源码失败: " + e.getMessage());
        }

        if (rows == null || rows.isEmpty()) {
            throw new BusinessException("未找到对象: " + effectiveSchema + "." + bareName);
        }

        return selectPgOverload(rows, effectiveSchema, bareName, wantedSignature);
    }

    /** 从查询结果里挑出目标重载；未指定签名且存在多个重载时返回全部定义。 */
    RoutineSourceVO selectPgOverload(List<Map<String, Object>> rows, String schemaName, String routineName,
                                     String wantedSignature) {
        if (rows.size() == 1 && (wantedSignature == null || wantedSignature.isBlank())) {
            return pgSourceOf(rows.get(0), "PostgreSQL 存储过程/函数源码为只读");
        }

        if (wantedSignature != null && !wantedSignature.isBlank()) {
            String wanted = normalizePgArgSignature(wantedSignature);
            for (Map<String, Object> row : rows) {
                if (wanted.equals(normalizePgArgSignature(asString(row.get("identity_args"))))
                        || wanted.equals(normalizePgArgSignature(asString(row.get("arg_types"))))) {
                    return pgSourceOf(row, "PostgreSQL 存储过程/函数源码为只读");
                }
            }
            String available = rows.stream()
                    .map(row -> routineName + "(" + asString(row.get("identity_args")) + ")")
                    .collect(java.util.stream.Collectors.joining("; "));
            throw new BusinessException("未找到匹配签名的重载: " + routineName + "(" + wantedSignature + ")"
                    + "。可用重载: " + available);
        }

        // 多个重载且未指定签名：全部列出，避免静默取错
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < rows.size(); i++) {
            Map<String, Object> row = rows.get(i);
            if (i > 0) {
                sb.append("\n\n");
            }
            sb.append("-- ===== 重载 ").append(i + 1).append('/').append(rows.size()).append(": ")
              .append(schemaName).append('.').append(routineName)
              .append('(').append(asString(row.get("identity_args"))).append(") =====\n");
            sb.append(asString(row.get("source")));
        }
        return readOnlySource(sb.toString(),
                "PostgreSQL 存储过程/函数源码为只读；该名称存在 " + rows.size()
                        + " 个重载，已列出全部定义（可用 argSignature 参数精确指定）",
                "POSTGRESQL");
    }

    private RoutineSourceVO pgSourceOf(Map<String, Object> row, String reason) {
        String source = asString(row.get("source"));
        if (source.isBlank()) {
            return readOnlySource("", "数据库未返回源码", "POSTGRESQL");
        }
        return readOnlySource(source, reason, "POSTGRESQL");
    }

    private static String asString(Object value) {
        return value == null ? "" : value.toString();
    }

    /** {@code "fn(integer, text)"} → {@code "fn"}；无括号时原样返回。 */
    String stripPgArgSignature(String objectName) {
        if (objectName == null) {
            return "";
        }
        int idx = objectName.indexOf('(');
        return idx < 0 ? objectName.trim() : objectName.substring(0, idx).trim();
    }

    /** {@code "fn(integer, text)"} → {@code "integer, text"}；无括号时返回 null。 */
    String extractPgArgSignature(String objectName) {
        if (objectName == null) {
            return null;
        }
        int open = objectName.indexOf('(');
        int close = objectName.lastIndexOf(')');
        if (open < 0 || close < open) {
            return null;
        }
        return objectName.substring(open + 1, close).trim();
    }

    /**
     * 归一化参数类型签名，用于比较：去掉外层 {@code name(...)}、参数名与模式关键字，
     * 统一类型别名与空白。{@code "F(INT, VARCHAR)"} 与 {@code "integer, character varying"} 视为相等。
     */
    String normalizePgArgSignature(String signature) {
        if (signature == null) {
            return "";
        }
        String body = signature.trim();
        int open = body.indexOf('(');
        int close = body.lastIndexOf(')');
        // 仅当形如 name(...) 且括号收尾时剥外层；"numeric(10,2)" 括号内只有数字，是类型修饰符不能剥
        if (open >= 0 && close == body.length() - 1) {
            String inner = body.substring(open + 1, close).trim();
            if (inner.isEmpty() || !inner.matches("[\\d,\\s]+")) {
                body = inner;
            }
        }
        if (body.isEmpty()) {
            return "";
        }
        String[] parts = body.split(",");
        List<String> normalized = new java.util.ArrayList<>(parts.length);
        for (String part : parts) {
            String token = part.trim().replaceAll("\\s+", " ").toLowerCase(Locale.ROOT);
            if (token.isEmpty()) {
                continue;
            }
            // 剥离 IN / OUT / INOUT / VARIADIC 模式关键字
            for (String mode : List.of("inout ", "variadic ", "in ", "out ")) {
                if (token.startsWith(mode)) {
                    token = token.substring(mode.length()).trim();
                    break;
                }
            }
            normalized.add(canonicalPgType(token));
        }
        return String.join(",", normalized);
    }

    /** 常见类型别名归一，未收录的类型原样返回。 */
    private static String canonicalPgType(String type) {
        switch (type) {
            case "int":
            case "int4":
                return "integer";
            case "int8":
                return "bigint";
            case "int2":
                return "smallint";
            case "bool":
                return "boolean";
            case "varchar":
                return "character varying";
            case "char":
            case "bpchar":
                return "character";
            case "float4":
                return "real";
            case "float8":
            case "float":
                return "double precision";
            case "decimal":
                return "numeric";
            case "timestamptz":
                return "timestamp with time zone";
            case "timetz":
                return "time with time zone";
            default:
                return type;
        }
    }

    private String quoteMySqlIdentifier(String identifier) {
        if (identifier == null) return "``";
        return "`" + identifier.replace("`", "``") + "`";
    }

    private String resolveDbType(Long dataSourceId) {
        DataSource config = dataSourceMapper.selectById(dataSourceId);
        if (config == null) throw new BusinessException("数据源不存在");
        return config.getDbType().toUpperCase(Locale.ROOT).replaceAll("[\\s_-]+", "");
    }

    JdbcTemplate getJdbcTemplate(Long dataSourceId, String databaseName, String dbType) throws SQLException {
        DataSource config = dataSourceMapper.selectById(dataSourceId);
        if (config == null) throw new BusinessException("数据源不存在");
        DataSource copy = new DataSource();
        BeanUtils.copyProperties(config, copy);
        copy.setPassword(passwordCrypto.decryptIfPresent(config.getPassword()));
        String targetDatabase = "SQLSERVER".equals(dbType) ? databaseName : null;
        return DynamicDataSource.getJdbcTemplate(copy, targetDatabase);
    }

    /**
     * 检测 SQL Server 版本是否满足最低要求
     * @param dataSourceId 数据源 ID
     * @param databaseName 数据库名（可为 null）
     * @param minMajor 最低主版本号（如 13 代表 SQL Server 2016）
     * @param minMinor 最低次版本号
     * @param minBuild 最低构建号（如 4001 代表 SP1）
     * @param errorMessage 版本不满足时的错误提示
     */
    private void requireSqlServerVersion(Long dataSourceId, String databaseName,
                                         int minMajor, int minMinor, int minBuild, String errorMessage) {
        try {
            JdbcTemplate jdbc = getJdbcTemplate(dataSourceId, databaseName, "SQLSERVER");
            String versionString = jdbc.queryForObject(
                "SELECT CAST(SERVERPROPERTY('ProductVersion') AS NVARCHAR(128))", String.class);

            if (versionString == null || versionString.isBlank()) {
                throw new BusinessException("无法获取 SQL Server 版本信息");
            }

            if (!isSqlServerVersionAtLeast(versionString, minMajor, minMinor, minBuild)) {
                throw new BusinessException(errorMessage + "（当前版本: " + versionString + "）");
            }
        } catch (SQLException e) {
            throw new BusinessException("检测 SQL Server 版本失败: " + e.getMessage());
        } catch (NumberFormatException e) {
            throw new BusinessException("SQL Server 版本号解析失败");
        }
    }

    /**
     * 检查 SQL Server 版本是否满足最低要求
     * @param versionString 版本字符串，格式：major.minor.build[.revision]（如 13.0.4001.0）
     * @param minMajor 最低主版本号
     * @param minMinor 最低次版本号
     * @param minBuild 最低构建号
     * @return true 如果版本满足要求，false 否则
     * @throws NumberFormatException 如果版本号格式异常
     */
    boolean isSqlServerVersionAtLeast(String versionString, int minMajor, int minMinor, int minBuild) {
        if (versionString == null || versionString.isBlank()) {
            throw new IllegalArgumentException("版本字符串不能为空");
        }

        String[] parts = versionString.split("\\.");
        if (parts.length < 3) {
            throw new IllegalArgumentException("SQL Server 版本号格式异常: " + versionString);
        }

        int major = Integer.parseInt(parts[0]);
        int minor = Integer.parseInt(parts[1]);
        int build = Integer.parseInt(parts[2]);

        // 三段式版本比较
        if (major > minMajor) return true;
        if (major < minMajor) return false;
        // major 相等，比较 minor
        if (minor > minMinor) return true;
        if (minor < minMinor) return false;
        // major 和 minor 都相等，比较 build
        return build >= minBuild;
    }

    /**
     * 清理 MySQL 源码中的 DEFINER 子句
     * SHOW CREATE PROCEDURE/FUNCTION 返回的源码包含 DEFINER=`user`@`host`，
     * 用户复制到其他环境执行会报权限错误，这里将其移除。
     *
     * @param source 原始源码
     * @return 清理后的源码
     */
    String stripMySqlDefiner(String source) {
        if (source == null || source.isBlank()) {
            return source;
        }

        // 匹配 DEFINER = `user`@`host` 或 DEFINER=`user`@`host`（含可选空格）
        // 示例：DEFINER=`root`@`localhost` PROCEDURE ...
        // 清理后：PROCEDURE ...
        return source.replaceAll(
            "(?i)DEFINER\\s*=\\s*`[^`]+`@`[^`]+`\\s+",
            ""
        );
    }
}
