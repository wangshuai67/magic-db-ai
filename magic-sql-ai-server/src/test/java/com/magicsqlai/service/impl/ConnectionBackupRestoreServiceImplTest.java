package com.magicsqlai.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.entity.SshProfile;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.mapper.SshProfileMapper;
import com.magicsqlai.service.ConnectionBackupCrypto;
import com.magicsqlai.service.ConnectionBackupRestoreService;
import com.magicsqlai.service.ConnectionBackupRestoreService.RestoreResult;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.DataSourceResourceCleanupService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.boot.test.mock.mockito.SpyBean;
import org.springframework.test.context.ActiveProfiles;

import java.nio.charset.StandardCharsets;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@SpringBootTest
@ActiveProfiles("test")
class ConnectionBackupRestoreServiceImplTest {

    @Autowired
    private ConnectionBackupRestoreService restoreService;

    @Autowired
    private DataSourceMapper dataSourceMapper;

    @Autowired
    private SshProfileMapper sshProfileMapper;

    @Autowired
    private DataSourcePasswordCrypto passwordCrypto;

    @MockBean
    private ConnectionBackupCrypto backupCrypto;

    @SpyBean
    private DataSourceResourceCleanupService resourceCleanupService;

    private static final byte[] FILE_BYTES = "backup-file".getBytes(StandardCharsets.UTF_8);
    private static final char[] PASSPHRASE = "test-passphrase".toCharArray();

    // ---------- 基础恢复：事务写入 + ID remap + 目标端重加密 ----------

    @Test
    void shouldRestoreProfilesAndDataSourcesWithRemapAndReencryption() {
        long suffix = System.nanoTime();
        String profileName = "ut-rst-profile-" + suffix;
        String dsName = "ut-rst-ds-" + suffix;
        String json = payload(profileEntry(501, profileName, "192.0.2.1", "sshuser", "plain-ssh-pw"),
                dataSourceEntry(9001, dsName, "db-host", "db-pw", 501), "{\"app\":\"test\"}");
        when(backupCrypto.decryptBackup(any(byte[].class), any(char[].class))).thenReturn(json);

        RestoreResult result = restoreService.restore(FILE_BYTES, PASSPHRASE, "SKIP");

        assertEquals(2, result.getRestored());
        assertEquals(0, result.getSkipped());
        assertEquals("test", result.getClientMetadata().get("app"));

        Long targetProfileId = result.getSshProfileIdMap().get(501L);
        Long targetDsId = result.getDataSourceIdMap().get(9001L);
        assertNotNull(targetProfileId);
        assertNotNull(targetDsId);

        SshProfile profile = sshProfileMapper.selectById(targetProfileId);
        assertEquals(profileName, profile.getName());
        assertTrue(profile.getPassword().startsWith("enc:"), "落库前必须用目标端密钥重加密");
        assertEquals("plain-ssh-pw", passwordCrypto.decryptIfPresent(profile.getPassword()));

        DataSource ds = dataSourceMapper.selectById(targetDsId);
        assertEquals(dsName, ds.getName());
        assertEquals("db-host", ds.getHost());
        assertEquals(targetProfileId, ds.getSshProfileId(), "sshProfileId 必须按 sourceId→targetId 映射重写");
        assertTrue(ds.getPassword().startsWith("enc:"));
        assertEquals("db-pw", passwordCrypto.decryptIfPresent(ds.getPassword()));
    }

    // ---------- 冲突策略 ----------

