package com.magicsqlai.dto.backup;

import com.fasterxml.jackson.databind.JsonNode;
import lombok.Data;

/**
 * 客户端侧连接元数据（标签/收藏/分组），服务端不解释其结构，原样透传进备份包。
 */
@Data
public class BackupClientMetadata {

    private JsonNode tags;

    private JsonNode favorites;

    private JsonNode groups;
}
