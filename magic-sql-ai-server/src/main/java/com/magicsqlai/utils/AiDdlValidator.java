package com.magicsqlai.utils;

import java.util.regex.Pattern;

/** Lightweight guard for AI-generated CREATE TABLE text before it reaches UI or execution. */
public final class AiDdlValidator {

    private static final Pattern CREATE_TABLE = Pattern.compile("\\bCREATE\\s+TABLE\\b", Pattern.CASE_INSENSITIVE);

    private AiDdlValidator() {
    }

    public static void requireCompleteCreateTable(String ddl) {
        if (!isCompleteCreateTable(ddl)) {
            throw new IllegalArgumentException("AI 返回的 CREATE TABLE DDL 不完整，请重新生成");
        }
    }

    public static boolean isCompleteCreateTable(String ddl) {
        if (ddl == null || ddl.isBlank() || !CREATE_TABLE.matcher(ddl).find()) return false;
        boolean inString = false;
        char quote = 0;
        int depth = 0;
        boolean sawBody = false;
        for (int i = 0; i < ddl.length(); i++) {
            char ch = ddl.charAt(i);
            if (inString) {
                if (ch == quote) {
                    if (i + 1 < ddl.length() && ddl.charAt(i + 1) == quote && quote == '\'') {
                        i++;
                    } else {
                        inString = false;
                    }
                }
                continue;
            }
            if (ch == '\'' || ch == '"' || ch == '`') {
                inString = true;
                quote = ch;
            } else if (ch == '(') {
                depth++;
                sawBody = true;
            } else if (ch == ')') {
                if (depth == 0) return false;
                depth--;
            }
        }
        return !inString && sawBody && depth == 0;
    }
}