    @Test
    void shouldSkipOnNameConflict() {
        long suffix = System.nanoTime();
        String profileName = "ut-skip-profile-" + suffix;
        String dsName = "ut-skip-ds-" + suffix;
        SshProfile existingProfile = insertProfile(profileName, "old-ssh-host");
        DataSource existingDs = insertDataSource(dsName, "old-db-host");

        String json = payload(profileEntry(501, profileName, "new-ssh-host", "u", "pw"),
                dataSourceEntry(9001, dsName, "new-db-host", "db-pw", null), null);
        when(backupCrypto.decryptBackup(any(byte[].class), any(char[].class))).thenReturn(json);

        RestoreResult result = restoreService.restore(FILE_BYTES, PASSPHRASE, "skip");

        assertEquals(0, result.getRestored());
        assertEquals(2, result.getSkipped());
        assertEquals(existingProfile.getId(), result.getSshProfileIdMap().get(501L));
        assertEquals(existingDs.getId(), result.getDataSourceIdMap().get(9001L));
        assertEquals("old-ssh-host", sshProfileMapper.selectById(existingProfile.getId()).getHost());
        assertEquals("old-db-host", dataSourceMapper.selectById(existingDs.getId()).getHost());
    }

    @Test
    void shouldRenameOnConflict() {
        long suffix = System.nanoTime();
        String profileName = "ut-rename-profile-" + suffix;
        String dsName = "ut-rename-ds-" + suffix;
        SshProfile existingProfile = insertProfile(profileName, "old-ssh-host");
        DataSource existingDs = insertDataSource(dsName, "old-db-host");

        String json = payload(profileEntry(501, profileName, "new-ssh-host", "u", "pw"),
                dataSourceEntry(9001, dsName, "new-db-host", "db-pw", 501), null);
        when(backupCrypto.decryptBackup(any(byte[].class), any(char[].class))).thenReturn(json);

        RestoreResult result = restoreService.restore(FILE_BYTES, PASSPHRASE, "RENAME");

        assertEquals(2, result.getRestored());
        assertEquals(0, result.getSkipped());

        Long newProfileId = result.getSshProfileIdMap().get(501L);
        Long newDsId = result.getDataSourceIdMap().get(9001L);
        assertNotEquals(existingProfile.getId(), newProfileId);
        assertNotEquals(existingDs.getId(), newDsId);

        SshProfile renamed = sshProfileMapper.selectById(newProfileId);
        assertEquals(profileName + " 备份", renamed.getName());
        assertEquals("new-ssh-host", renamed.getHost());
        DataSource renamedDs = dataSourceMapper.selectById(newDsId);
        assertEquals(dsName + " 备份", renamedDs.getName());
        assertEquals(newProfileId, renamedDs.getSshProfileId(), "改名新建的 profile 也要正确回填引用");

        // 原条目不受影响
        assertEquals("old-ssh-host", sshProfileMapper.selectById(existingProfile.getId()).getHost());
        assertEquals("old-db-host", dataSourceMapper.selectById(existingDs.getId()).getHost());
    }

    @Test
    void shouldOverwriteOnConflictAndCleanupCacheAfterCommit() {
        long suffix = System.nanoTime();
        String profileName = "ut-ow-profile-" + suffix;
        String dsName = "ut-ow-ds-" + suffix;
        SshProfile existingProfile = insertProfile(profileName, "old-ssh-host");
        DataSource existingDs = insertDataSource(dsName, "old-db-host");

        String json = payload(profileEntry(501, profileName, "new-ssh-host", "u", "new-ssh-pw"),
                dataSourceEntry(9001, dsName, "new-db-host", "new-db-pw", 501), null);
        when(backupCrypto.decryptBackup(any(byte[].class), any(char[].class))).thenReturn(json);

        RestoreResult result = restoreService.restore(FILE_BYTES, PASSPHRASE, "OVERWRITE");

        assertEquals(2, result.getRestored());
        assertEquals(existingProfile.getId(), result.getSshProfileIdMap().get(501L));
        assertEquals(existingDs.getId(), result.getDataSourceIdMap().get(9001L));

        SshProfile profile = sshProfileMapper.selectById(existingProfile.getId());
        assertEquals("new-ssh-host", profile.getHost());
        assertEquals("new-ssh-pw", passwordCrypto.decryptIfPresent(profile.getPassword()));

        DataSource ds = dataSourceMapper.selectById(existingDs.getId());
        assertEquals("new-db-host", ds.getHost());
        assertEquals(existingProfile.getId(), ds.getSshProfileId());
        assertEquals("new-db-pw", passwordCrypto.decryptIfPresent(ds.getPassword()));

        // 提交成功后必须清理受影响数据源的连接/隧道/元数据缓存
        verify(resourceCleanupService, atLeastOnce()).cleanup(eq(existingDs.getId()));
    }

