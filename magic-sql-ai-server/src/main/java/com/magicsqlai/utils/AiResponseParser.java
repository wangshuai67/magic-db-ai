package com.magicsqlai.utils;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Normalizes model output across OpenAI-compatible providers.
 */
public final class AiResponseParser {

    private static final Pattern FENCED_BLOCK_PATTERN = Pattern.compile("```([a-zA-Z0-9_-]*)\\s*\\R?(.*?)\\s*```", Pattern.DOTALL);
    private static final Pattern MARKDOWN_HEADING_PATTERN = Pattern.compile("(?m)^\\s{0,3}#{1,6}\\s*");
    private static final ObjectMapper OBJECT_MAPPER = new ObjectMapper();
    private static final Set<String> SQL_VALUE_KEYS = Set.of("sql", "query", "statement", "ddl", "fixedSql", "optimizedSql", "command");

    private AiResponseParser() {
    }

    public static String extractCode(String response, boolean isMongo, boolean isRedis) {
        String normalized = normalize(response);
        if (normalized.isEmpty()) {
            return "";
        }

        if (isMongo) {
            String js = findFencedBlock(normalized, Set.of("javascript", "js", "mongodb"));
            if (!js.isEmpty()) {
                return js;
            }
        } else if (!isRedis) {
            String sql = findFencedBlock(normalized, Set.of("sql"));
            if (!sql.isEmpty()) {
                return sql;
            }
            String jsonSql = extractJsonStringValue(normalized, SQL_VALUE_KEYS);
            if (!jsonSql.isEmpty()) {
                return jsonSql;
            }
        }

        String generic = findGenericCodeBlock(normalized);
        if (!generic.isEmpty()) {
            return generic;
        }
        if (isRedis) {
            return filterRedisCommands(normalized);
        }
        return normalized;
    }

    public static String extractJsonArray(String response) {
        String normalized = normalize(response);
        if (normalized.isEmpty()) {
            return "[]";
        }

        String jsonBlock = findFencedBlock(normalized, Set.of("json", "jsonc"));
        String json = !jsonBlock.isEmpty() ? jsonBlock : normalized;
        int arrayStart = json.indexOf('[');
        while (arrayStart >= 0) {
            int arrayEnd = findMatchingJsonEnd(json, arrayStart, '[', ']');
            if (arrayEnd > arrayStart) {
                return json.substring(arrayStart, arrayEnd + 1).trim();
            }
            arrayStart = json.indexOf('[', arrayStart + 1);
        }
        return "[]";
    }

    public static String extractJsonObject(String response) {
        String normalized = normalize(response);
        if (normalized.isEmpty()) {
            return "{}";
        }

        String jsonBlock = findFencedBlock(normalized, Set.of("json", "jsonc"));
        String json = !jsonBlock.isEmpty() ? jsonBlock : normalized;
        int objectStart = json.indexOf('{');
        while (objectStart >= 0) {
            int objectEnd = findMatchingJsonEnd(json, objectStart, '{', '}');
            if (objectEnd > objectStart) {
                return json.substring(objectStart, objectEnd + 1).trim();
            }
            objectStart = json.indexOf('{', objectStart + 1);
        }
        return "{}";
    }

    public static String extractExplanation(String response) {
        String normalized = normalize(response);
        if (normalized.isEmpty()) {
            return "";
        }
        String text = FENCED_BLOCK_PATTERN.matcher(normalized).replaceAll("");
        text = MARKDOWN_HEADING_PATTERN.matcher(text).replaceAll("");
        String[] lines = text.split("\\r?\\n");
        StringBuilder explanation = new StringBuilder();
        for (String line : lines) {
            String trimmed = line.trim();
            if (trimmed.isEmpty() || trimmed.startsWith("```")) {
                continue;
            }
            if (explanation.length() > 0) {
                explanation.append("\n");
            }
            explanation.append(trimmed);
        }
        return explanation.toString().trim();
    }

    public static String filterRedisCommands(String response) {
        String[] lines = normalize(response).split("\\r?\\n");
        StringBuilder sb = new StringBuilder();
        for (String line : lines) {
            String trimmed = line.trim();
            if (trimmed.isEmpty() || trimmed.startsWith("#") || trimmed.startsWith("-") || trimmed.startsWith("*")) {
                continue;
            }
            if (trimmed.length() > 50 && trimmed.matches(".*[\\u4e00-\\u9fa5].*")) {
                continue;
            }
            sb.append(trimmed).append("\n");
        }
        return sb.toString().trim();
    }

    private static String findFencedBlock(String response, Set<String> languages) {
        Matcher matcher = FENCED_BLOCK_PATTERN.matcher(response);
        while (matcher.find()) {
            String language = matcher.group(1).toLowerCase(Locale.ROOT);
            if (languages.contains(language)) {
                return matcher.group(2).trim();
            }
        }
        return "";
    }

    private static String findGenericCodeBlock(String response) {
        Matcher matcher = FENCED_BLOCK_PATTERN.matcher(response);
        while (matcher.find()) {
            String language = matcher.group(1).trim();
            String code = matcher.group(2).trim();
            if (language.isEmpty()) {
                return code;
            }
            String lower = language.toLowerCase(Locale.ROOT);
            if (!Set.of("json", "jsonc", "markdown", "md").contains(lower)) {
                return code;
            }
        }
        return "";
    }

    private static String extractJsonStringValue(String response, Set<String> keys) {
        String object = extractJsonObject(response);
        if ("{}".equals(object)) {
            return "";
        }
        try {
            JsonNode root = OBJECT_MAPPER.readTree(object);
            String value = findFirstText(root, keys);
            return value == null ? "" : value.trim();
        } catch (Exception ignored) {
            return "";
        }
    }

    private static String findFirstText(JsonNode node, Set<String> keys) {
        if (node == null || node.isNull()) {
            return null;
        }
        if (node.isObject()) {
            for (String key : keys) {
                JsonNode value = node.get(key);
                if (value != null && value.isTextual() && !value.asText().isBlank()) {
                    return value.asText();
                }
            }
            for (JsonNode child : node) {
                String value = findFirstText(child, keys);
                if (value != null && !value.isBlank()) {
                    return value;
                }
            }
        } else if (node.isArray()) {
            for (JsonNode child : node) {
                String value = findFirstText(child, keys);
                if (value != null && !value.isBlank()) {
                    return value;
                }
            }
        }
        return null;
    }

    private static int findMatchingJsonEnd(String text, int start, char open, char close) {
        boolean inString = false;
        boolean escaped = false;
        int depth = 0;
        for (int i = start; i < text.length(); i++) {
            char ch = text.charAt(i);
            if (escaped) {
                escaped = false;
                continue;
            }
            if (ch == '\\' && inString) {
                escaped = true;
                continue;
            }
            if (ch == '"') {
                inString = !inString;
                continue;
            }
            if (inString) {
                continue;
            }
            if (ch == open) {
                depth++;
            } else if (ch == close) {
                depth--;
                if (depth == 0) {
                    return i;
                }
            }
        }
        return -1;
    }

    private static String normalize(String response) {
        return response == null ? "" : response.trim();
    }
}
