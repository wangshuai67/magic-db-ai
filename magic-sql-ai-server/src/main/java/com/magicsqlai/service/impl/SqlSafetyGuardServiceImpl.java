package com.magicsqlai.service.impl;

import com.alibaba.druid.sql.ast.SQLStatement;
import com.magicsqlai.config.SqlSafetyConfig;
import com.magicsqlai.service.SqlSafetyGuardService;
import com.magicsqlai.service.analyzer.DruidSqlAnalyzer;
import com.magicsqlai.vo.SqlSafetyCheckVO;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.util.List;
import java.util.regex.Pattern;

@Slf4j
@Service
@RequiredArgsConstructor
public class SqlSafetyGuardServiceImpl implements SqlSafetyGuardService {

    private static final Pattern LEADING_COMMENTS = Pattern.compile(
            "^(\\s*(--[^\\n]*\\n|/\\*[\\s\\S]*?\\*/))*\\s*", Pattern.CASE_INSENSITIVE);
    private static final Pattern SELECT_PATTERN = Pattern.compile(
            "^\\s*(SELECT|SHOW|DESC|DESCRIBE|EXPLAIN|WITH|USE|SET|PRAGMA|VALUES)\\s+",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern DANGEROUS_PATTERN = Pattern.compile(
            "\\b(DROP|TRUNCATE|GRANT|REVOKE|BACKUP|RESTORE|SHUTDOWN|KILL|FLUSH)\\b", Pattern.CASE_INSENSITIVE);
    /**
     * AST 主路径的兜底关键词：仅包含 Druid 未建模成独立 Statement 的高危动词
     * （BACKUP/RESTORE/SHUTDOWN/KILL/FLUSH）。DROP/TRUNCATE/GRANT/REVOKE 已由 AST 分类精确识别，
     * 不能放进这里，否则会重新匹配到字符串/注释内的关键词造成误报。
     */
    private static final Pattern AST_UNMODELED_DANGEROUS_PATTERN = Pattern.compile(
            "\\b(BACKUP|RESTORE|SHUTDOWN|KILL|FLUSH)\\b", Pattern.CASE_INSENSITIVE);
    /** 字符串字面量与注释：兜底扫描前先剥离，避免其内部关键词误报 */
    private static final Pattern STRINGS_AND_COMMENTS = Pattern.compile(
            "'(?:''|\\\\.|[^'])*'" +          // 单引号字符串（含 '' 与 \\ 转义）
            "|\"(?:\"\"|\\\\.|[^\"])*\"" +   // 双引号字符串/标识符
            "|`(?:``|[^`])*`" +               // 反引号标识符
            "|--[^\\n]*" +                     // 行注释
            "|/\\*[\\s\\S]*?\\*/",            // 块注释
            Pattern.CASE_INSENSITIVE);
    private static final Pattern OPAQUE_CALL_PATTERN = Pattern.compile(
            "^\\s*(CALL|EXEC|EXECUTE)\\s+", Pattern.CASE_INSENSITIVE);
    private static final Pattern WRITE_PATTERN = Pattern.compile(
            "^\\s*(INSERT|UPDATE|DELETE|MERGE|REPLACE|CREATE|ALTER|RENAME)\\s+",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern WITH_PATTERN = Pattern.compile(
            "^\\s*WITH\\s+", Pattern.CASE_INSENSITIVE);
    private static final Pattern WORD_PATTERN = Pattern.compile("[A-Za-z_][A-Za-z0-9_]*");
    /**
     * Cypher 只读入口；在词法清洗后允许 EXPLAIN/PROFILE、USE 图名和 CYPHER option=value 前缀。
     * 前缀只负责证明查询入口，写操作与管理命令仍由全局关键词扫描优先拦截。
     */
    private static final Pattern CYPHER_READ_PATTERN = Pattern.compile(
            "^\\s*(?:(?:EXPLAIN|PROFILE)\\s+)*"
                    + "(?:USE\\s+[A-Za-z_][A-Za-z0-9_.-]*\\s+)?"
                    + "(?:CYPHER(?:\\s+[A-Za-z_][A-Za-z0-9_]*\\s*=\\s*[A-Za-z0-9_.-]+)+\\s+)?"
                    + "(?:RETURN|MATCH|OPTIONAL\\s+MATCH|WITH|UNWIND|SHOW)\\b",
            Pattern.CASE_INSENSITIVE);
    /** Cypher 写操作关键词，仅在词法清洗后的真实代码中匹配。 */
    private static final Pattern CYPHER_WRITE_PATTERN = Pattern.compile(
            "\\b(CREATE|MERGE|INSERT|SET|REMOVE|DELETE|DETACH|DROP|ALTER|RENAME)\\b",
            Pattern.CASE_INSENSITIVE);
    /** 权限、数据库和服务器管理命令不属于可执行的只读查询。 */
    private static final Pattern CYPHER_ADMIN_PATTERN = Pattern.compile(
            "\\b(?:DENY|GRANT|REVOKE|(?:START|STOP)\\s+DATABASE|ENABLE\\s+SERVER|DEALLOCATE(?:\\s+DATABASES?)?|TERMINATE\\s+TRANSACTIONS?)\\b",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern CYPHER_CALL_PATTERN = Pattern.compile("\\bCALL\\b", Pattern.CASE_INSENSITIVE);

    /** WITH 之后允许出现的写操作顶层动词 */
    private static final java.util.Set<String> CTE_WRITE_VERBS =
            java.util.Set.of("INSERT", "UPDATE", "DELETE", "MERGE");

    private final SqlSafetyConfig sqlSafetyConfig;
    private final DruidSqlAnalyzer druidSqlAnalyzer;

    @Override
    public SqlSafetyCheckVO inspect(String sql) {
        return inspect(sql, null);
    }

    @Override
    public SqlSafetyCheckVO inspect(String sql, String dbType) {
        // Neo4j 等图数据库使用 Cypher，Druid 不建模；走专用 Cypher 判定
        if (isCypherDialect(dbType)) {
            return inspectCypher(sql);
        }
        // dbType != null 时优先尝试 Druid AST 主路径（准确率更高，字符串/注释内关键词不误报）
        if (dbType != null) {
            DruidSqlAnalyzer.ParseResult parseResult = druidSqlAnalyzer.parse(sql, dbType);
            if (parseResult.isSuccess()) {
                return inspectViaAst(parseResult.getStatements(), sql);
            }
            // 解析失败（语法错误 / 不支持的方言特性）→ 降级到 scanner 兜底，不因 parser 不支持而降风险
            log.debug("Druid parse failed for dbType={}, fallback to scanner: {}", dbType, parseResult.getErrorMessage());
        }

        // dbType == null（无数据源上下文，如 AI/MCP）或 Druid 解析失败 → scanner 兜底
        return inspectViaScanner(sql);
    }

    /**
     * Druid AST 主路径：多语句逐条分类，取最高风险。
     */
    private SqlSafetyCheckVO inspectViaAst(List<SQLStatement> statements, String sql) {
        if (statements == null || statements.isEmpty()) {
            SqlSafetyCheckVO result = new SqlSafetyCheckVO();
            result.setSafe(false);
            result.setRiskLevel("HIGH");
            result.setReason("SQL 为空，禁止执行");
            result.setReadOnly(false);
            return result;
        }

        List<DruidSqlAnalyzer.StatementKind> kinds = druidSqlAnalyzer.classify(statements);

        // 逐条分类，取最高风险
        String maxRisk = "LOW";
        boolean allReadOnly = true;
        boolean hasWrite = false;
        boolean hasDangerous = false;

        for (DruidSqlAnalyzer.StatementKind kind : kinds) {
            switch (kind) {
                case DROP, TRUNCATE, GRANT, REVOKE -> {
                    maxRisk = "HIGH";
                    hasDangerous = true;
                    allReadOnly = false;
                }
                case CALL -> {
                    // CALL/EXEC 调用存储过程，无法检测内部操作，按高危处理
                    maxRisk = "HIGH";
                    allReadOnly = false;
                }
                case INSERT, UPDATE, DELETE, MERGE, REPLACE, CREATE, ALTER -> {
                    if (!"HIGH".equals(maxRisk)) {
                        maxRisk = "MEDIUM";
                    }
                    hasWrite = true;
                    allReadOnly = false;
                }
                case SELECT, SHOW, EXPLAIN, USE, SET -> {
                    // 只读语句，不改变 maxRisk
                }
                case OTHER, UNKNOWN -> {
                    // 未识别语句，标记 MEDIUM（放行 + 人工确认）
                    if ("LOW".equals(maxRisk)) {
                        maxRisk = "MEDIUM";
                    }
                    allReadOnly = false;
                }
            }
        }

        // scanner 兜底：即使 Druid AST 未建模成独立 Statement 的高危关键词（BACKUP/RESTORE/SHUTDOWN/KILL/FLUSH），
        // 也要继续判 HIGH，确保不因切到 AST 而丢失关键词拦截。
        // 注意：先剥离字符串/注释，且只扫未建模关键词（不含 DROP/TRUNCATE/GRANT/REVOKE，那些已由 AST 精确分类），
        // 否则会重新匹配字符串/注释内的关键词造成误报——这正是 AST 主路径要修复的问题。
        String stripped = stripStringsAndComments(sql);
        if (AST_UNMODELED_DANGEROUS_PATTERN.matcher(stripped).find()) {
            maxRisk = "HIGH";
            hasDangerous = true;
        }

        SqlSafetyCheckVO result = new SqlSafetyCheckVO();
        result.setReadOnly(allReadOnly);

        if ("HIGH".equals(maxRisk)) {
            result.setSafe(false);
            result.setRiskLevel("HIGH");
            if (hasDangerous) {
                result.setReason("检测到高危关键词（DROP/TRUNCATE/GRANT/REVOKE/BACKUP/RESTORE/SHUTDOWN/KILL/FLUSH）或 CALL/EXEC 调用");
            } else {
                result.setReason("CALL/EXEC/EXECUTE 调用存储过程或函数，无法检测其内部是否包含高危操作，默认按高危处理");
            }
            return result;
        }

        if (sqlSafetyConfig.isReadOnlyDefault() && !allReadOnly && hasWrite) {
            result.setSafe(false);
            result.setRiskLevel("MEDIUM");
            result.setReason("当前策略为只读模式，写入语句默认禁止");
            return result;
        }

        result.setSafe(true);
        result.setRiskLevel(maxRisk);
        result.setReason(allReadOnly ? "只读语句，可执行" :
                "MEDIUM".equals(maxRisk) ? "写入语句或未识别语句，需按策略确认" : "只读语句，可执行");
        return result;
    }

    /**
     * Scanner 兜底路径：正则扫描（原有逻辑，保留 CTE 处理等）。
     */
    private SqlSafetyCheckVO inspectViaScanner(String sql) {
        SqlSafetyCheckVO result = new SqlSafetyCheckVO();
        String normalized = sql == null ? "" : LEADING_COMMENTS.matcher(sql.trim()).replaceFirst("");

        boolean readOnly = SELECT_PATTERN.matcher(normalized).find();
        boolean dangerous = DANGEROUS_PATTERN.matcher(normalized).find();
        boolean opaqueCall = OPAQUE_CALL_PATTERN.matcher(normalized).find();
        boolean writeOperation = opaqueCall || WRITE_PATTERN.matcher(normalized).find();

        // WITH 语句不能一概按只读放行：解析 CTE 之后的顶层动词，
        // WITH x AS (...) DELETE/UPDATE/INSERT/MERGE ... 必须按写操作处理
        if (WITH_PATTERN.matcher(normalized).find()) {
            String cteVerb = extractVerbAfterCtes(normalized);
            if (cteVerb != null && CTE_WRITE_VERBS.contains(cteVerb)) {
                readOnly = false;
                writeOperation = true;
            } else if (cteVerb == null) {
                // CTE 结构无法解析，无法证明只读，按未识别语句处理（放行但标 MEDIUM 提示人工确认）
                readOnly = false;
            }
        }

        result.setReadOnly(readOnly);

        if (normalized.isEmpty()) {
            result.setSafe(false);
            result.setRiskLevel("HIGH");
            result.setReason("SQL 为空，禁止执行");
            return result;
        }

        if (dangerous) {
            result.setSafe(false);
            result.setRiskLevel("HIGH");
            result.setReason("检测到高危关键词（DROP/TRUNCATE/GRANT/REVOKE/BACKUP/RESTORE/SHUTDOWN/KILL/FLUSH）");
            return result;
        }

        if (opaqueCall) {
            result.setSafe(false);
            result.setRiskLevel("HIGH");
            result.setReason("CALL/EXEC/EXECUTE 调用存储过程或函数，无法检测其内部是否包含高危操作，默认按高危处理");
            return result;
        }

        if (sqlSafetyConfig.isReadOnlyDefault() && !readOnly && writeOperation) {
            result.setSafe(false);
            result.setRiskLevel("MEDIUM");
            result.setReason("当前策略为只读模式，写入语句默认禁止");
            return result;
        }

        if (!readOnly && !writeOperation) {
            result.setSafe(true);
            result.setRiskLevel("MEDIUM");
            result.setReason("无法识别语句类型，已放行，请人工确认");
            return result;
        }

        result.setSafe(true);
        result.setRiskLevel(readOnly ? "LOW" : "MEDIUM");
        result.setReason(readOnly ? "只读语句，可执行" : "写入语句，需按策略确认");
        return result;
    }

    /** 是否为 Cypher 方言（当前仅 Neo4j；OrientDB 等图库走 SQL 路径） */
    private static boolean isCypherDialect(String dbType) {
        if (dbType == null || dbType.isBlank()) {
            return false;
        }
        try {
            return com.magicsqlai.enums.DbTypeEnum.fromName(dbType) == com.magicsqlai.enums.DbTypeEnum.NEO4J;
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    /**
     * Cypher 判定路径：保持明确的只读入口；EXPLAIN/PROFILE 都必须检查内部操作，
     * 且多语句中的写操作或管理命令优先拦截。只读默认策略下无法识别的语句一律拒绝。
     */
    private SqlSafetyCheckVO inspectCypher(String sql) {
        SqlSafetyCheckVO result = new SqlSafetyCheckVO();
        String normalized = sanitizeCypher(sql).trim();

        if (normalized.isEmpty()) {
            result.setSafe(false);
            result.setRiskLevel("HIGH");
            result.setReason("SQL 为空，禁止执行");
            result.setReadOnly(false);
            return result;
        }

        boolean dangerous = DANGEROUS_PATTERN.matcher(normalized).find();
        boolean adminCommand = CYPHER_ADMIN_PATTERN.matcher(normalized).find();
        boolean opaqueCall = CYPHER_CALL_PATTERN.matcher(normalized).find();
        boolean writeOperation = CYPHER_WRITE_PATTERN.matcher(normalized).find();
        boolean readOnly = !writeOperation && !dangerous && !adminCommand && !opaqueCall
                && CYPHER_READ_PATTERN.matcher(normalized).find();

        result.setReadOnly(readOnly);

        if (dangerous) {
            result.setSafe(false);
            result.setRiskLevel("HIGH");
            result.setReason("检测到高危关键词（DROP/TRUNCATE/GRANT/REVOKE/BACKUP/RESTORE/SHUTDOWN/KILL/FLUSH）");
            return result;
        }

        if (adminCommand) {
            result.setSafe(false);
            result.setRiskLevel("HIGH");
            result.setReason("检测到高危 Cypher 权限、数据库或服务器管理命令");
            return result;
        }

        if (opaqueCall) {
            result.setSafe(false);
            result.setRiskLevel("HIGH");
            result.setReason("CALL/EXEC/EXECUTE 调用存储过程或函数，无法检测其内部是否包含高危操作，默认按高危处理");
            return result;
        }

        if (sqlSafetyConfig.isReadOnlyDefault() && !readOnly) {
            result.setSafe(false);
            result.setRiskLevel("MEDIUM");
            result.setReason(writeOperation
                    ? "当前策略为只读模式，写入语句默认禁止"
                    : "当前策略为只读模式，无法识别语句类型，默认禁止");
            return result;
        }

        if (!readOnly && !writeOperation) {
            result.setSafe(true);
            result.setRiskLevel("MEDIUM");
            result.setReason("无法识别语句类型，已放行，请人工确认");
            return result;
        }

        result.setSafe(true);
        result.setRiskLevel(readOnly ? "LOW" : "MEDIUM");
        result.setReason(readOnly ? "只读语句，可执行" : "写入语句，需按策略确认");
        return result;
    }

    /**
     * 用等长空白替换 Cypher 字符串、标识符和注释，仅保留可执行 token。
     * 这样关键词扫描不会命中 //、块注释、字符串或 backtick 标识符中的文本。
     */
    private static String sanitizeCypher(String sql) {
        if (sql == null || sql.isEmpty()) {
            return "";
        }
        StringBuilder sanitized = new StringBuilder(sql.length());
        char quote = 0;
        boolean lineComment = false;
        boolean blockComment = false;

        for (int i = 0; i < sql.length(); i++) {
            char current = sql.charAt(i);
            char next = i + 1 < sql.length() ? sql.charAt(i + 1) : '\0';

            if (lineComment) {
                if (current == '\r' || current == '\n') {
                    lineComment = false;
                    sanitized.append(current);
                } else {
                    sanitized.append(' ');
                }
                continue;
            }

            if (blockComment) {
                if (current == '*' && next == '/') {
                    sanitized.append("  ");
                    i++;
                    blockComment = false;
                } else {
                    sanitized.append(Character.isWhitespace(current) ? current : ' ');
                }
                continue;
            }

            if (quote != 0) {
                sanitized.append(Character.isWhitespace(current) ? current : ' ');
                if (current == '\\' && quote != '`' && next != '\0') {
                    sanitized.append(Character.isWhitespace(next) ? next : ' ');
                    i++;
                } else if (current == quote) {
                    if (next == quote) {
                        sanitized.append(' ');
                        i++;
                    } else {
                        quote = 0;
                    }
                }
                continue;
            }

            if (current == '/' && next == '/') {
                sanitized.append("  ");
                i++;
                lineComment = true;
            } else if (current == '/' && next == '*') {
                sanitized.append("  ");
                i++;
                blockComment = true;
            } else if (current == '\'' || current == '"' || current == '`') {
                sanitized.append(' ');
                quote = current;
            } else {
                sanitized.append(current);
            }
        }
        return sanitized.toString();
    }

    /**
     * 解析 WITH 子句之后的顶层动词（跳过全部 CTE 定义后读取下一个关键字）。
     * 返回大写关键字；无法解析（结构不完整、非 WITH 开头等）时返回 null。
     */
    static String extractVerbAfterCtes(String sql) {
        java.util.regex.Matcher withMatcher = WITH_PATTERN.matcher(sql);
        if (!withMatcher.find()) {
            return null;
        }
        int pos = withMatcher.end();
        pos = skipOptionalKeyword(sql, pos, "RECURSIVE");
        while (true) {
            pos = skipWhitespace(sql, pos);
            pos = skipIdentifier(sql, pos); // CTE 名称（可带引号/方括号）
            if (pos < 0) {
                return null;
            }
            pos = skipWhitespace(sql, pos);
            if (pos < sql.length() && sql.charAt(pos) == '(') { // 可选列清单
                pos = skipBalancedParens(sql, pos);
                if (pos < 0) {
                    return null;
                }
                pos = skipWhitespace(sql, pos);
            }
            if (!matchesKeyword(sql, pos, "AS")) {
                return null;
            }
            pos = skipWhitespace(sql, pos + 2);
            if (pos >= sql.length() || sql.charAt(pos) != '(') {
                return null;
            }
            pos = skipBalancedParens(sql, pos);
            if (pos < 0) {
                return null;
            }
            pos = skipWhitespace(sql, pos);
            if (pos < sql.length() && sql.charAt(pos) == ',') { // 还有下一个 CTE
                pos++;
                continue;
            }
            break;
        }
        java.util.regex.Matcher verb = WORD_PATTERN.matcher(sql);
        if (pos < sql.length() && verb.find(pos) && verb.start() == pos) {
            return verb.group().toUpperCase(java.util.Locale.ROOT);
        }
        return null;
    }

    private static int skipWhitespace(String sql, int pos) {
        while (pos < sql.length() && Character.isWhitespace(sql.charAt(pos))) {
            pos++;
        }
        return pos;
    }

    private static boolean matchesKeyword(String sql, int pos, String keyword) {
        if (!sql.regionMatches(true, pos, keyword, 0, keyword.length())) {
            return false;
        }
        int end = pos + keyword.length();
        return end >= sql.length()
                || (!Character.isLetterOrDigit(sql.charAt(end)) && sql.charAt(end) != '_');
    }

    private static int skipOptionalKeyword(String sql, int pos, String keyword) {
        int p = skipWhitespace(sql, pos);
        if (matchesKeyword(sql, p, keyword)) {
            return skipWhitespace(sql, p + keyword.length());
        }
        return pos;
    }

    /** 跳过一个标识符（普通、双引号、反引号、单引号或方括号引用，允许点分隔），失败返回 -1 */
    private static int skipIdentifier(String sql, int pos) {
        if (pos >= sql.length()) {
            return -1;
        }
        char c = sql.charAt(pos);
        if (c == '"' || c == '`' || c == '\'') {
            int end = sql.indexOf(c, pos + 1);
            return end < 0 ? -1 : end + 1;
        }
        if (c == '[') {
            int end = sql.indexOf(']', pos + 1);
            return end < 0 ? -1 : end + 1;
        }
        int end = pos;
        while (end < sql.length()) {
            char ch = sql.charAt(end);
            if (!Character.isLetterOrDigit(ch) && ch != '_' && ch != '.') {
                break;
            }
            end++;
        }
        return end > pos ? end : -1;
    }

    /** 从 pos（应为 '('）跳过一对平衡括号（忽略字符串字面量内容），返回闭括号之后的位置，失败返回 -1 */
    private static int skipBalancedParens(String sql, int pos) {
        int depth = 0;
        boolean inSingle = false;
        boolean inDouble = false;
        boolean inBacktick = false;
        for (int i = pos; i < sql.length(); i++) {
            char c = sql.charAt(i);
            char next = i + 1 < sql.length() ? sql.charAt(i + 1) : '\0';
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
            if (c == '\'') {
                inSingle = true;
                continue;
            }
            if (c == '"') {
                inDouble = true;
                continue;
            }
            if (c == '`') {
                inBacktick = true;
                continue;
            }
            if (c == '(') {
                depth++;
            } else if (c == ')') {
                depth--;
                if (depth == 0) {
                    return i + 1;
                }
            }
        }
        return -1;
    }

    /**
     * 手写状态机剥离字符串字面量与注释（替换为空格），语义与原
     * STRINGS_AND_COMMENTS 正则一致：单引号串（'' 转义、反斜杠转义）、
     * 双引号串、反引号标识符、-- 行注释、块注释。
     *
     * 为什么不用正则：Java Pattern 的 Loop/GroupTail 对 (?:a|b|c)* 每次迭代
     * 递归一层，5000 字符的字面量即 ~2 万帧爆栈（2026-09-10 Oracle CLOB
     * PL/SQL 实测 StackOverflowError，整条执行链 500）。状态机线性、零递归。
     */
    private static String stripStringsAndComments(String sql) {
        if (sql == null || sql.isEmpty()) return "";
        StringBuilder out = new StringBuilder(sql.length());
        int i = 0;
        final int n = sql.length();
        while (i < n) {
            char c = sql.charAt(i);
            if (c == '\'') {
                out.append(' ');
                i++;
                while (i < n) {
                    char d = sql.charAt(i);
                    out.append(' ');
                    if (d == '\\' && i + 1 < n) {          // 反斜杠转义
                        i += 2;
                        if (i <= n) out.append(' ');
                        continue;
                    }
                    i++;
                    if (d == '\'') {
                        if (i < n && sql.charAt(i) == '\'') { // '' 转义
                            out.append(' ');
                            i++;
                            continue;
                        }
                        break;                                  // 串结束
                    }
                }
            } else if (c == '"') {
                out.append(' ');
                i++;
                while (i < n) {
                    char d = sql.charAt(i);
                    out.append(' ');
                    i++;
                    if (d == '"') {
                        if (i < n && sql.charAt(i) == '"') {   // "" 转义
                            out.append(' ');
                            i++;
                            continue;
                        }
                        break;
                    }
                }
            } else if (c == '`') {
                out.append(' ');
                i++;
                while (i < n) {
                    char d = sql.charAt(i);
                    out.append(' ');
                    i++;
                    if (d == '`') {
                        if (i < n && sql.charAt(i) == '`') {
                            out.append(' ');
                            i++;
                            continue;
                        }
                        break;
                    }
                }
            } else if (c == '-' && i + 1 < n && sql.charAt(i + 1) == '-') {
                while (i < n && sql.charAt(i) != '\n') {
                    out.append(' ');
                    i++;
                }
            } else if (c == '/' && i + 1 < n && sql.charAt(i + 1) == '*') {
                out.append("  ");
                i += 2;
                while (i < n) {
                    char d = sql.charAt(i);
                    out.append(d == '\n' ? '\n' : ' ');
                    i++;
                    if (d == '*' && i < n && sql.charAt(i) == '/') {
                        out.append(' ');
                        i++;
                        break;
                    }
                }
            } else {
                out.append(c);
                i++;
            }
        }
        return out.toString();
    }
}