    // ---------- 校验失败：写库前失败，无部分写入 ----------

    @Test
    void shouldFailBeforeAnyWriteWhenPayloadHasInvalidEntry() {
        long suffix = System.nanoTime();
        String validName = "ut-invalid-ds-" + suffix;
        // 第二条 dataSource 缺 name —— 全量校验必须在写库前失败
        String json = "{\"format\":\"magicdb-backup-payload\",\"version\":1,"
                + "\"sshProfiles\":[],"
                + "\"dataSources\":[" + dataSourceEntry(9001, validName, "h1", "pw", null)
                + ",{\"sourceId\":9002,\"dbType\":\"MYSQL\",\"host\":\"h2\"}]}";
        when(backupCrypto.decryptBackup(any(byte[].class), any(char[].class))).thenReturn(json);

        BusinessException ex = assertThrows(BusinessException.class,
                () -> restoreService.restore(FILE_BYTES, PASSPHRASE, "SKIP"));
        assertTrue(ex.getMessage().contains("校验失败"));
        assertEquals(0, countDataSourcesByName(validName), "校验失败不允许部分写入");
    }

    @Test
    void shouldRejectBadFormatVersionStrategyAndDecryptFailure() {
        when(backupCrypto.decryptBackup(any(byte[].class), any(char[].class)))
                .thenReturn("{\"format\":\"other\",\"version\":1}");
        assertThrows(BusinessException.class,
                () -> restoreService.restore(FILE_BYTES, PASSPHRASE, "SKIP"));

        when(backupCrypto.decryptBackup(any(byte[].class), any(char[].class)))
                .thenReturn("{\"format\":\"magicdb-backup-payload\",\"version\":2}");
        assertThrows(BusinessException.class,
                () -> restoreService.restore(FILE_BYTES, PASSPHRASE, "SKIP"));

        when(backupCrypto.decryptBackup(any(byte[].class), any(char[].class)))
                .thenReturn(payload("[]", "[]", null));
        assertThrows(BusinessException.class,
                () -> restoreService.restore(FILE_BYTES, PASSPHRASE, "MERGE"));

        // 解密抛错也必须原样失败且不写库
        long suffix = System.nanoTime();
        String dsName = "ut-decrypt-fail-ds-" + suffix;
        when(backupCrypto.decryptBackup(any(byte[].class), any(char[].class)))
                .thenThrow(new RuntimeException("bad passphrase"));
        BusinessException ex = assertThrows(BusinessException.class,
                () -> restoreService.restore(FILE_BYTES, PASSPHRASE, "SKIP"));
        assertTrue(ex.getMessage().contains("解密失败"));
        assertEquals(0, countDataSourcesByName(dsName));
    }

