package com.magicsqlai.service;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.dto.ResultFilterRuleDTO;
import com.magicsqlai.dto.ResultQueryDTO;
import com.magicsqlai.dto.ResultSortRuleDTO;
import com.magicsqlai.utils.SqlIdentifierUtils;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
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

        List<Object> filterParameters = new ArrayList<>();
        String alias = SqlIdentifierUtils.quoteId(ALIAS, dbType, false);
        String derived = "SELECT * FROM (\n" + baseSql + "\n) " + alias;
        String where = compileWhere(dto.getFilters(), allowedColumns, dbType, alias, filterParameters);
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
        List<Object> pageParameters = new ArrayList<>(filterParameters);
        String upperDb = normalizeDbType(dbType);
        String pageSql;
        if ("QUESTDB".equals(upperDb)) {
            // QuestDB LIMIT m,n returns (m,n], so n is the absolute upper bound.
            pageSql = sortedSql + "\nLIMIT ?,?";
            pageParameters.add(offset);
            pageParameters.add((long) offset + limit);
        } else if ("MANTICORE".equals(upperDb)) {
            pageSql = sortedSql + "\nLIMIT ?, ?";
            pageParameters.add(offset);
            pageParameters.add(limit);
        } else if ("SPARK".equals(upperDb)) {
            pageSql = sortedSql + "\nLIMIT ? OFFSET ?";
            pageParameters.add(limit);
            pageParameters.add(offset);
        } else if ("TRINO".equals(upperDb)) {
            pageSql = sortedSql + "\nOFFSET ? ROWS LIMIT ?";
            pageParameters.add(offset);
            pageParameters.add(limit);
        } else if (isOffsetFetchDialect(upperDb)) {
            String pageBase = sortedSql;
            if (upperDb.contains("SQLSERVER") && orderBy.isEmpty()) {
                pageBase += "\nORDER BY (SELECT 0)";
            }
            pageSql = pageBase + "\nOFFSET ? ROWS FETCH NEXT ? ROWS ONLY";
            pageParameters.add(offset);
            pageParameters.add(limit);
        } else {
            pageSql = sortedSql + "\nLIMIT ? OFFSET ?";
            pageParameters.add(limit);
            pageParameters.add(offset);
        }
        return CompileResult.supported(baseSql, filteredSql, sortedSql, pageSql,
                pageSql, pageParameters);
    }

    private static String compileWhere(
            List<ResultFilterRuleDTO> filters,
            Set<String> allowedColumns,
            String dbType,
            String alias,
            List<Object> parameters) {
        if (filters == null || filters.isEmpty()) return "";
        List<String> clauses = new ArrayList<>();
        for (ResultFilterRuleDTO rule : filters) {
            if (rule == null) continue;
            String column = requireColumn(rule.getColumn(), allowedColumns);
            String ref = alias + "." + SqlIdentifierUtils.quoteId(column, dbType, false);
            String operator = normalizeOperator(rule.getOperator());
            String expression;
            switch (operator) {
                case "EQ" -> expression = bindOne(ref + " = ?", rule.getValue(), parameters);
                case "NE" -> expression = bindOne(ref + " <> ?", rule.getValue(), parameters);
                case "GT" -> expression = bindOne(ref + " > ?", rule.getValue(), parameters);
                case "GTE" -> expression = bindOne(ref + " >= ?", rule.getValue(), parameters);
                case "LT" -> expression = bindOne(ref + " < ?", rule.getValue(), parameters);
                case "LTE" -> expression = bindOne(ref + " <= ?", rule.getValue(), parameters);
                case "CONTAINS" -> expression = bindOne(ref + " LIKE ? ESCAPE '\\\\'",
                        "%" + escapeLike(rule.getValue()) + "%", parameters);
                case "STARTS_WITH" -> expression = bindOne(ref + " LIKE ? ESCAPE '\\\\'",
                        escapeLike(rule.getValue()) + "%", parameters);
                case "ENDS_WITH" -> expression = bindOne(ref + " LIKE ? ESCAPE '\\\\'",
                        "%" + escapeLike(rule.getValue()), parameters);
                case "BETWEEN" -> {
                    requireValue(rule.getValue(), operator);
                    requireValue(rule.getEndValue(), operator);
                    parameters.add(rule.getValue());
                    parameters.add(rule.getEndValue());
                    expression = ref + " BETWEEN ? AND ?";
                }
                case "IN" -> {
                    List<Object> values = rule.getValues();
                    if (values == null || values.isEmpty()) {
                        throw new BusinessException("IN 筛选至少需要一个值");
                    }
                    parameters.addAll(values);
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

    private static String bindOne(String sql, Object value, List<Object> parameters) {
        requireValue(value, "该");
        parameters.add(value);
        return sql;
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
        return String.valueOf(value).replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_");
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

    private static boolean isOffsetFetchDialect(String dbType) {
        return dbType.contains("SQLSERVER") || dbType.contains("ORACLE") || dbType.equals("DM")
                || dbType.contains("DB2") || dbType.contains("KINGBASE");
    }

    private static String normalizeDbType(String dbType) {
        return dbType == null ? "" : dbType.toUpperCase(Locale.ROOT).replaceAll("[\\s_-]+", "");
    }

    public record CompileResult(
            boolean supported,
            String reason,
            String baseSql,
            String filteredSql,
            String sortedSql,
            String pageSql,
            String previewSql,
            List<Object> parameters) {

        static CompileResult unsupported(String baseSql, String reason) {
            return new CompileResult(false, reason, baseSql, null, null, null, null, List.of());
        }

        static CompileResult supported(String baseSql, String filteredSql, String sortedSql,
                                       String pageSql, String previewSql, List<Object> parameters) {
            return new CompileResult(true, null, baseSql, filteredSql, sortedSql, pageSql,
                    previewSql, List.copyOf(parameters));
        }
    }
}
