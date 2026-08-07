package com.magicsqlai.service.nosql;

import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.dto.mongo.MongoCollectionDetailRequest;
import com.magicsqlai.dto.mongo.MongoCollectionRequest;
import com.magicsqlai.dto.mongo.MongoExecuteRequest;
import com.magicsqlai.vo.NoSqlResultVO;
import com.magicsqlai.vo.mongo.CollectionInfoVO;

import java.util.List;

/**
 * MongoDB 服务接口
 */
public interface MongoService {

    /**
     * 获取数据库列表
     */
    List<String> getDatabases(Long dataSourceId);

    /**
     * 获取集合列表
     */
    List<String> getCollections(Long dataSourceId, String database);

    /**
     * 获取集合详情（索引 + 示例字段）
     */
    CollectionInfoVO getCollectionInfo(MongoCollectionDetailRequest request);

    /**
     * 执行 MongoDB Shell 脚本
     */
    NoSqlResultVO execute(MongoExecuteRequest request);

    /**
     * 测试连接（已保存）
     */
    boolean testConnection(Long dataSourceId);

    /**
     * 测试连接（未保存）
     */
    boolean testConnection(DataSourceDTO dto);
}
