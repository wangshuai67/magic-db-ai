package com.magicsqlai.utils;

import com.magicsqlai.enums.DbTypeEnum;

import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/**
 * Applies the selected schema to simple SQL Server table references.
 */
public final class SqlServerSchemaQualifier {

    private SqlServerSchemaQualifier() {
    }

    public static String qualify(String sql, String dbType, String schemaName) {
        if (sql == null || schemaName == null || schemaName.isBlank()) {
            return sql;
        }
        if (!isSqlServer(dbType)) {
            return sql;
        }

        Set<String> cteNames = collectLeadingCteNames(sql);
        StringBuilder out = new StringBuilder(sql.length() + 32);
        int i = 0;
        while (i < sql.length()) {
            char c = sql.charAt(i);
            if (isSingleLineCommentStart(sql, i)) {
                int end = findSingleLineCommentEnd(sql, i);
                out.append(sql, i, end);
                i = end;
                continue;
            }
            if (isBlockCommentStart(sql, i)) {
                int end = findBlockCommentEnd(sql, i);
                out.append(sql, i, end);
                i = end;
                continue;
            }
            if (c == '\'') {
                int end = findQuotedEnd(sql, i, '\'');
                out.append(sql, i, end);
                i = end;
                continue;
            }
            if (c == '"') {
                int end = findQuotedEnd(sql, i, '"');
                out.append(sql, i, end);
                i = end;
                continue;
            }
            if (c == '[') {
                int end = findBracketEnd(sql, i);
                out.append(sql, i, end);
                i = end;
                continue;
            }

            String keyword = readTableKeyword(sql, i);
            if (keyword == null) {
                out.append(c);
                i++;
                continue;
            }

            int keywordEnd = i + keyword.length();
            out.append(sql, i, keywordEnd);
            int objectStart = appendWhitespace(sql, keywordEnd, out);
            if (objectStart >= sql.length() || sql.charAt(objectStart) == '(') {
                i = objectStart;
                continue;
            }

            Identifier identifier = readIdentifierPath(sql, objectStart);
            if (identifier == null || shouldSkip(identifier, cteNames)) {
                i = objectStart;
                continue;
            }

            out.append(qualifyIdentifier(schemaName, identifier));
            i = identifier.end();
        }
        return out.toString();
    }

    private static boolean isSqlServer(String dbType) {
        if (dbType == null) {
            return false;
        }
        try {
            return DbTypeEnum.fromName(dbType) == DbTypeEnum.SQLSERVER;
        } catch (IllegalArgumentException e) {
            return "SQLSERVER".equalsIgnoreCase(dbType) || "SQL SERVER".equalsIgnoreCase(dbType);
        }
    }

    private static String readTableKeyword(String sql, int index) {
        if (matchesKeyword(sql, index, "FROM")) {
            return sql.substring(index, index + 4);
        }
        if (matchesKeyword(sql, index, "JOIN")) {
            return sql.substring(index, index + 4);
        }
        return null;
    }

    private static boolean matchesKeyword(String sql, int index, String keyword) {
        int end = index + keyword.length();
        if (end > sql.length() || !sql.regionMatches(true, index, keyword, 0, keyword.length())) {
            return false;
        }
        return (index == 0 || !isIdentifierChar(sql.charAt(index - 1)))
                && (end == sql.length() || !isIdentifierChar(sql.charAt(end)));
    }

    private static int appendWhitespace(String sql, int index, StringBuilder out) {
        int i = index;
        while (i < sql.length() && Character.isWhitespace(sql.charAt(i))) {
            out.append(sql.charAt(i));
            i++;
        }
        return i;
    }

    private static Identifier readIdentifierPath(String sql, int start) {
        int i = start;
        StringBuilder raw = new StringBuilder();
        int parts = 0;
        String firstPart = null;

        while (i < sql.length()) {
            Part part = readIdentifierPart(sql, i);
            if (part == null) {
                break;
            }
            if (parts == 0) {
                firstPart = part.unquoted();
            }
            raw.append(sql, i, part.end());
            i = part.end();
            parts++;

            int dotStart = i;
            while (i < sql.length() && Character.isWhitespace(sql.charAt(i))) {
                i++;
            }
            if (i >= sql.length() || sql.charAt(i) != '.') {
                i = dotStart;
                break;
            }
            raw.append(sql, dotStart, i + 1);
            i++;
            while (i < sql.length() && Character.isWhitespace(sql.charAt(i))) {
                raw.append(sql.charAt(i));
                i++;
            }
        }

        if (parts == 0) {
            return null;
        }
        return new Identifier(raw.toString(), firstPart, parts, i);
    }

    private static Part readIdentifierPart(String sql, int start) {
        if (start >= sql.length()) {
            return null;
        }
        char c = sql.charAt(start);
        if (c == '[') {
            int end = findBracketEnd(sql, start);
            if (end <= start + 1) {
                return null;
            }
            return new Part(unquoteBracket(sql.substring(start, end)), end);
        }
        if (c == '"') {
            int end = findQuotedEnd(sql, start, '"');
            if (end <= start + 1) {
                return null;
            }
            return new Part(sql.substring(start + 1, end - 1).replace("\"\"", "\""), end);
        }
        if (!isIdentifierStart(c)) {
            return null;
        }
        int i = start + 1;
        while (i < sql.length() && isIdentifierChar(sql.charAt(i))) {
            i++;
        }
        return new Part(sql.substring(start, i), i);
    }

