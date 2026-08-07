package com.magicsqlai.vo;

import lombok.Data;

/**
 * 创建数据库结果：服务端库创建后刷新库列表即可；SQLite 会多一条连接
 */
@Data
public class CreateDatabaseResultVO {

    private String message;

    /**
     * 仅 SQLite 新建文件库时返回新连接信息
     */
    private DataSourceVO newDataSource;
}
