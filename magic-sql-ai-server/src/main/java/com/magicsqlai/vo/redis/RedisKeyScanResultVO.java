package com.magicsqlai.vo.redis;

import lombok.Data;

import java.util.List;

/**
 * Redis Key 扫描结果
 */
@Data
public class RedisKeyScanResultVO {

    /**
     * Key 列表
     */
    private List<RedisKeyInfoVO> keys;

    /**
     * 下一页游标，0 表示扫描结束
     */
    private Long cursor;

    /**
     * 是否扫描完成
     */
    private Boolean finished;
}