    @Test
    void shouldCanonicalizeLegacyMongoBackupsAndRemoveJdbcBinding() {
        String[] aliases = {"MONGODB", "MongoDB", "MongoDB Native"};
        for (int index = 0; index < aliases.length; index++) {
            long sourceId = 9100L + index;
            String dsName = "ut-restore-mongo-" + index + "-" + System.nanoTime();
            String entry = "{\"sourceId\":" + sourceId + ",\"name\":\"" + dsName
                    + "\",\"dbType\":\"" + aliases[index] + "\",\"host\":\"mongo-host\","
                    + "\"port\":27017,\"databaseName\":\"admin\",\"username\":\"mongo-user\","
                    + "\"password\":\"mongo-password\",\"properties\":\"{\\\"authDatabase\\\":\\\"admin\\\"}\","
                    + "\"url\":\"jdbc:mongodb://legacy\",\"driverClass\":\"com.mongodb.jdbc.MongoDriver\","
                    + "\"driverKey\":\"mongodb\"}";
            when(backupCrypto.decryptBackup(any(byte[].class), any(char[].class)))
                    .thenReturn(payload(null, entry, null));

            RestoreResult result = restoreService.restore(FILE_BYTES, PASSPHRASE, "SKIP");

            DataSource restored = dataSourceMapper.selectById(result.getDataSourceIdMap().get(sourceId));
            assertEquals("MONGODB_NATIVE", restored.getDbType());
            assertEquals("mongo-host", restored.getHost());
            assertEquals(27017, restored.getPort());
            assertEquals("admin", restored.getDatabaseName());
            assertEquals("mongo-user", restored.getUsername());
            assertEquals("mongo-password", passwordCrypto.decryptIfPresent(restored.getPassword()));
            assertEquals("{\"authDatabase\":\"admin\"}", restored.getProperties());
            assertEquals("", restored.getUrl());
            assertEquals("", restored.getDriverClass());
            assertNull(restored.getDriverKey());
        }
    }

    @Test
    void shouldClearReservedH2BindingWhileRestoringLegacyBackup() {
        long suffix = System.nanoTime();
        String dsName = "ut-restore-h2-" + suffix;
        String entry = "{\"sourceId\":9001,\"name\":\"" + dsName
                + "\",\"dbType\":\"H2\",\"url\":\"jdbc:h2:mem:restored\","
                + "\"driverClass\":\"org.h2.Driver\",\"driverKey\":\"h2\",\"username\":\"sa\"}";
        when(backupCrypto.decryptBackup(any(byte[].class), any(char[].class)))
                .thenReturn(payload(null, entry, null));

        RestoreResult result = restoreService.restore(FILE_BYTES, PASSPHRASE, "SKIP");

        Long id = result.getDataSourceIdMap().get(9001L);
        assertNotNull(id);
        assertNull(dataSourceMapper.selectById(id).getDriverKey());
    }

    @Test
    void shouldClearPreviousDriverBindingWhenOverwritingFromLegacyH2Backup() {
        long suffix = System.nanoTime();
        String dsName = "ut-overwrite-h2-" + suffix;
        DataSource existing = insertDataSource(dsName, "old-db-host");
        existing.setDriverKey("h2-custom");
        dataSourceMapper.updateById(existing);

        String entry = "{\"sourceId\":9001,\"name\":\"" + dsName
                + "\",\"dbType\":\"H2\",\"url\":\"jdbc:h2:mem:restored\","
                + "\"driverClass\":\"org.h2.Driver\",\"driverKey\":\"h2\",\"username\":\"sa\"}";
        when(backupCrypto.decryptBackup(any(byte[].class), any(char[].class)))
                .thenReturn(payload(null, entry, null));

        RestoreResult result = restoreService.restore(FILE_BYTES, PASSPHRASE, "OVERWRITE");

        assertEquals(existing.getId(), result.getDataSourceIdMap().get(9001L));
        assertNull(dataSourceMapper.selectById(existing.getId()).getDriverKey());
    }

    // ---------- 悬空 sshProfileId ----------

    @Test
    void shouldWarnAndClearDanglingSshProfileId() {
        long suffix = System.nanoTime();
        String dsName = "ut-dangling-ds-" + suffix;
        // 引用 sourceId=999 的 profile 不在备份内
        String json = payload(null, dataSourceEntry(9001, dsName, "h", "pw", 999), null);
        when(backupCrypto.decryptBackup(any(byte[].class), any(char[].class))).thenReturn(json);

        RestoreResult result = restoreService.restore(FILE_BYTES, PASSPHRASE, "SKIP");

        Long dsId = result.getDataSourceIdMap().get(9001L);
        assertNotNull(dsId);
        assertNull(dataSourceMapper.selectById(dsId).getSshProfileId(), "悬空引用必须清除而不是保留源端 id");
        assertTrue(result.getWarnings().stream().anyMatch(w -> w.contains("999")));
    }

