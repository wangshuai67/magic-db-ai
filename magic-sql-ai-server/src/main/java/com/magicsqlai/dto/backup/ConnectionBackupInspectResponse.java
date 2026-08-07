package com.magicsqlai.dto.backup;

import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;

/**
 * 备份预览（inspect）结果：只解密校验，不写库。
 */
@Data
public class ConnectionBackupInspectResponse {

    private String appVersion;

    private String exportedAt;

    private Integer dataSourceCount;

    private Integer sshProfileCount;

    /** clientMetadata.tags 的键数量，无则为 0 */
    private Integer tagCount;

    /** clientMetadata.favorites 的元素数量，无则为 0 */
    private Integer favoriteCount;

    /** clientMetadata.groups 的键数量，无则为 0 */
    private Integer groupCount;

    /** 内层 payload JSON 明文的 SHA-256（hex），供恢复前比对 */
    private String fingerprint;

    /** 与当前库的冲突预览（按名称匹配） */
    private List<ConflictItem> conflicts;

    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    public static class ConflictItem {

        /** DATASOURCE / SSH_PROFILE */
        private String type;

        private String name;

        private Long existingId;

        private String conflictType;
    }
}
