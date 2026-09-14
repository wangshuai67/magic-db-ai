package com.magicsqlai.service;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.dto.ColumnTypeDTO;
import com.magicsqlai.dto.ResultFilterRuleDTO;
import com.magicsqlai.dto.ResultQueryDTO;
import com.magicsqlai.dto.ResultSortRuleDTO;
import com.magicsqlai.utils.SqlIdentifierUtils;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.sql.Types;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.time.OffsetTime;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * 把工作台的结构化筛选/排序编译为只含占位符的 SQL。
 *
 * <p>列只能来自初始结果集的白名单，值只进入参数列表。对无法安全包裹的 SQL 返回明确的
 * capability 结果，不静默退回当前页筛选。
 */
@Component
public class ResultQueryCompiler {

    private static final String ALIAS = "magic_result";
    private static final Set<String> PAGINATION_TOKENS = Set.of("LIMIT", "OFFSET", "FETCH", "TOP");

    public CompileResult compile(ResultQueryDTO dto, String dbType, boolean countOnly) {
        String baseSql = cleanSql(dto.getBaseSql());
        String unsupported = unsupportedReason(baseSql, dbType);
        if (unsupported != null) {
            return CompileResult.unsupported(baseSql, unsupported);
        }

        Set<String> allowedColumns = new LinkedHashSet<>();
        for (String column : dto.getColumns()) {
            if (column != null && !column.isBlank()) allowedColumns.add(column);
        }
        if (allowedColumns.isEmpty()) {
            throw new BusinessException("结果列不能为空");
        }

        List<BoundParameter> filterParameters = new ArrayList<>();
        String alias = SqlIdentifierUtils.quoteId(ALIAS, dbType, false);
        String derived = "SELECT * FROM (\n" + baseSql + "\n) " + alias;
        String where = compileWhere(dto.getFilters(), allowedColumns, dto.getColumnTypes(), dbType, alias, filterParameters);
        String filteredSql = where.isEmpty() ? derived : derived + "\nWHERE " + where;
        String orderBy = compileOrderBy(dto.getSorts(), allowedColumns, dbType, alias);
        String sortedSql = orderBy.isEmpty() ? filteredSql : filteredSql + "\nORDER BY " + orderBy;

        if (countOnly) {
            String countSql = "SELECT COUNT(*) FROM (\n" + filteredSql + "\n) magic_count";
            return CompileResult.supported(baseSql, filteredSql, sortedSql, countSql,
                    countSql, filterParameters);
        }

        int offset = Math.max(dto.getOffset() == null ? 0 : dto.getOffset(), 0);
        int limit = dto.getLimit() == null || dto.getLimit() <= 0 ? 100 : dto.getLimit();
        List<BoundParameter> pageParameters = new ArrayList<>(filterParameters);
        String upperDb = normalizeDbType(dbType);
        String pageSql;
        if (isRownumDialect(upperDb)) {
            String pageAlias = SqlIdentifierUtils.quoteId("magic_page", dbType, false);
            String projection = allowedColumns.stream()
                    .map(column -> pageAlias + "." + SqlIdentifierUtils.quoteId(column, dbType, false))
                    .collect(java.util.stream.Collectors.joining(", "));
            if (offset == 0) {
                pageSql = "SELECT " + projection + " FROM (\n" + sortedSql + "\n) " + pageAlias
                        + "\nWHERE ROWNUM <= ?";
                pageParameters.add(BoundParameter.untyped(limit));
            } else {
                String innerAlias = SqlIdentifierUtils.quoteId("magic_page_inner", dbType, false);
                String rowAlias = SqlIdentifierUtils.quoteId("magic_page_rn", dbType, false);
                pageSql = "SELECT " + projection + " FROM (\nSELECT " + innerAlias + ".*, ROWNUM " + rowAlias
                        + " FROM (\n" + sortedSql + "\n) " + innerAlias
                        + "\nWHERE ROWNUM <= ?\n) " + pageAlias
                        + "\nWHERE " + pageAlias + "." + rowAlias + " > ?";
                pageParameters.add(BoundParameter.untyped((long) offset + limit));
                pageParameters.add(BoundParameter.untyped(offset));
            }
        } else if ("QUESTDB".equals(upperDb)) {
            // QuestDB LIMIT m,n returns (m,n], so n is the absolute upper bound.
            pageSql = sortedSql + "\nLIMIT ?,?";
            pageParameters.add(BoundParameter.untyped(offset));
            pageParameters.add(BoundParameter.untyped((long) offset + limit));
        } else if ("MANTICORE".equals(upperDb)) {
            pageSql = sortedSql + "\nLIMIT ?, ?";
            pageParameters.add(BoundParameter.untyped(offset));
            pageParameters.add(BoundParameter.untyped(limit));
        } else if ("SPARK".equals(upperDb)) {
            pageSql = sortedSql + "\nLIMIT ? OFFSET ?";
            pageParameters.add(BoundParameter.untyped(limit));
            pageParameters.add(BoundParameter.untyped(offset));
        } else if ("TRINO".equals(upperDb)) {
            pageSql = sortedSql + "\nOFFSET ? ROWS LIMIT ?";
            pageParameters.add(BoundParameter.untyped(offset));
            pageParameters.add(BoundParameter.untyped(limit));
        } else if (isOffsetFetchDialect(upperDb)) {
            String pageBase = sortedSql;
            if (upperDb.contains("SQLSERVER") && orderBy.isEmpty()) {
                pageBase += "\nORDER BY (SELECT 0)";
            }
            pageSql = pageBase + "\nOFFSET ? ROWS FETCH NEXT ? ROWS ONLY";
            pageParameters.add(BoundParameter.untyped(offset));
            pageParameters.add(BoundParameter.untyped(limit));
        } else {
            pageSql = sortedSql + "\nLIMIT ? OFFSET ?";
            pageParameters.add(BoundParameter.untyped(limit));
            pageParameters.add(BoundParameter.untyped(offset));
        }
        return CompileResult.supported(baseSql, filteredSql, sortedSql, pageSql,
                pageSql, pageParameters);
    }

