package com.magicsqlai.entity;

import com.baomidou.mybatisplus.annotation.*;
import lombok.Data;

import java.time.LocalDateTime;

/**
 * SQL执行历史实体
 */
@Data
@TableName("sql_history")
public class SqlHistory {

    @TableId(type = IdType.AUTO)
    private Long id;

    /**
     * 数据源ID
     */
    private Long dataSourceId;

    /**
     * 数据库名
     */
    private String databaseName;

    /**
     * SQL内容
     */
    private String sqlContent;

    /**
     * 执行耗时(ms)
     */
    private Integer executionTime;

    /**
     * 返回行数
     */
    private Integer rowCount;

    /**
     * 状态: 0-失败 1-成功
     */
    private Integer status;

    /**
     * 错误信息
     */
    private String errorMessage;

    /**
     * 逻辑删除
     */
    @TableLogic
    private Integer deleted;

    /**
     * 创建时间
     */
    @TableField(fill = FieldFill.INSERT)
    private LocalDateTime createTime;
}
