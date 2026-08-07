package com.magicsqlai.service;

import com.magicsqlai.dto.backup.ConnectionBackupRestoreResult;
import lombok.Data;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 连接备份恢复：将加密备份文件解密、全量校验后，事务性写回数据源与 SSH 配置。
 * 加解密契约由 {@link ConnectionBackupCrypto} 提供。
 */
public interface ConnectionBackupRestoreService {

    /** 冲突策略：同名条目跳过，备份内引用指向目标端已存在条目 */
    String STRATEGY_SKIP = "SKIP";
    /** 冲突策略：同名条目以“原名 备份”（冲突再追加序号）改名后新建 */
    String STRATEGY_RENAME = "RENAME";
    /** 冲突策略：同名条目被备份内容覆盖更新 */
    String STRATEGY_OVERWRITE = "OVERWRITE";

    /**
     * 恢复备份。先完整解密并校验全部内容，任何无效都在写库前抛出异常（无部分写入）；
     * 校验通过后在单个事务内先恢复 sshProfiles 再恢复 dataSources，
     * 所有 secret 以目标端密钥重新加密后落库，sshProfileId 按 sourceId→targetId 映射重写；
     * 事务提交成功后清理受影响数据源的 DynamicDataSource/SshTunnel/metadata 缓存。
     *
     * @param fileBytes        备份文件字节
     * @param passphrase       解密口令
     * @param conflictStrategy SKIP/RENAME/OVERWRITE（大小写不敏感）
     * @return 恢复统计与 ID 映射
     */
    RestoreResult restore(byte[] fileBytes, char[] passphrase, String conflictStrategy);

    /**
     * 兼容导出/控制器侧的 2 参契约：未显式指定冲突策略时按 SKIP（最保守，不覆盖不新建同名）恢复，
     * 结果适配为计数型 DTO。需要 RENAME/OVERWRITE 的调用方必须使用 3 参方法。
     */
    default ConnectionBackupRestoreResult restore(byte[] envelope, char[] passphrase) {
        RestoreResult result = restore(envelope, passphrase, STRATEGY_SKIP);
        ConnectionBackupRestoreResult dto = new ConnectionBackupRestoreResult();
        dto.setDataSourcesCreated(result.getDataSourcesCreated());
        dto.setDataSourcesUpdated(result.getDataSourcesUpdated());
        dto.setDataSourcesSkipped(result.getDataSourcesSkipped());
        dto.setSshProfilesCreated(result.getSshProfilesCreated());
        dto.setSshProfilesUpdated(result.getSshProfilesUpdated());
        dto.setSshProfilesSkipped(result.getSshProfilesSkipped());
        dto.setMessages(result.getWarnings());
        return dto;
    }

    /**
     * 恢复结果。ID 映射 key 为备份内 sourceId，value 为目标库实际 id。
     * restored/skipped 为两节合计；dataSourcesXxx/sshProfilesXxx 为分节展开。
     */
    @Data
    class RestoreResult {

        /** 成功恢复的条目数（新建 + 覆盖更新，sshProfiles 与 dataSources 合计） */
        private int restored;

        /** 按 SKIP 策略跳过的条目数（两节合计） */
        private int skipped;

        /** 非致命提示（跳过、改名、覆盖、悬空 sshProfileId 等） */
        private List<String> warnings = new ArrayList<>();

        /** 数据源 sourceId → 目标端 id */
        private Map<Long, Long> dataSourceIdMap = new LinkedHashMap<>();

        /** SSH 配置 sourceId → 目标端 id */
        private Map<Long, Long> sshProfileIdMap = new LinkedHashMap<>();

        /** 备份内携带的客户端元数据，原样透传给调用方 */
        private Map<String, Object> clientMetadata = new LinkedHashMap<>();

        private int dataSourcesCreated;
        private int dataSourcesUpdated;
        private int dataSourcesSkipped;
        private int sshProfilesCreated;
        private int sshProfilesUpdated;
        private int sshProfilesSkipped;
    }
}
