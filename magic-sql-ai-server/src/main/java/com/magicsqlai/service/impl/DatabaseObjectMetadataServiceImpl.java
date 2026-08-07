package com.magicsqlai.service.impl;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.DatabaseObjectMetadataService;
import com.magicsqlai.service.MetadataService;
import com.magicsqlai.utils.SqlIdentifierUtils;
import com.magicsqlai.vo.DbObjectInfoVO;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.BeanUtils;
import org.springframework.cache.annotation.Cacheable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * 强类型数据库对象枚举实现。
 * <p>
 * 设计要点：
 * <ul>
 *   <li>所有 owner / schema / 对象类型全部走 PreparedStatement 绑定参数，不做字符串拼接；
 *       仅 SQL Server 的 catalog 前缀必须拼接（catalog 不能绑定），使用
 *       {@link SqlIdentifierUtils#quoteId} 转义。</li>
 *   <li>Oracle 强制带 OWNER 过滤，不做全库 {@code ALL_OBJECTS} 扫描。</li>
 *   <li>SQL 构造与行映射抽成静态纯函数，便于在无真库环境下做单元测试。</li>
 * </ul>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class DatabaseObjectMetadataServiceImpl implements DatabaseObjectMetadataService {

    private final DataSourceMapper dataSourceMapper;
    private final DataSourcePasswordCrypto passwordCrypto;
    private final MetadataService metadataService;

    /** 归一化对象类型常量 */
    public static final String KIND_FUNCTION = "function";
    public static final String KIND_PROCEDURE = "procedure";
    public static final String KIND_PACKAGE = "package";
    public static final String KIND_PACKAGE_BODY = "package_body";

    private static final Set<String> ORACLE_FAMILY = Set.of("ORACLE", "OCEANBASEORACLE", "DM");

    /** 可枚举的程序对象类型（顺序即默认排序优先级） */
    private static final List<String> ROUTINE_KINDS =
            List.of(KIND_PROCEDURE, KIND_FUNCTION, KIND_PACKAGE, KIND_PACKAGE_BODY);

    /** SQL Server CLR 对象类型：源码不在 sys.sql_modules，不可编辑 */
    private static final Set<String> SQLSERVER_CLR_TYPES = Set.of("PC", "FS", "FT", "FA", "AF");

    /** 归一化对象类型 → Oracle ALL_OBJECTS.OBJECT_TYPE */
    private static final Map<String, String> ORACLE_TYPE_BY_KIND = Map.of(
            KIND_FUNCTION, "FUNCTION",
            KIND_PROCEDURE, "PROCEDURE",
            KIND_PACKAGE, "PACKAGE",
            KIND_PACKAGE_BODY, "PACKAGE BODY"
    );

    /** 归一化对象类型 → SQL Server sys.objects.type（含 CLR 变体） */
    private static final Map<String, List<String>> SQLSERVER_TYPES_BY_KIND = Map.of(
            KIND_FUNCTION, List.of("FN", "IF", "TF", "FS", "FT"),
            KIND_PROCEDURE, List.of("P", "PC")
    );

    @Override
    @Cacheable(value = "meta-objects",
            key = "#dataSourceId + ':' + (#databaseName ?: '') + ':' + (#schemaName ?: '') + ':' + (#objectKind ?: '')")
    public List<DbObjectInfoVO> getObjects(Long dataSourceId, String databaseName, String schemaName,
                                          String objectKind) throws SQLException {
        List<String> kinds = resolveKinds(objectKind);
        if (kinds.isEmpty()) {
            return Collections.emptyList();
        }
        String dbType = resolveDbType(dataSourceId);
        if (isOracleFamily(dbType)) {
            JdbcTemplate jdbc = getJdbcTemplate(dataSourceId);
            String owner = resolveOracleOwner(jdbc, schemaName, databaseName);
            if (owner.isEmpty()) {
                log.warn("[metadata] getObjects skipped: oracle owner unresolved dataSourceId={}", dataSourceId);
                return Collections.emptyList();
            }
            ObjectQuery query = oracleObjectQuery(owner, kinds);
            return mapOracleRows(jdbc.queryForList(query.sql(), query.args().toArray()));
        }
        if (isSqlServer(dbType)) {
            JdbcTemplate jdbc = getJdbcTemplate(dataSourceId);
            ObjectQuery query = sqlServerObjectQuery(databaseName, effectiveSqlServerSchema(schemaName), kinds);
            return mapSqlServerRows(jdbc.queryForList(query.sql(), query.args().toArray()));
        }
        return fallbackObjects(dataSourceId, databaseName, schemaName, kinds);
    }

    @Override
    @Cacheable(value = "meta-package-members",
            key = "#dataSourceId + ':' + (#databaseName ?: '') + ':' + (#schemaName ?: '') + ':' + (#packageName ?: '')")
    public List<DbObjectInfoVO> getPackageMembers(Long dataSourceId, String databaseName, String schemaName,
                                                 String packageName) throws SQLException {
        String pkg = trimToNull(packageName);
        if (pkg == null) {
            // 无 Package 过滤会退化为全库 ALL_PROCEDURES 扫描，明确拒绝
            log.warn("[metadata] getPackageMembers skipped: blank packageName dataSourceId={}", dataSourceId);
            return Collections.emptyList();
        }
        String dbType = resolveDbType(dataSourceId);
        if (!isOracleFamily(dbType)) {
            // SQL Server 等无 Package 概念，返回空而不是报错
            return Collections.emptyList();
        }
        JdbcTemplate jdbc = getJdbcTemplate(dataSourceId);
        String owner = resolveOracleOwner(jdbc, schemaName, databaseName);
        if (owner.isEmpty()) {
            log.warn("[metadata] getPackageMembers skipped: oracle owner unresolved dataSourceId={}", dataSourceId);
            return Collections.emptyList();
        }
        ObjectQuery memberQuery = oraclePackageMemberQuery(owner, pkg);
        List<Map<String, Object>> memberRows = jdbc.queryForList(memberQuery.sql(), memberQuery.args().toArray());
        ObjectQuery argQuery = oraclePackageArgumentQuery(owner, pkg);
        List<Map<String, Object>> argRows = jdbc.queryForList(argQuery.sql(), argQuery.args().toArray());
        return mergePackageMembers(owner, pkg, memberRows, argRows);
    }

    // ==================== 查询构造（纯函数，可单测） ====================

    /** 一条对象枚举查询：SQL 文本 + 绑定参数 */
    public record ObjectQuery(String sql, List<Object> args) {
    }

    /**
     * Oracle Package 成员身份查询：{@code ALL_PROCEDURES} 限定 OWNER + OBJECT_NAME。
     * <p>
     * {@code PROCEDURE_NAME IS NOT NULL} 排除代表 Package 自身的那一行，
     * 只保留包内子程序；{@code SUBPROGRAM_ID > 0} 同样排除包级伪行。
     * 排序按 SUBPROGRAM_ID，保证重载顺序稳定可复现。
     */
    public static ObjectQuery oraclePackageMemberQuery(String owner, String packageName) {
        String sql = "SELECT OBJECT_NAME AS package_name, PROCEDURE_NAME AS routine_name, OWNER, "
                + "SUBPROGRAM_ID, OVERLOAD "
                + "FROM ALL_PROCEDURES "
                + "WHERE OWNER = ? AND OBJECT_NAME = ? "
                + "AND PROCEDURE_NAME IS NOT NULL AND SUBPROGRAM_ID > 0 "
                + "ORDER BY SUBPROGRAM_ID";
        return new ObjectQuery(sql, List.of(owner, packageName));
    }

    /**
     * 该 Package 全部子程序的参数行，用于判定过程/函数并拼签名。
     * <p>
     * 一次取整包（受 OWNER + PACKAGE_NAME 双重限定）而不是每个成员查一次，
     * 避免 N+1；{@code DATA_LEVEL = 0} 只取顶层参数，不展开记录/集合的子字段。
     */
    public static ObjectQuery oraclePackageArgumentQuery(String owner, String packageName) {
        String sql = "SELECT OBJECT_NAME AS routine_name, SUBPROGRAM_ID, OVERLOAD, POSITION, SEQUENCE, "
                + "ARGUMENT_NAME, DATA_TYPE, IN_OUT "
                + "FROM ALL_ARGUMENTS "
                + "WHERE OWNER = ? AND PACKAGE_NAME = ? AND DATA_LEVEL = 0 "
                + "ORDER BY SUBPROGRAM_ID, POSITION";
        return new ObjectQuery(sql, List.of(owner, packageName));
    }

    /**
     * 合并成员行与参数行（纯函数）。
     * <p>
     * 分组键为 {@code subprogramId + '/' + overload}，不用 routineName：同名重载的
     * routineName 完全相同，只有 SUBPROGRAM_ID / OVERLOAD 能区分，按 name 分组会把
     * 两个重载的参数混成一组。
     * <p>
     * {@code POSITION = 0} 的行是函数返回值，据此判定 function / procedure；
     * 签名只用 {@code POSITION > 0} 的入参类型拼接。
     */
    public static List<DbObjectInfoVO> mergePackageMembers(String owner, String packageName,
                                                          List<Map<String, Object>> memberRows,
                                                          List<Map<String, Object>> argRows) {
        Map<String, List<Map<String, Object>>> argsByMember = new LinkedHashMap<>();
        for (Map<String, Object> raw : argRows == null ? List.<Map<String, Object>>of() : argRows) {
            Map<String, Object> row = caseInsensitive(raw);
            argsByMember.computeIfAbsent(memberKey(row.get("SUBPROGRAM_ID"), row.get("OVERLOAD")),
                    k -> new ArrayList<>()).add(row);
        }
        List<DbObjectInfoVO> result = new ArrayList<>();
        for (Map<String, Object> raw : memberRows == null ? List.<Map<String, Object>>of() : memberRows) {
            Map<String, Object> row = caseInsensitive(raw);
            Integer subprogramId = asInteger(row.get("SUBPROGRAM_ID"));
            String overload = trimToNull(asString(row.get("OVERLOAD")));
            List<Map<String, Object>> args = argsByMember.getOrDefault(memberKey(subprogramId, overload), List.of());
            boolean isFunction = args.stream().anyMatch(a -> {
                Integer position = asInteger(a.get("POSITION"));
                return position != null && position == 0;
            });
            String rowOwner = trimToNull(asString(row.get("OWNER")));
            result.add(DbObjectInfoVO.builder()
                    .name(trimToNull(asString(row.get("ROUTINE_NAME"))))
                    .objectType(isFunction ? "function" : "procedure")
                    .schemaName(rowOwner != null ? rowOwner : trimToNull(owner))
                    .packageName(trimToNull(asString(row.get("PACKAGE_NAME"))) != null
                            ? trimToNull(asString(row.get("PACKAGE_NAME"))) : trimToNull(packageName))
                    .subprogramId(subprogramId)
                    .overload(overload)
                    .signature(buildMemberSignature(isFunction, args))
                    .editable(Boolean.FALSE)
                    .build());
        }
        return result;
    }

    /**
     * 拼参数签名，如 {@code (NUMBER, VARCHAR2) RETURN NUMBER}。
     * 无入参时为 {@code ()}；类型缺失时用 {@code ?} 占位，不猜类型。
     */
    static String buildMemberSignature(boolean isFunction, List<Map<String, Object>> args) {
        List<String> inputs = new ArrayList<>();
        String returnType = null;
        for (Map<String, Object> arg : args) {
            Integer position = asInteger(arg.get("POSITION"));
            String dataType = trimToNull(asString(arg.get("DATA_TYPE")));
            if (position != null && position == 0) {
                returnType = dataType;
                continue;
            }
            inputs.add(dataType != null ? dataType : "?");
        }
        String base = "(" + String.join(", ", inputs) + ")";
        if (isFunction && returnType != null) {
            return base + " RETURN " + returnType;
        }
        return base;
    }

    /** 重载分组键：SUBPROGRAM_ID + OVERLOAD，二者共同构成包内唯一身份 */
    private static String memberKey(Object subprogramId, Object overload) {
        Integer id = asInteger(subprogramId);
        String ov = trimToNull(asString(overload));
        return (id == null ? "" : String.valueOf(id)) + "/" + (ov == null ? "" : ov);
    }

    private static Integer asInteger(Object value) {
        if (value == null) {
            return null;
        }
        if (value instanceof Number number) {
            return number.intValue();
        }
        try {
            return Integer.valueOf(String.valueOf(value).trim());
        } catch (NumberFormatException e) {
            return null;
        }
    }

    /**
     * Oracle / DM：{@code ALL_OBJECTS} 枚举，OWNER 与 OBJECT_TYPE 全部绑定参数。
     * {@code PACKAGE BODY} 在 SQL 里就归一化为 {@code PACKAGE_BODY}，避免前端再猜。
     */
    public static ObjectQuery oracleObjectQuery(String owner, List<String> kinds) {
        List<Object> args = new ArrayList<>();
        args.add(owner);
        StringBuilder placeholders = new StringBuilder();
        for (String kind : kinds) {
            String oracleType = ORACLE_TYPE_BY_KIND.get(kind);
            if (oracleType == null) {
                continue;
            }
            if (placeholders.length() > 0) {
                placeholders.append(", ");
            }
            placeholders.append('?');
            args.add(oracleType);
        }
        String sql = "SELECT OBJECT_NAME, OBJECT_TYPE, OWNER, STATUS, CREATED, LAST_DDL_TIME "
                + "FROM ALL_OBJECTS "
                + "WHERE OWNER = ? AND OBJECT_TYPE IN (" + placeholders + ") "
                + "ORDER BY CASE OBJECT_TYPE "
                + "WHEN 'PROCEDURE' THEN 0 WHEN 'FUNCTION' THEN 1 "
                + "WHEN 'PACKAGE' THEN 2 WHEN 'PACKAGE BODY' THEN 3 ELSE 9 END, OBJECT_NAME";
        return new ObjectQuery(sql, args);
    }

    /**
     * SQL Server：{@code sys.objects} + {@code sys.schemas}，注释取 {@code MS_Description}。
     * 函数覆盖 FN/IF/TF/FS/FT，过程覆盖 P/PC（CLR 对象不再漏枚举）。
     */
    public static ObjectQuery sqlServerObjectQuery(String databaseName, String schemaName, List<String> kinds) {
        String catalog = sqlServerCatalogPrefix(databaseName);
        List<Object> args = new ArrayList<>();
        StringBuilder placeholders = new StringBuilder();
        for (String type : sqlServerTypes(kinds)) {
            if (placeholders.length() > 0) {
                placeholders.append(", ");
            }
            placeholders.append('?');
            args.add(type);
        }
        args.add(schemaName);
        String sql = "SELECT o.name AS object_name, o.type AS object_type, s.name AS schema_name, "
                + "o.create_date AS created_at, o.modify_date AS updated_at, p.value AS object_comment "
                + "FROM " + catalog + "sys.objects o "
                + "JOIN " + catalog + "sys.schemas s ON o.schema_id = s.schema_id "
                + "OUTER APPLY (SELECT TOP 1 CAST(ep.value AS NVARCHAR(MAX)) AS value "
                + "FROM " + catalog + "sys.extended_properties ep "
                + "WHERE ep.class = 1 AND ep.major_id = o.object_id AND ep.minor_id = 0 "
                + "AND ep.name = 'MS_Description') p "
                + "WHERE o.type IN (" + placeholders + ") AND s.name = ? "
                + "ORDER BY CASE WHEN o.type IN ('P', 'PC') THEN 1 ELSE 2 END, o.name";
        return new ObjectQuery(sql, args);
    }

    /** 展开归一化类型为 SQL Server 原生类型清单（保持稳定顺序） */
    public static List<String> sqlServerTypes(List<String> kinds) {
        List<String> types = new ArrayList<>();
        for (String kind : kinds) {
            for (String type : SQLSERVER_TYPES_BY_KIND.getOrDefault(kind, List.of())) {
                if (!types.contains(type)) {
                    types.add(type);
                }
            }
        }
        return types;
    }

    /**
     * 解析请求的对象类型过滤条件。空值表示全部程序对象；
     * Oracle 特有的 package / package_body 由各方言自行忽略。
     */
    public static List<String> resolveKinds(String objectKind) {
        if (objectKind == null || objectKind.isBlank() || "all".equalsIgnoreCase(objectKind.trim())) {
            return ROUTINE_KINDS;
        }
        String normalized = normalizeKind(objectKind);
        return ROUTINE_KINDS.contains(normalized) ? List.of(normalized) : List.of();
    }

    /** 归一化外部传入的类型字面量：{@code PACKAGE BODY} / {@code package-body} → {@code package_body} */
    public static String normalizeKind(String raw) {
        if (raw == null) {
            return "";
        }
        return raw.trim().toLowerCase(Locale.ROOT).replace(' ', '_').replace('-', '_');
    }

    // ==================== 行映射（纯函数，可单测） ====================

    public static List<DbObjectInfoVO> mapOracleRows(List<Map<String, Object>> rows) {
        List<DbObjectInfoVO> result = new ArrayList<>();
        if (rows == null) {
            return result;
        }
        for (Map<String, Object> row : rows) {
            Map<String, Object> r = caseInsensitive(row);
            String rawType = asString(r.get("OBJECT_TYPE"));
            result.add(DbObjectInfoVO.builder()
                    .name(asString(r.get("OBJECT_NAME")))
                    .objectType(normalizeKind(rawType))
                    .schemaName(asString(r.get("OWNER")))
                    .valid(oracleValid(asString(r.get("STATUS"))))
                    .signature(rawType)
                    .comment(null)
                    .createdAt(toIso(r.get("CREATED")))
                    .updatedAt(toIso(r.get("LAST_DDL_TIME")))
                    .editable(Boolean.TRUE)
                    .build());
        }
        return result;
    }

    public static List<DbObjectInfoVO> mapSqlServerRows(List<Map<String, Object>> rows) {
        List<DbObjectInfoVO> result = new ArrayList<>();
        if (rows == null) {
            return result;
        }
        for (Map<String, Object> row : rows) {
            Map<String, Object> r = caseInsensitive(row);
            String rawType = trimToNull(asString(r.get("OBJECT_TYPE")));
            result.add(DbObjectInfoVO.builder()
                    .name(asString(r.get("OBJECT_NAME")))
                    .objectType(sqlServerKind(rawType))
                    .schemaName(asString(r.get("SCHEMA_NAME")))
                    .valid(null)
                    .signature(rawType)
                    .comment(trimToNull(asString(r.get("OBJECT_COMMENT"))))
                    .createdAt(toIso(r.get("CREATED_AT")))
                    .updatedAt(toIso(r.get("UPDATED_AT")))
                    .editable(sqlServerEditable(rawType))
                    .build());
        }
        return result;
    }

    /** SQL Server 原生类型 → 归一化类型 */
    public static String sqlServerKind(String rawType) {
        if (rawType == null) {
            return null;
        }
        return switch (rawType.trim().toUpperCase(Locale.ROOT)) {
            case "P", "PC" -> KIND_PROCEDURE;
            case "FN", "IF", "TF", "FS", "FT" -> KIND_FUNCTION;
            default -> null;
        };
    }

    /** CLR 对象源码不可通过 sys.sql_modules 编辑；其余 T-SQL 对象可编辑 */
    public static Boolean sqlServerEditable(String rawType) {
        if (rawType == null) {
            return null;
        }
        return !SQLSERVER_CLR_TYPES.contains(rawType.trim().toUpperCase(Locale.ROOT));
    }

    /**
     * Oracle STATUS → valid。
     * {@code VALID}→true，{@code INVALID}→false，其余（含空）→ null（未知，不猜 true）。
     */
    public static Boolean oracleValid(String status) {
        if (status == null) {
            return null;
        }
        String s = status.trim().toUpperCase(Locale.ROOT);
        if ("VALID".equals(s)) {
            return Boolean.TRUE;
        }
        if ("INVALID".equals(s)) {
            return Boolean.FALSE;
        }
        return null;
    }

    /** 时间列 → ISO-8601 字符串；不可识别类型返回 null，不做 toString 兜底 */
    public static String toIso(Object value) {
        if (value == null) {
            return null;
        }
        if (value instanceof Timestamp ts) {
            return ts.toLocalDateTime().toString();
        }
        if (value instanceof LocalDateTime ldt) {
            return ldt.toString();
        }
        if (value instanceof LocalDate ld) {
            return ld.atStartOfDay().toString();
        }
        if (value instanceof java.sql.Date d) {
            return d.toLocalDate().atStartOfDay().toString();
        }
        if (value instanceof java.util.Date d) {
            return new Timestamp(d.getTime()).toLocalDateTime().toString();
        }
        return null;
    }

    static String sqlServerCatalogPrefix(String databaseName) {
        if (databaseName == null || databaseName.isBlank()) {
            return "";
        }
        return SqlIdentifierUtils.quoteId(databaseName, "SQLSERVER") + ".";
    }

    static String effectiveSqlServerSchema(String schemaName) {
        return schemaName != null && !schemaName.isBlank() ? schemaName : "dbo";
    }

    private static Map<String, Object> caseInsensitive(Map<String, Object> row) {
        Map<String, Object> normalized = new LinkedHashMap<>();
        row.forEach((k, v) -> normalized.put(k == null ? "" : k.toUpperCase(Locale.ROOT), v));
        return normalized;
    }

    private static String asString(Object value) {
        return value == null ? null : String.valueOf(value);
    }

    private static String trimToNull(String value) {
        if (value == null) {
            return null;
        }
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    // ==================== 连接与兜底 ====================

    /**
     * 非 Oracle / 非 SQL Server 方言：复用旧的 {@code List<String>} 元数据，
     * 包装为强类型结果，保证 {@code /metadata/objects} 对所有方言可用。
     */
    private List<DbObjectInfoVO> fallbackObjects(Long dataSourceId, String databaseName, String schemaName,
                                                 List<String> kinds) throws SQLException {
        List<DbObjectInfoVO> result = new ArrayList<>();
        if (kinds.contains(KIND_PROCEDURE)) {
            for (String name : safeNames(metadataService.getProcedures(dataSourceId, databaseName, schemaName))) {
                result.add(simple(name, KIND_PROCEDURE, schemaName));
            }
        }
        if (kinds.contains(KIND_FUNCTION)) {
            for (String name : safeNames(metadataService.getFunctions(dataSourceId, databaseName, schemaName))) {
                result.add(simple(name, KIND_FUNCTION, schemaName));
            }
        }
        return result;
    }

    private static List<String> safeNames(List<String> names) {
        return names == null ? List.of() : names;
    }

    private static DbObjectInfoVO simple(String name, String objectType, String schemaName) {
        return DbObjectInfoVO.builder()
                .name(name)
                .objectType(objectType)
                .schemaName(schemaName)
                .build();
    }

    /** Oracle owner 解析：schemaName 优先 → databaseName → 当前登录用户 */
    private String resolveOracleOwner(JdbcTemplate jdbc, String schemaName, String databaseName) {
        String owner = schemaName;
        if (owner == null || owner.isBlank()) {
            owner = databaseName;
        }
        if (owner == null || owner.isBlank()) {
            try {
                owner = jdbc.queryForObject("SELECT USER FROM DUAL", String.class);
            } catch (Exception e) {
                log.warn("[metadata] resolve oracle owner failed: {}", e.getMessage());
            }
        }
        return owner == null ? "" : owner.toUpperCase(Locale.ROOT);
    }

    static boolean isOracleFamily(String dbType) {
        return dbType != null && ORACLE_FAMILY.contains(dbType.toUpperCase(Locale.ROOT).replace("_", ""));
    }

    static boolean isSqlServer(String dbType) {
        return dbType != null && "SQLSERVER".equals(dbType.toUpperCase(Locale.ROOT).replace("_", ""));
    }

    private String resolveDbType(Long dataSourceId) {
        DataSource config = dataSourceMapper.selectById(dataSourceId);
        if (config == null) {
            throw new BusinessException("数据源不存在");
        }
        return config.getDbType() == null ? "" : config.getDbType().toUpperCase(Locale.ROOT);
    }

    private JdbcTemplate getJdbcTemplate(Long dataSourceId) {
        DataSource config = dataSourceMapper.selectById(dataSourceId);
        if (config == null) {
            throw new BusinessException("数据源不存在");
        }
        DataSource copy = new DataSource();
        BeanUtils.copyProperties(config, copy);
        copy.setPassword(passwordCrypto.decryptIfPresent(config.getPassword()));
        try {
            return DynamicDataSource.getJdbcTemplate(copy);
        } catch (SQLException e) {
            throw new BusinessException("获取连接失败: " + e.getMessage());
        }
    }
}