    // ---------- 2 参兼容桥接：默认 SKIP，返回计数型 DTO ----------

    @Test
    void shouldBridgeTwoArgRestoreWithDefaultSkipStrategy() {
        long suffix = System.nanoTime();
        String dsName = "ut-bridge-ds-" + suffix;
        DataSource existingDs = insertDataSource(dsName, "old-db-host");

        String json = payload(profileEntry(501, "ut-bridge-profile-" + suffix, "192.0.2.9", "u", "pw"),
                dataSourceEntry(9001, dsName, "new-db-host", "db-pw", null), null);
        when(backupCrypto.decryptBackup(any(byte[].class), any(char[].class))).thenReturn(json);

        com.magicsqlai.dto.backup.ConnectionBackupRestoreResult result =
                restoreService.restore(FILE_BYTES, PASSPHRASE);

        assertEquals(1, result.getSshProfilesCreated());
        assertEquals(0, result.getDataSourcesCreated());
        assertEquals(1, result.getDataSourcesSkipped(), "同名数据源默认按 SKIP 跳过");
        assertEquals("old-db-host", dataSourceMapper.selectById(existingDs.getId()).getHost());
        assertNotNull(result.getMessages());
    }

    // ---------- 工具方法 ----------

    private SshProfile insertProfile(String name, String host) {
        SshProfile entity = new SshProfile();
        entity.setName(name);
        entity.setHost(host);
        entity.setPort(22);
        entity.setUsername("u");
        entity.setAuthType("PASSWORD");
        sshProfileMapper.insert(entity);
        return entity;
    }

    private DataSource insertDataSource(String name, String host) {
        DataSource entity = new DataSource();
        entity.setName(name);
        entity.setDbType("MYSQL");
        entity.setHost(host);
        entity.setPort(3306);
        entity.setUsername("root");
        dataSourceMapper.insert(entity);
        return entity;
    }

    private long countDataSourcesByName(String name) {
        return dataSourceMapper.selectCount(
                new LambdaQueryWrapper<DataSource>().eq(DataSource::getName, name));
    }

    private static String profileEntry(int sourceId, String name, String host, String username, String password) {
        return "{\"sourceId\":" + sourceId + ",\"name\":\"" + name + "\",\"host\":\"" + host
                + "\",\"port\":22,\"username\":\"" + username + "\",\"authType\":\"PASSWORD\","
                + "\"password\":\"" + password + "\",\"timeout\":10}";
    }

    private static String dataSourceEntry(int sourceId, String name, String host, String password, Integer sshProfileId) {
        return "{\"sourceId\":" + sourceId + ",\"name\":\"" + name + "\",\"dbType\":\"MYSQL\","
                + "\"host\":\"" + host + "\",\"port\":3306,\"databaseName\":\"demo\",\"username\":\"root\","
                + "\"password\":\"" + password + "\",\"sshEnabled\":1"
                + (sshProfileId == null ? "" : ",\"sshProfileId\":" + sshProfileId) + "}";
    }

    private static String payload(String profileEntry, String dataSourceEntry, String clientMetadata) {
        String profilesArray = profileEntry == null ? "[]" : "[" + profileEntry + "]";
        String dataSourcesArray = "[" + dataSourceEntry + "]";
        return "{\"format\":\"magicdb-backup-payload\",\"version\":1,"
                + "\"sshProfiles\":" + profilesArray + ","
                + "\"dataSources\":" + dataSourcesArray
                + (clientMetadata == null ? "" : ",\"clientMetadata\":" + clientMetadata) + "}";
    }
}
