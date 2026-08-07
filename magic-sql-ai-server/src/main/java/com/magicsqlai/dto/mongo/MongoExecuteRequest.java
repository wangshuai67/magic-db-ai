package com.magicsqlai.dto.mongo;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import lombok.Data;

/**
 * MongoDB 执行请求
 */
@Data
public class MongoExecuteRequest {

    @NotNull(message = "数据源ID不能为空")
    private Long dataSourceId;

    @NotBlank(message = "数据库名不能为空")
    private String database;

    /**
     * MongoDB Shell 风格脚本，如 db.users.find({age: {$gt: 18}})
     */
    @NotBlank(message = "脚本不能为空")
    private String script;
}
