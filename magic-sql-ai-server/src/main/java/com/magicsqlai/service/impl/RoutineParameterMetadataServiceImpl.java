package com.magicsqlai.service.impl;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.RoutineParameterMetadataService;
import com.magicsqlai.utils.SqlIdentifierUtils;
import com.magicsqlai.vo.RoutineParameterVO;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.BeanUtils;
import org.springframework.cache.annotation.Cacheable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.sql.SQLException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * 过程 / 函数参数元数据实现。
 * <p>
 * 设计要点：
 * <ul>
 *   <li>owner / 对象名 / package 名全部走 PreparedStatement 绑定参数，不做字符串拼接；
 *       仅 SQL Server catalog 前缀必须拼接（catalog 不能绑定），走
 *       {@link SqlIdentifierUtils#quoteId} 转义。</li>
 *   <li>Oracle 强制带 OWNER 过滤，不做无 owner 的 {@code ALL_ARGUMENTS} 全库扫描。</li>
 *   <li>SQL 构造与行映射为静态纯函数，可在无真库环境下单测。</li>
 *   <li>诚实降级：SQL Server 普通过程默认值不可知 → {@code UNKNOWN}；
 *       {@code is_output=1} → {@code INOUT}，不当纯 OUT。</li>
 * </ul>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class RoutineParameterMetadataServiceImpl implements RoutineParameterMetadataService {

    private final DataSourceMapper dataSourceMapper;
    private final DataSourcePasswordCrypto passwordCrypto;

    /** 参数方向常量 */
    public static final String MODE_IN = "IN";
    public static final String MODE_OUT = "OUT";
    public static final String MODE_INOUT = "INOUT";
    public static final String MODE_RETURN = "RETURN";
    public static final String MODE_UNKNOWN = "UNKNOWN";

    /** 默认值已知程度常量 */
    public static final String DEFAULT_YES = "YES";
    public static final String DEFAULT_NO = "NO";
    public static final String DEFAULT_UNKNOWN = "UNKNOWN";

    /** Oracle 函数返回值的固定展示名（数据库不给参数名） */
    public static final String RETURN_LABEL = "RETURN_VALUE";

    private static final Set<String> ORACLE_FAMILY = Set.of("ORACLE", "OCEANBASEORACLE", "DM");

    @Override
    public List<RoutineParameterVO> getRoutineParameters(Long dataSourceId, String databaseName, String schemaName,
                                                         String routineName, String packageName) throws SQLException {
        return getRoutineParameters(dataSourceId, databaseName, schemaName, routineName, packageName, null, null);
    }

    @Override
    @Cacheable(value = "meta-routine-parameters",
            key = "#dataSourceId + ':' + (#databaseName ?: '') + ':' + (#schemaName ?: '') + ':' "
                    + "+ (#routineName ?: '') + ':' + (#packageName ?: '') + ':' "
                    + "+ (#subprogramId ?: '') + ':' + (#overload ?: '')")
    public List<RoutineParameterVO> getRoutineParameters(Long dataSourceId, String databaseName, String schemaName,
                                                         String routineName, String packageName,
                                                         Integer subprogramId, String overload) throws SQLException {
        if (routineName == null || routineName.isBlank()) {
            return Collections.emptyList();
        }
        String dbType = resolveDbType(dataSourceId);
        if (isOracleFamily(dbType)) {
            JdbcTemplate jdbc = getJdbcTemplate(dataSourceId);
            String owner = resolveOracleOwner(jdbc, schemaName, databaseName);
            if (owner.isEmpty()) {
                log.warn("[metadata] getRoutineParameters skipped: oracle owner unresolved dataSourceId={}", dataSourceId);
                return Collections.emptyList();
            }
            ParameterQuery query = oracleParameterQuery(owner, routineName, packageName, subprogramId, overload);
            return mapOracleRows(jdbc.queryForList(query.sql(), query.args().toArray()));
        }
        if (isSqlServer(dbType)) {
            JdbcTemplate jdbc = getJdbcTemplate(dataSourceId);
            ParameterQuery query = sqlServerParameterQuery(databaseName, effectiveSqlServerSchema(schemaName), routineName);
            return mapSqlServerRows(jdbc.queryForList(query.sql(), query.args().toArray()));
        }
        // 其他方言 P0-C 不提供参数元数据：返回空列表，让前端降级为手工 SQL 模板
        return Collections.emptyList();
    }

    // ==================== 查询构造（纯函数，可单测） ====================

    /** 一条参数查询：SQL 文本 + 绑定参数 */
    public record ParameterQuery(String sql, List<Object> args) {
    }

    /**
     * Oracle / DM：{@code ALL_ARGUMENTS}，OWNER / OBJECT_NAME / PACKAGE_NAME 全部绑定。
     * {@code packageName} 为空时用 {@code PACKAGE_NAME IS NULL} 精确匹配独立过程，
     * 避免把同名 Package 成员混进来。
     */
    public static ParameterQuery oracleParameterQuery(String owner, String routineName, String packageName) {
        return oracleParameterQuery(owner, routineName, packageName, null, null);
    }

    /**
     * Oracle Package 成员重载精确定位：Package 节点提供 subprogramId，overload 可能为空。
     * 独立对象维持旧行为；Package 成员若缺 subprogramId 则返回可识别的空查询，绝不混合重载参数。
     */
    public static ParameterQuery oracleParameterQuery(String owner, String routineName, String packageName,
                                                      Integer subprogramId, String overload) {
        List<Object> args = new ArrayList<>();
        args.add(owner);
        args.add(routineName);
        StringBuilder filters = new StringBuilder();
        if (packageName == null || packageName.isBlank()) {
            filters.append("AND PACKAGE_NAME IS NULL ");
        } else {
            filters.append("AND PACKAGE_NAME = ? ");
            args.add(packageName);
            if (subprogramId == null) {
                // 缺失重载身份时不能按 package + name 返回多组混合参数。
                filters.append("AND 1 = 0 ");
            } else {
                filters.append("AND SUBPROGRAM_ID = ? ");
                args.add(subprogramId);
                if (overload == null || overload.isBlank()) {
                    filters.append("AND OVERLOAD IS NULL ");
                } else {
                    filters.append("AND OVERLOAD = ? ");
                    args.add(overload);
                }
            }
        }
        String sql = "SELECT ARGUMENT_NAME, DATA_TYPE, IN_OUT, POSITION, SEQUENCE, DEFAULTED, OVERLOAD, "
                + "SUBPROGRAM_ID, TYPE_OWNER, TYPE_NAME, TYPE_SUBNAME "
                + "FROM ALL_ARGUMENTS "
                + "WHERE OWNER = ? AND OBJECT_NAME = ? "
                + filters
                + "ORDER BY SEQUENCE";
        return new ParameterQuery(sql, args);
    }

    /**
     * SQL Server：{@code sys.parameters} + {@code sys.objects} + {@code sys.schemas}。
     * {@code parameter_id > 0} 排除函数返回值行；schema 与对象名绑定参数。
     */
    public static ParameterQuery sqlServerParameterQuery(String databaseName, String schemaName, String routineName) {
        String catalog = sqlServerCatalogPrefix(databaseName);
        String sql = "SELECT p.name AS parameter_name, TYPE_NAME(p.user_type_id) AS data_type, "
                + "p.max_length, p.precision, p.scale, p.is_output, p.parameter_id, p.has_default_value, p.default_value "
                + "FROM " + catalog + "sys.parameters p "
                + "JOIN " + catalog + "sys.objects o ON o.object_id = p.object_id "
                + "JOIN " + catalog + "sys.schemas s ON s.schema_id = o.schema_id "
                + "WHERE o.type IN ('P', 'PC', 'FN', 'IF', 'TF', 'FS', 'FT') "
                + "AND s.name = ? AND o.name = ? AND p.parameter_id > 0 "
                + "ORDER BY p.parameter_id";
        return new ParameterQuery(sql, List.of(schemaName, routineName));
    }

    // ==================== 行映射（纯函数，可单测） ====================

    public static List<RoutineParameterVO> mapOracleRows(List<Map<String, Object>> rows) {
        List<RoutineParameterVO> result = new ArrayList<>();
        if (rows == null) {
            return result;
        }
        for (Map<String, Object> row : rows) {
            Map<String, Object> r = caseInsensitive(row);
            Integer position = asInt(r.get("POSITION"));
            boolean isReturn = position != null && position == 0;
            String rawName = trimToNull(asString(r.get("ARGUMENT_NAME")));
            result.add(RoutineParameterVO.builder()
                    .name(oracleParameterName(rawName, position, isReturn))
                    .dataType(oracleDataType(
                            trimToNull(asString(r.get("DATA_TYPE"))),
                            trimToNull(asString(r.get("TYPE_OWNER"))),
                            trimToNull(asString(r.get("TYPE_NAME"))),
                            trimToNull(asString(r.get("TYPE_SUBNAME")))))
                    .mode(isReturn ? MODE_RETURN : oracleMode(asString(r.get("IN_OUT"))))
                    .ordinal(position)
                    .defaultKnowledge(oracleDefaultKnowledge(asString(r.get("DEFAULTED"))))
                    .defaultValue(null)
                    .packageName(null)
                    .overload(trimToNull(asString(r.get("OVERLOAD"))))
                    .subprogramId(asInt(r.get("SUBPROGRAM_ID")))
                    .build());
        }
        return result;
    }

    public static List<RoutineParameterVO> mapSqlServerRows(List<Map<String, Object>> rows) {
        List<RoutineParameterVO> result = new ArrayList<>();
        if (rows == null) {
            return result;
        }
        for (Map<String, Object> row : rows) {
            Map<String, Object> r = caseInsensitive(row);
            Integer ordinal = asInt(r.get("PARAMETER_ID"));
            String rawName = trimToNull(asString(r.get("PARAMETER_NAME")));
            boolean hasDefault = asBool(r.get("HAS_DEFAULT_VALUE"));
            result.add(RoutineParameterVO.builder()
                    .name(rawName != null ? rawName : fallbackName(ordinal))
                    .dataType(trimToNull(asString(r.get("DATA_TYPE"))))
                    .mode(sqlServerMode(r.get("IS_OUTPUT")))
                    // 普通 T-SQL 过程 has_default_value 恒为 0，无法区分「没有默认值」与「驱动不知道」
                    .defaultKnowledge(hasDefault ? DEFAULT_YES : DEFAULT_UNKNOWN)
                    .defaultValue(hasDefault ? asString(r.get("DEFAULT_VALUE")) : null)
                    .ordinal(ordinal)
                    .packageName(null)
                    .overload(null)
                    .subprogramId(null)
                    .maxLength(asInt(r.get("MAX_LENGTH")))
                    .precision(asInt(r.get("PRECISION")))
                    .scale(asInt(r.get("SCALE")))
                    .build());
        }
        return result;
    }

    /**
     * Oracle 参数名降级：RETURN 行用固定 label，普通参数用 {@code arg<position>}。
     * 不返回 null，避免前端表单出现空标签。
     */
    public static String oracleParameterName(String rawName, Integer position, boolean isReturn) {
        if (rawName != null) {
            return rawName;
        }
        return isReturn ? RETURN_LABEL : fallbackName(position);
    }

    static String fallbackName(Integer ordinal) {
        return "arg" + (ordinal == null ? 0 : ordinal);
    }

    /**
     * Oracle {@code DATA_TYPE} 为空（对象类型 / 集合类型）时，
     * 组合 {@code TYPE_OWNER.TYPE_NAME.TYPE_SUBNAME} 作为展示类型。
     */
    public static String oracleDataType(String dataType, String typeOwner, String typeName, String typeSubname) {
        if (dataType != null) {
            return dataType;
        }
        List<String> parts = new ArrayList<>();
        if (typeOwner != null) {
            parts.add(typeOwner);
        }
        if (typeName != null) {
            parts.add(typeName);
        }
        if (typeSubname != null) {
            parts.add(typeSubname);
        }
        return parts.isEmpty() ? null : String.join(".", parts);
    }

    /** Oracle {@code IN_OUT} → mode；不可识别为 UNKNOWN，不猜 IN */
    public static String oracleMode(String inOut) {
        if (inOut == null) {
            return MODE_UNKNOWN;
        }
        return switch (inOut.trim().toUpperCase(Locale.ROOT).replace(" ", "")) {
            case "IN" -> MODE_IN;
            case "OUT" -> MODE_OUT;
            case "IN/OUT", "INOUT" -> MODE_INOUT;
            default -> MODE_UNKNOWN;
        };
    }

    /** Oracle {@code DEFAULTED} → 默认值已知程度；Y=YES，N=NO，其余 UNKNOWN */
    public static String oracleDefaultKnowledge(String defaulted) {
        if (defaulted == null) {
            return DEFAULT_UNKNOWN;
        }
        return switch (defaulted.trim().toUpperCase(Locale.ROOT)) {
            case "Y", "YES" -> DEFAULT_YES;
            case "N", "NO" -> DEFAULT_NO;
            default -> DEFAULT_UNKNOWN;
        };
    }

    /**
     * SQL Server {@code is_output} → mode。
     * 1 → INOUT（T-SQL OUTPUT 参数同时可传入），0 → IN，null → UNKNOWN。
     */
    public static String sqlServerMode(Object isOutput) {
        if (isOutput == null) {
            return MODE_UNKNOWN;
        }
        return asBool(isOutput) ? MODE_INOUT : MODE_IN;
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

    private static Integer asInt(Object value) {
        if (value == null) {
            return null;
        }
        if (value instanceof Number n) {
            return n.intValue();
        }
        try {
            return Integer.valueOf(String.valueOf(value).trim());
        } catch (NumberFormatException e) {
            return null;
        }
    }

    private static boolean asBool(Object value) {
        if (value == null) {
            return false;
        }
        if (value instanceof Boolean b) {
            return b;
        }
        if (value instanceof Number n) {
            return n.intValue() != 0;
        }
        String s = String.valueOf(value).trim();
        return "1".equals(s) || "true".equalsIgnoreCase(s) || "Y".equalsIgnoreCase(s);
    }

    // ==================== 连接 ====================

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