    private static String compileWhere(
            List<ResultFilterRuleDTO> filters,
            Set<String> allowedColumns,
            Map<String, ColumnTypeDTO> columnTypes,
            String dbType,
            String alias,
            List<BoundParameter> parameters) {
        if (filters == null || filters.isEmpty()) return "";
        List<String> clauses = new ArrayList<>();
        for (ResultFilterRuleDTO rule : filters) {
            if (rule == null) continue;
            String column = requireColumn(rule.getColumn(), allowedColumns);
            ColumnTypeDTO columnType = columnTypes == null ? null : columnTypes.get(column);
            String ref = alias + "." + SqlIdentifierUtils.quoteId(column, dbType, false);
            String operator = normalizeOperator(rule.getOperator());
            String expression;
            switch (operator) {
                case "EQ" -> expression = bindOne(ref + " = ?", column, rule.getValue(), columnType, parameters);
                case "NE" -> expression = bindOne(ref + " <> ?", column, rule.getValue(), columnType, parameters);
                case "GT" -> expression = bindOne(ref + " > ?", column, rule.getValue(), columnType, parameters);
                case "GTE" -> expression = bindOne(ref + " >= ?", column, rule.getValue(), columnType, parameters);
                case "LT" -> expression = bindOne(ref + " < ?", column, rule.getValue(), columnType, parameters);
                case "LTE" -> expression = bindOne(ref + " <= ?", column, rule.getValue(), columnType, parameters);
                case "CONTAINS" -> expression = bindOne(ref + " LIKE ? ESCAPE '!'", column,
                        "%" + escapeLike(rule.getValue()) + "%", columnType, parameters);
                case "STARTS_WITH" -> expression = bindOne(ref + " LIKE ? ESCAPE '!'", column,
                        escapeLike(rule.getValue()) + "%", columnType, parameters);
                case "ENDS_WITH" -> expression = bindOne(ref + " LIKE ? ESCAPE '!'", column,
                        "%" + escapeLike(rule.getValue()), columnType, parameters);
                case "BETWEEN" -> {
                    requireValue(rule.getValue(), operator);
                    requireValue(rule.getEndValue(), operator);
                    parameters.add(toBoundParameter(column, rule.getValue(), columnType));
                    parameters.add(toBoundParameter(column, rule.getEndValue(), columnType));
                    expression = ref + " BETWEEN ? AND ?";
                }
                case "IN" -> {
                    List<Object> values = rule.getValues();
                    if (values == null || values.isEmpty()) {
                        throw new BusinessException("IN 筛选至少需要一个值");
                    }
                    for (Object value : values) {
                        requireValue(value, operator);
                        parameters.add(toBoundParameter(column, value, columnType));
                    }
                    expression = ref + " IN (" + String.join(", ", java.util.Collections.nCopies(values.size(), "?")) + ")";
                }
                case "IS_NULL" -> expression = ref + " IS NULL";
                case "IS_NOT_NULL" -> expression = ref + " IS NOT NULL";
                default -> throw new BusinessException("不支持的筛选操作符: " + operator);
            }
            String conjunction = clauses.isEmpty() ? "" : normalizeConjunction(rule.getConjunction()) + " ";
            clauses.add(conjunction + "(" + expression + ")");
        }
        return String.join(" ", clauses);
    }

