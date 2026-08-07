package com.magicsqlai.service.tool;

/**
 * 工具参数非法（对应 {@code TOOL_ARGUMENT_INVALID}）。
 *
 * <p>消息面向模型，用于让模型自修复参数，因此必须可读且不含敏感信息。
 */
public class AiToolArgumentException extends RuntimeException {

    public AiToolArgumentException(String message) {
        super(message);
    }
}
