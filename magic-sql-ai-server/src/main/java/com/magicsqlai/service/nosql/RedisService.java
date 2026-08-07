package com.magicsqlai.service.nosql;

import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.dto.redis.RedisExecuteRequest;
import com.magicsqlai.dto.redis.RedisKeyDetailRequest;
import com.magicsqlai.dto.redis.RedisKeyScanRequest;
import com.magicsqlai.dto.redis.RedisKeyUpdateRequest;
import com.magicsqlai.vo.NoSqlResultVO;
import com.magicsqlai.vo.redis.RedisDbInfoVO;
import com.magicsqlai.vo.redis.RedisKeyDetailVO;
import com.magicsqlai.vo.redis.RedisKeyScanResultVO;

import java.util.List;

/**
 * Redis 服务接口
 */
public interface RedisService {

    /**
     * 获取数据库列表（0-15）
     */
    List<RedisDbInfoVO> getDatabases(Long dataSourceId);

    /**
     * 扫描 Key
     */
    RedisKeyScanResultVO scanKeys(RedisKeyScanRequest request);

    /**
     * 获取 Key 详情
     */
    RedisKeyDetailVO getKeyDetail(RedisKeyDetailRequest request);

    /**
     * 更新 Key 值
     */
    RedisKeyDetailVO updateKey(RedisKeyUpdateRequest request);

    /**
     * 执行 Redis 命令
     */
    NoSqlResultVO execute(RedisExecuteRequest request);

    /**
     * 测试连接（已保存）
     */
    boolean testConnection(Long dataSourceId);

    /**
     * 测试连接（未保存）
     */
    boolean testConnection(DataSourceDTO dto);
}