    private static String compileOrderBy(
            List<ResultSortRuleDTO> sorts,
            Set<String> allowedColumns,
            String dbType,
            String alias) {
        if (sorts == null || sorts.isEmpty()) return "";
        List<String> clauses = new ArrayList<>();
        for (ResultSortRuleDTO sort : sorts) {
            if (sort == null) continue;
            String column = requireColumn(sort.getColumn(), allowedColumns);
            String direction = "DESC".equalsIgnoreCase(sort.getDirection()) ? "DESC" : "ASC";
            clauses.add(alias + "." + SqlIdentifierUtils.quoteId(column, dbType, false) + " " + direction);
        }
        return String.join(", ", clauses);
    }

    private static String bindOne(
            String sql, String column, Object value, ColumnTypeDTO columnType, List<BoundParameter> parameters) {
        requireValue(value, "该");
        parameters.add(toBoundParameter(column, value, columnType));
        return sql;
    }

    private static BoundParameter toBoundParameter(String column, Object rawValue, ColumnTypeDTO columnType) {
        if (columnType == null || (columnType.getJdbcType() == null && columnType.getTypeName() == null)) {
            return BoundParameter.untyped(rawValue);
        }
        Integer jdbcType = resolveJdbcType(columnType);
        String typeName = columnType.getTypeName() == null
                ? String.valueOf(jdbcType)
                : columnType.getTypeName().trim();
        try {
            Object value = switch (jdbcType == null ? Integer.MIN_VALUE : jdbcType) {
                case Types.BIGINT -> Long.valueOf(String.valueOf(rawValue).trim());
                case Types.NUMERIC, Types.DECIMAL -> new BigDecimal(String.valueOf(rawValue).trim());
                case Types.DATE -> rawValue instanceof LocalDate || rawValue instanceof java.sql.Date
                        ? rawValue : LocalDate.parse(String.valueOf(rawValue).trim());
                case Types.TIME -> rawValue instanceof LocalTime
                        ? rawValue : LocalTime.parse(String.valueOf(rawValue).trim());
                case Types.TIME_WITH_TIMEZONE -> rawValue instanceof OffsetTime
                        ? rawValue : OffsetTime.parse(String.valueOf(rawValue).trim());
                case Types.TIMESTAMP -> rawValue instanceof LocalDateTime || rawValue instanceof java.sql.Timestamp
                        ? rawValue : LocalDateTime.parse(normalizeDateTime(String.valueOf(rawValue)));
                case Types.TIMESTAMP_WITH_TIMEZONE -> rawValue instanceof OffsetDateTime
                        ? rawValue : OffsetDateTime.parse(normalizeDateTime(String.valueOf(rawValue)));
                case Types.BOOLEAN, Types.BIT -> parseBoolean(rawValue);
                case Types.CHAR, Types.VARCHAR, Types.LONGVARCHAR,
                     Types.NCHAR, Types.NVARCHAR, Types.LONGNVARCHAR -> String.valueOf(rawValue);
                default -> rawValue;
            };
            return new BoundParameter(value, jdbcType);
        } catch (RuntimeException e) {
            throw new BusinessException("列 " + column + " 的筛选值无法按 " + typeName + " 转换");
        }
    }

