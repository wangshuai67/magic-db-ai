package com.magicsqlai.dto.mongo;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import lombok.Data;

/**
 * MongoDB 集合详情请求
 */
@Data
public class MongoCollectionDetailRequest {

    @NotNull(message = "数据源ID不能为空")
    private Long dataSourceId;

    @NotBlank(message = "数据库名不能为空")
    private String database;

    @NotBlank(message = "集合名不能为空")
    private String collection;
}
