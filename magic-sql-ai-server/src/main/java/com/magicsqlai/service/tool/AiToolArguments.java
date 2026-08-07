package com.magicsqlai.service.tool;

import com.fasterxml.jackson.databind.JsonNode;

/**
 * 工具参数读取与校验工具类。
 *
 * <p>统一「缺失」和「类型错误」的报错口径，所有报错都抛 {@link AiToolArgumentException}，
 * 由 Registry 映射为 {@code TOOL_ARGUMENT_INVALID} 后回传模型自修复。
 */
public final class AiToolArguments {

    private AiToolArguments() {
    }

    /**
     * 必填字符串。
     */
    public static String requiredString(JsonNode arguments, String field) {
        JsonNode node = arguments == null ? null : arguments.get(field);
        if (node == null || node.isNull()) {
            throw new AiToolArgumentException("缺少必填参数 " + field);
        }
        if (!node.isTextual()) {
            throw new AiToolArgumentException("参数 " + field + " 必须是字符串");
        }
        String value = node.asText();
        if (value.isBlank()) {
            throw new AiToolArgumentException("参数 " + field + " 不能为空");
        }
        return value.trim();
    }

    /**
     * 可选字符串，缺失或空白返回 {@code defaultValue}。
     */
    public static String optionalString(JsonNode arguments, String field, String defaultValue) {
        JsonNode node = arguments == null ? null : arguments.get(field);
        if (node == null || node.isNull()) {
            return defaultValue;
        }
        if (!node.isTextual()) {
            throw new AiToolArgumentException("参数 " + field + " 必须是字符串");
        }
        String value = node.asText().trim();
        return value.isEmpty() ? defaultValue : value;
    }

    /**
     * 可选整数，带上下界裁剪。非整数类型（含字符串数字、小数）直接拒绝，避免模型用错类型时静默通过。
     */
    public static int optionalInt(JsonNode arguments, String field, int defaultValue, int min, int max) {
        JsonNode node = arguments == null ? null : arguments.get(field);
        if (node == null || node.isNull()) {
            return defaultValue;
        }
        if (!node.isIntegralNumber()) {
            throw new AiToolArgumentException("参数 " + field + " 必须是整数");
        }
        long value = node.asLong();
        if (value < min) {
            throw new AiToolArgumentException("参数 " + field + " 不能小于 " + min);
        }
        return (int) Math.min(value, max);
    }
}