    private static Integer resolveJdbcType(ColumnTypeDTO columnType) {
        if (columnType.getJdbcType() != null) return columnType.getJdbcType();
        String typeName = columnType.getTypeName() == null
                ? "" : columnType.getTypeName().trim().toUpperCase(Locale.ROOT);
        if (typeName.contains("BIGINT") || typeName.equals("INT8") || typeName.contains("BIGSERIAL")) return Types.BIGINT;
        if (typeName.contains("NUMERIC")) return Types.NUMERIC;
        if (typeName.contains("DECIMAL") || typeName.contains("NUMBER")) return Types.DECIMAL;
        if (typeName.contains("TIMESTAMP") && (typeName.contains("TIME ZONE") || typeName.contains("TZ"))) {
            return Types.TIMESTAMP_WITH_TIMEZONE;
        }
        if (typeName.contains("TIMESTAMP") || typeName.contains("DATETIME")) return Types.TIMESTAMP;
        if (typeName.equals("TIME WITH TIME ZONE") || typeName.equals("TIMETZ")) return Types.TIME_WITH_TIMEZONE;
        if (typeName.startsWith("TIME")) return Types.TIME;
        if (typeName.equals("DATE")) return Types.DATE;
        if (typeName.equals("BOOL") || typeName.equals("BOOLEAN")) return Types.BOOLEAN;
        if (typeName.contains("CHAR") || typeName.contains("TEXT") || typeName.contains("STRING")) return Types.VARCHAR;
        return null;
    }

    private static String normalizeDateTime(String value) {
        String normalized = value.trim();
        return normalized.length() > 10 && normalized.charAt(10) == ' '
                ? normalized.substring(0, 10) + "T" + normalized.substring(11)
                : normalized;
    }

    private static boolean parseBoolean(Object value) {
        if (value instanceof Boolean bool) return bool;
        String normalized = String.valueOf(value).trim().toLowerCase(Locale.ROOT);
        if ("true".equals(normalized) || "1".equals(normalized)) return true;
        if ("false".equals(normalized) || "0".equals(normalized)) return false;
        throw new IllegalArgumentException("invalid boolean");
    }

    private static void requireValue(Object value, String operator) {
        if (value == null) throw new BusinessException(operator + " 筛选需要值");
    }

    private static String requireColumn(String column, Set<String> allowedColumns) {
        if (column == null || !allowedColumns.contains(column)) {
            throw new BusinessException("筛选或排序列不在结果集中: " + column);
        }
        return column;
    }

    private static String normalizeOperator(String operator) {
        return operator == null ? "" : operator.trim().toUpperCase(Locale.ROOT).replace('-', '_');
    }

    private static String normalizeConjunction(String conjunction) {
        return "OR".equalsIgnoreCase(conjunction) ? "OR" : "AND";
    }

    private static String escapeLike(Object value) {
        requireValue(value, "LIKE");
        return String.valueOf(value).replace("!", "!!").replace("%", "!%").replace("_", "!_");
    }

    private static String cleanSql(String sql) {
        String cleaned = sql == null ? "" : sql.trim();
        while (cleaned.endsWith(";")) cleaned = cleaned.substring(0, cleaned.length() - 1).trim();
        if (cleaned.isEmpty()) throw new BusinessException("基础SQL不能为空");
        return cleaned;
    }

    private static String unsupportedReason(String sql, String dbType) {
        List<String> tokens = topLevelTokens(sql);
        if (tokens.isEmpty() || !("SELECT".equals(tokens.get(0)) || "WITH".equals(tokens.get(0)))) {
            return "数据库筛选仅支持 SELECT/CTE 查询";
        }
        if (tokens.contains("ORDER") && follows(tokens, "ORDER", "BY")) {
            return "原 SQL 含顶层 ORDER BY，暂不能安全包裹；请移除后使用数据库排序";
        }
        for (String token : PAGINATION_TOKENS) {
            if (tokens.contains(token)) {
                return "原 SQL 已含 " + token + " 分页，暂不能安全叠加数据库筛选/排序";
            }
        }
        if (tokens.contains("FOR") && (tokens.contains("UPDATE") || tokens.contains("SHARE"))) {
            return "锁定查询暂不支持数据库筛选/排序";
        }
        if ("WITH".equals(tokens.get(0)) && normalizeDbType(dbType).contains("SQLSERVER")) {
            return "SQL Server CTE 不能安全放入派生表，暂不支持数据库筛选/排序";
        }
        return null;
    }

