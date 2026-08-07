package com.magicsqlai.vo;

import lombok.Data;

import java.util.List;

/**
 * 连接导入结果
 */
@Data
public class ImportResultVO {
    /**
     * 导入成功数量
     */
    private int success;

    /**
     * 导入失败数量
     */
    private int failed;

    /**
     * 失败原因列表
     */
    private List<String> errors;

    /**
     * 成功连接名称列表
     */
    private List<String> names;
}