    private static boolean shouldSkip(Identifier identifier, Set<String> cteNames) {
        String first = identifier.firstPart();
        if (first == null || first.isBlank()) {
            return true;
        }
        if (identifier.parts() > 1) {
            return true;
        }
        if (first.startsWith("#") || first.startsWith("@")) {
            return true;
        }
        return cteNames.contains(first.toLowerCase(Locale.ROOT));
    }

    private static String qualifyIdentifier(String schemaName, Identifier identifier) {
        return SqlIdentifierUtils.quoteId(schemaName, "SQLSERVER")
                + "."
                + SqlIdentifierUtils.quoteId(identifier.firstPart(), "SQLSERVER");
    }

    private static Set<String> collectLeadingCteNames(String sql) {
        Set<String> names = new HashSet<>();
        int i = skipWhitespaceAndComments(sql, 0);
        if (!matchesKeyword(sql, i, "WITH")) {
            return names;
        }
        i += 4;
        while (i < sql.length()) {
            i = skipWhitespaceAndComments(sql, i);
            Identifier name = readIdentifierPath(sql, i);
            if (name == null || name.parts() != 1) {
                return names;
            }
            names.add(name.firstPart().toLowerCase(Locale.ROOT));
            i = name.end();
            i = skipWhitespaceAndComments(sql, i);
            if (i < sql.length() && sql.charAt(i) == '(') {
                i = findBalancedEnd(sql, i);
                i = skipWhitespaceAndComments(sql, i);
            }
            if (!matchesKeyword(sql, i, "AS")) {
                return names;
            }
            i += 2;
            i = skipWhitespaceAndComments(sql, i);
            if (i >= sql.length() || sql.charAt(i) != '(') {
                return names;
            }
            i = findBalancedEnd(sql, i);
            i = skipWhitespaceAndComments(sql, i);
            if (i >= sql.length() || sql.charAt(i) != ',') {
                return names;
            }
            i++;
        }
        return names;
    }

    private static int skipWhitespaceAndComments(String sql, int index) {
        int i = index;
        while (i < sql.length()) {
            if (Character.isWhitespace(sql.charAt(i))) {
                i++;
            } else if (isSingleLineCommentStart(sql, i)) {
                i = findSingleLineCommentEnd(sql, i);
            } else if (isBlockCommentStart(sql, i)) {
                i = findBlockCommentEnd(sql, i);
            } else {
                break;
            }
        }
        return i;
    }

    private static int findBalancedEnd(String sql, int start) {
        int depth = 0;
        int i = start;
        while (i < sql.length()) {
            char c = sql.charAt(i);
            if (isSingleLineCommentStart(sql, i)) {
                i = findSingleLineCommentEnd(sql, i);
                continue;
            }
            if (isBlockCommentStart(sql, i)) {
                i = findBlockCommentEnd(sql, i);
                continue;
            }
            if (c == '\'') {
                i = findQuotedEnd(sql, i, '\'');
                continue;
            }
            if (c == '"') {
                i = findQuotedEnd(sql, i, '"');
                continue;
            }
            if (c == '[') {
                i = findBracketEnd(sql, i);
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
            i++;
        }
        return sql.length();
    }

    private static boolean isSingleLineCommentStart(String sql, int index) {
        return index + 1 < sql.length() && sql.charAt(index) == '-' && sql.charAt(index + 1) == '-';
    }

    private static int findSingleLineCommentEnd(String sql, int start) {
        int end = sql.indexOf('\n', start + 2);
        return end < 0 ? sql.length() : end + 1;
    }

    private static boolean isBlockCommentStart(String sql, int index) {
        return index + 1 < sql.length() && sql.charAt(index) == '/' && sql.charAt(index + 1) == '*';
    }

    private static int findBlockCommentEnd(String sql, int start) {
        int end = sql.indexOf("*/", start + 2);
        return end < 0 ? sql.length() : end + 2;
    }

    private static int findQuotedEnd(String sql, int start, char quote) {
        int i = start + 1;
        while (i < sql.length()) {
            if (sql.charAt(i) == quote) {
                if (i + 1 < sql.length() && sql.charAt(i + 1) == quote) {
                    i += 2;
                    continue;
                }
                return i + 1;
            }
            i++;
        }
        return sql.length();
    }

    private static int findBracketEnd(String sql, int start) {
        int i = start + 1;
        while (i < sql.length()) {
            if (sql.charAt(i) == ']') {
                if (i + 1 < sql.length() && sql.charAt(i + 1) == ']') {
                    i += 2;
                    continue;
                }
                return i + 1;
            }
            i++;
        }
        return sql.length();
    }

    private static String unquoteBracket(String text) {
        if (text.length() >= 2 && text.startsWith("[") && text.endsWith("]")) {
            return text.substring(1, text.length() - 1).replace("]]", "]");
        }
        return text;
    }

    private static boolean isIdentifierStart(char c) {
        return Character.isLetter(c) || c == '_' || c == '#' || c == '@';
    }

    private static boolean isIdentifierChar(char c) {
        return Character.isLetterOrDigit(c) || c == '_' || c == '$' || c == '#' || c == '@';
    }

    private record Identifier(String raw, String firstPart, int parts, int end) {
    }

    private record Part(String unquoted, int end) {
    }
}