    private static boolean follows(List<String> tokens, String first, String second) {
        for (int i = 0; i + 1 < tokens.size(); i++) {
            if (first.equals(tokens.get(i)) && second.equals(tokens.get(i + 1))) return true;
        }
        return false;
    }

    /** 只提取最外层关键字，忽略字符串、注释和子查询，供能力判定使用。 */
    static List<String> topLevelTokens(String sql) {
        List<String> tokens = new ArrayList<>();
        StringBuilder token = new StringBuilder();
        int depth = 0;
        boolean single = false, dbl = false, backtick = false, bracket = false, lineComment = false, blockComment = false;
        for (int i = 0; i < sql.length(); i++) {
            char c = sql.charAt(i);
            char next = i + 1 < sql.length() ? sql.charAt(i + 1) : '\0';
            if (lineComment) {
                if (c == '\n') lineComment = false;
                continue;
            }
            if (blockComment) {
                if (c == '*' && next == '/') { blockComment = false; i++; }
                continue;
            }
            if (!single && !dbl && !backtick && !bracket) {
                if (c == '-' && next == '-') { flushToken(tokens, token, depth); lineComment = true; i++; continue; }
                if (c == '/' && next == '*') { flushToken(tokens, token, depth); blockComment = true; i++; continue; }
            }
            if (!dbl && !backtick && !bracket && c == '\'') {
                if (single && next == '\'') { i++; continue; }
                single = !single; flushToken(tokens, token, depth); continue;
            }
            if (!single && !backtick && !bracket && c == '"') { dbl = !dbl; flushToken(tokens, token, depth); continue; }
            if (!single && !dbl && !bracket && c == '`') { backtick = !backtick; flushToken(tokens, token, depth); continue; }
            if (!single && !dbl && !backtick && c == '[') { bracket = true; flushToken(tokens, token, depth); continue; }
            if (bracket && c == ']') { bracket = false; continue; }
            if (single || dbl || backtick || bracket) continue;
            if (c == '(') { flushToken(tokens, token, depth); depth++; continue; }
            if (c == ')') { flushToken(tokens, token, depth); depth = Math.max(0, depth - 1); continue; }
            if (Character.isLetterOrDigit(c) || c == '_') token.append(Character.toUpperCase(c));
            else flushToken(tokens, token, depth);
        }
        flushToken(tokens, token, depth);
        return tokens;
    }

    private static void flushToken(List<String> tokens, StringBuilder token, int depth) {
        if (token.length() > 0) {
            if (depth == 0) tokens.add(token.toString());
            token.setLength(0);
        }
    }

    private static boolean isRownumDialect(String dbType) {
        return dbType.equals("ORACLE") || dbType.equals("DM") || dbType.equals("OCEANBASEORACLE");
    }

    private static boolean isOffsetFetchDialect(String dbType) {
        return dbType.contains("SQLSERVER") || dbType.contains("DB2") || dbType.contains("KINGBASE");
    }

    private static String normalizeDbType(String dbType) {
        return dbType == null ? "" : dbType.toUpperCase(Locale.ROOT).replaceAll("[\\s_-]+", "");
    }

    public record BoundParameter(Object value, Integer jdbcType) {
        static BoundParameter untyped(Object value) {
            return new BoundParameter(value, null);
        }
    }

    public record CompileResult(
            boolean supported,
            String reason,
            String baseSql,
            String filteredSql,
            String sortedSql,
            String pageSql,
            String previewSql,
            List<BoundParameter> parameters) {

        static CompileResult unsupported(String baseSql, String reason) {
            return new CompileResult(false, reason, baseSql, null, null, null, null, List.of());
        }

        static CompileResult supported(String baseSql, String filteredSql, String sortedSql,
                                       String pageSql, String previewSql, List<BoundParameter> parameters) {
            return new CompileResult(true, null, baseSql, filteredSql, sortedSql, pageSql,
                    previewSql, List.copyOf(parameters));
        }
    }
}
