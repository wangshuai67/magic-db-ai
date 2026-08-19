package com.magicsqlai.service.analyzer;

import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * SQL 脚本切分器（Phase 3）。
 *
 * <p>无状态组件，把多语句脚本切成单条语句。相较 Druid 1.2.22 的 {@code SQLUtils.parseStatements}，
 * 逐字节状态机对客户端脚本协议（{@code DELIMITER} / dollar-quote / {@code GO} / Oracle {@code /}）更可靠，
 * 且不会因方言特性触发解析回归，故 <b>保留手写切分而非改用 Druid parse</b>。
 *
 * <p>相比抽取前（{@code SqlExecutorServiceImpl.splitStatements}）补齐的缺口：
 * <ul>
 *   <li>行注释 {@code --} / 块注释 {@code /* *}{@code /} 状态机——注释内的分号不再误切</li>
 *   <li>单引号内反斜杠转义（MySQL 系）与标准 {@code ''} 双写转义</li>
 *   <li>SQL Server {@code GO} 批处理分隔符</li>
 *   <li>Oracle {@code /} 语句终止符 + PL/SQL 块（{@code DECLARE}/{@code BEGIN}/{@code CREATE ... PROCEDURE}）
 *       内分号不切分</li>
 * </ul>
 */
@Component
public class SqlScriptSplitter {

    private static final Pattern DELIMITER_DIRECTIVE =
            Pattern.compile("^\\s*DELIMITER\\s+(.+?)\\s*$", Pattern.CASE_INSENSITIVE);
    private static final Pattern ROUTINE_HEADER = Pattern.compile(
            "^\\s*CREATE\\s+(OR\\s+REPLACE\\s+)?(DEFINER\\s*=\\s*[^\\s]+\\s+)?(PROCEDURE|FUNCTION|TRIGGER)\\b",
            Pattern.CASE_INSENSITIVE);
    /** Oracle PL/SQL 块起始：匿名块 DECLARE/BEGIN 或具名 CREATE ... PROCEDURE/FUNCTION/TRIGGER/PACKAGE/TYPE */
    private static final Pattern PLSQL_BLOCK_START = Pattern.compile(
            "^\\s*(DECLARE|BEGIN|CREATE\\s+(OR\\s+REPLACE\\s+)?(EDITIONABLE\\s+|NONEDITIONABLE\\s+)?"
                    + "(PROCEDURE|FUNCTION|TRIGGER|PACKAGE|TYPE))\\b",
            Pattern.CASE_INSENSITIVE);

    /**
     * 按方言把脚本切成单条语句。
     *
     * @param dbType 数据库类型（大小写不敏感，可为 null）
     * @param sql    原始脚本
     * @return 单条语句列表（已去除空白段与尾随分隔符）
     */
    public List<String> split(String dbType, String sql) {
        String src = sql == null ? "" : sql.replace("\r\n", "\n").replace('\r', '\n');
        String t = src.trim();
        if (t.isEmpty()) return Collections.emptyList();
        String upper = (dbType == null ? "" : dbType).toUpperCase(Locale.ROOT);

        if (stripsUnsupportedDelimiterDirectives(upper)) {
            // SELECTDB/Manticore do not implement the mysql client DELIMITER protocol.
            // Drop directive-only lines so they are never sent as SQL; remaining statements
            // continue to use normal semicolon splitting.
            t = stripDelimiterDirectiveLines(t);
            if (t.isEmpty()) return Collections.emptyList();
        }
        if (isMySqlDelimiterDialect(upper) && t.toUpperCase(Locale.ROOT).contains("DELIMITER")) {
            return splitMySqlByDelimiter(t);
        }
        // MySQL 系（非 PG、非 Oracle、非 GO 方言）含 BEGIN 的 CREATE PROCEDURE/FUNCTION/TRIGGER 整体保留；
        // Oracle 走状态机（PL/SQL 块 + "/" 终止），PG 走 dollar-quote 状态，SQL Server 走 GO 状态机。
        if (!isPostgresFamily(upper) && !isOracleFamily(upper) && !isGoBatchDialect(upper)
                && ROUTINE_HEADER.matcher(t).find() && t.toUpperCase(Locale.ROOT).contains("BEGIN")) {
            return List.of(t);
        }
        return scanSplit(upper, t);
    }

    private boolean stripsUnsupportedDelimiterDirectives(String upperDbType) {
        return upperDbType.equals("SELECTDB") || upperDbType.equals("MANTICORE");
    }

    private String stripDelimiterDirectiveLines(String sql) {
        StringBuilder cleaned = new StringBuilder();
        for (String line : sql.split("\n", -1)) {
            if (!DELIMITER_DIRECTIVE.matcher(line).matches()) {
                if (cleaned.length() > 0) cleaned.append('\n');
                cleaned.append(line);
            }
        }
        return cleaned.toString().trim();
    }

    /**
     * DELIMITER 是客户端脚本指令，仅对确认支持存储过程脚本的 MySQL 兼容库启用。
     * SelectDB（以及仅复用 MySQL 线协议的 Manticore）必须保持普通分号切分。
     */
    private boolean isMySqlDelimiterDialect(String upperDbType) {
        return upperDbType.contains("MYSQL") || upperDbType.contains("MARIADB")
                || upperDbType.contains("TIDB") || upperDbType.contains("OCEANBASE")
                || upperDbType.equals("GOLDENDB") || upperDbType.equals("TDSQL")
                || upperDbType.equals("POLARDB") || upperDbType.equals("GREATSQL")
                || upperDbType.equals("SINGLESTORE");
    }

    private boolean isMySqlStringEscapeDialect(String upperDbType) {
        return isMySqlDelimiterDialect(upperDbType)
                || upperDbType.equals("SELECTDB") || upperDbType.equals("MANTICORE");
    }

    private boolean isPostgresFamily(String upperDbType) {
        return upperDbType.contains("POSTGRES") || upperDbType.contains("OPENGAUSS")
                || upperDbType.contains("GAUSS") || upperDbType.contains("KINGBASE")
                || upperDbType.contains("COCKROACH") || upperDbType.equals("CLOUDBERRY")
                || upperDbType.equals("KWDB") || upperDbType.equals("YUGABYTEDB")
                || upperDbType.equals("ALLOYDB") || upperDbType.equals("HIGHGO")
                || upperDbType.equals("VASTBASE");
        // QuestDB intentionally stays on the generic scanner: PGWire compatibility
        // does not imply complete PostgreSQL dollar-quote/routine semantics.
    }

    private boolean isOracleFamily(String upperDbType) {
        // 达梦(DM)/人大金仓部分兼容 Oracle 的 "/" 终止符；OceanBase Oracle 模式亦然，
        // 但 OceanBase 已归入 DELIMITER 分支，这里仅覆盖 ORACLE / DM / DAMENG。
        return upperDbType.contains("ORACLE") || upperDbType.equals("DM") || upperDbType.contains("DAMENG");
    }

    private boolean isGoBatchDialect(String upperDbType) {
        return upperDbType.contains("SQLSERVER") || upperDbType.contains("MSSQL")
                || upperDbType.contains("SYBASE");
    }

    private List<String> splitMySqlByDelimiter(String sql) {
        List<String> out = new ArrayList<>();
        String delimiter = ";";
        StringBuilder buf = new StringBuilder();
        String[] lines = sql.split("\n", -1);
        for (String line : lines) {
            Matcher m = DELIMITER_DIRECTIVE.matcher(line);
            if (m.find()) {
                delimiter = m.group(1).trim();
                continue;
            }
            buf.append(line).append('\n');
            String cur = buf.toString();
            if (endsWithDelimiter(cur, delimiter)) {
                String stmt = stripTrailingDelimiter(cur, delimiter).trim();
                if (!stmt.isEmpty()) out.add(stmt);
                buf.setLength(0);
            }
        }
        String tail = buf.toString().trim();
        if (!tail.isEmpty()) out.add(tail);
        return out;
    }

    private boolean endsWithDelimiter(String text, String delimiter) {
        if (delimiter == null || delimiter.isEmpty()) return false;
        int i = text.length() - 1;
        while (i >= 0 && Character.isWhitespace(text.charAt(i))) i--;
        int end = i + 1;
        int start = end - delimiter.length();
        if (start < 0) return false;
        return text.substring(start, end).equals(delimiter);
    }

    private String stripTrailingDelimiter(String text, String delimiter) {
        if (!endsWithDelimiter(text, delimiter)) return text;
        int i = text.length() - 1;
        while (i >= 0 && Character.isWhitespace(text.charAt(i))) i--;
        int end = i + 1;
        return text.substring(0, end - delimiter.length());
    }

    private static String readDollarQuoteTag(String sql, int start) {
        if (start >= sql.length() || sql.charAt(start) != '$') return null;
        int i = start + 1;
        while (i < sql.length()) {
            char ch = sql.charAt(i);
            if (ch == '$') return sql.substring(start, i + 1);
            if (!(Character.isLetterOrDigit(ch) || ch == '_')) return null;
            i++;
        }
        return null;
    }

    /**
     * 逐行 + 逐字节状态机：跨行维护 引号 / 注释 / dollar-quote / PL/SQL 块 状态。
     * 分号在纯净状态下切分；行注释、块注释、字符串、dollar-quote 内的分号被保护；
     * 行级终止符 {@code GO}（SQL Server）与 {@code /}（Oracle）仅在纯净状态下的独占行才生效。
     */
    private List<String> scanSplit(String upperDbType, String sql) {
        boolean oracleFamily = isOracleFamily(upperDbType);
        boolean goDialect = isGoBatchDialect(upperDbType);
        boolean postgresFamily = isPostgresFamily(upperDbType);
        boolean backslashEscape = isMySqlStringEscapeDialect(upperDbType);

        List<String> out = new ArrayList<>();
        StringBuilder buf = new StringBuilder();
        boolean inSingle = false, inDouble = false, inBacktick = false, inBlockComment = false;
        String dollarTag = null;
        boolean inPlsqlBlock = false;
        boolean statementStarted = false;

        String[] lines = sql.split("\n", -1);
        for (int li = 0; li < lines.length; li++) {
            String line = lines[li];
            boolean lastLine = (li == lines.length - 1);

            // 纯净状态：不在字符串/块注释/dollar-quote 中（PL/SQL 块不影响行级终止符）
            boolean cleanState = !inSingle && !inDouble && !inBacktick && !inBlockComment && dollarTag == null;
            if (cleanState) {
                String trimmed = line.trim();
                if (goDialect && trimmed.equalsIgnoreCase("GO")) {
                    flush(out, buf);
                    inPlsqlBlock = false;
                    statementStarted = false;
                    continue;
                }
                if (oracleFamily && trimmed.equals("/")) {
                    flush(out, buf);
                    inPlsqlBlock = false;
                    statementStarted = false;
                    continue;
                }
            }

            boolean inLineComment = false; // 行注释仅在当前物理行内有效
            for (int i = 0; i < line.length(); i++) {
                char c = line.charAt(i);

                if (dollarTag != null) {
                    if (line.startsWith(dollarTag, i)) {
                        buf.append(dollarTag);
                        i += dollarTag.length() - 1;
                        dollarTag = null;
                    } else {
                        buf.append(c);
                    }
                    continue;
                }
                if (inLineComment) { buf.append(c); continue; }
                if (inBlockComment) {
                    if (c == '*' && i + 1 < line.length() && line.charAt(i + 1) == '/') {
                        buf.append("*/");
                        i++;
                        inBlockComment = false;
                    } else {
                        buf.append(c);
                    }
                    continue;
                }
                if (inSingle) {
                    if (backslashEscape && c == '\\' && i + 1 < line.length()) {
                        buf.append(c).append(line.charAt(i + 1));
                        i++;
                        continue;
                    }
                    buf.append(c);
                    if (c == '\'') {
                        if (i + 1 < line.length() && line.charAt(i + 1) == '\'') { // '' 双写转义
                            buf.append('\'');
                            i++;
                        } else {
                            inSingle = false;
                        }
                    }
                    continue;
                }
                if (inDouble) {
                    buf.append(c);
                    if (c == '"') {
                        if (i + 1 < line.length() && line.charAt(i + 1) == '"') {
                            buf.append('"');
                            i++;
                        } else {
                            inDouble = false;
                        }
                    }
                    continue;
                }
                if (inBacktick) {
                    buf.append(c);
                    if (c == '`') inBacktick = false;
                    continue;
                }

                // ── 纯净上下文 ──
                // Oracle：语句起始处判定是否 PL/SQL 块（块内分号不切分）
                if (oracleFamily && !statementStarted && !Character.isWhitespace(c)) {
                    statementStarted = true;
                    if (PLSQL_BLOCK_START.matcher(line.substring(i)).find()) inPlsqlBlock = true;
                }
                // SQL Server：语句起始处判定是否 routine 块（块内分号不切分，只有 GO 分隔）
                if (goDialect && !statementStarted && !Character.isWhitespace(c)) {
                    statementStarted = true;
                    if (ROUTINE_HEADER.matcher(line.substring(i)).find()) inPlsqlBlock = true;
                }

                String tag = postgresFamily ? readDollarQuoteTag(line, i) : null;
                if (tag != null) {
                    dollarTag = tag;
                    buf.append(tag);
                    i += tag.length() - 1;
                    continue;
                }
                if (c == '-' && i + 1 < line.length() && line.charAt(i + 1) == '-') {
                    inLineComment = true;
                    buf.append("--");
                    i++;
                    continue;
                }
                if (c == '/' && i + 1 < line.length() && line.charAt(i + 1) == '*') {
                    inBlockComment = true;
                    buf.append("/*");
                    i++;
                    continue;
                }
                if (c == '\'') { inSingle = true; buf.append(c); continue; }
                if (c == '"') { inDouble = true; buf.append(c); continue; }
                if (c == '`') { inBacktick = true; buf.append(c); continue; }
                if (c == ';') {
                    if ((oracleFamily || goDialect) && inPlsqlBlock) { // PL/SQL 块或 SQL Server routine 块内分号不切分
                        buf.append(c);
                        continue;
                    }
                    flush(out, buf);
                    statementStarted = false;
                    continue;
                }
                buf.append(c);
            }

            if (!lastLine) buf.append('\n');
        }

        flush(out, buf);
        return out;
    }

    /** 把缓冲区当前累积作为一条语句刷出（去空白；空段丢弃），并清空缓冲区。 */
    private void flush(List<String> out, StringBuilder buf) {
        String stmt = buf.toString().trim();
        if (!stmt.isEmpty()) out.add(stmt);
        buf.setLength(0);
    }
}
