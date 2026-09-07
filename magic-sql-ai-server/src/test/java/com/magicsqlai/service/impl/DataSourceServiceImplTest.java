package com.magicsqlai.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.entity.DriverDescriptor;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.mapper.DriverDescriptorMapper;
import com.magicsqlai.service.DataSourceBatchService;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.DataSourceService;
import com.magicsqlai.service.DriverCenterService;
import com.magicsqlai.vo.DataSourceVO;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;

import java.util.ArrayList;
import java.util.List;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.vo.DataSourceVO;
import org.springframework.test.context.ActiveProfiles;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
@ActiveProfiles("test")
class DataSourceServiceImplTest {

    @Autowired
    private DataSourceService dataSourceService;

    @Autowired
    private DataSourceBatchService dataSourceBatchService;

    @Autowired
    private DataSourceMapper dataSourceMapper;

    @Autowired
    private DataSourcePasswordCrypto passwordCrypto;

    @Autowired
    private DriverCenterService driverCenterService;

    @Autowired
    private DriverDescriptorMapper driverDescriptorMapper;

    private final List<Long> createdIds = new ArrayList<>();

    @AfterEach
    void cleanup() {
        for (Long id : createdIds) {
            try {
                dataSourceService.delete(id);
            } catch (Exception ignored) {
                // ignore cleanup errors
            }
        }
        createdIds.clear();
    }

    @Test
    void shouldUseCustomUrlOnCreateAndUpdate() {
        long suffix = System.nanoTime();
        DataSourceDTO createDto = new DataSourceDTO();
        createDto.setName("ut-custom-url-" + suffix);
        createDto.setDbType("MYSQL");
        createDto.setHost("localhost");
        createDto.setPort(3306);
        createDto.setDatabaseName("demo");
        createDto.setUsername("root");
        createDto.setPassword("pwd");
        createDto.setUrl("jdbc:mysql://127.0.0.1:3307/custom_db");

        DataSourceVO created = dataSourceService.create(createDto);
        createdIds.add(created.getId());

        assertNotNull(created.getId());
        assertEquals("jdbc:mysql://127.0.0.1:3307/custom_db", created.getUrl());
        assertEquals("com.mysql.cj.jdbc.Driver", created.getDriverClass());
        assertEquals("mysql", created.getDriverKey());

        DataSourceDTO updateDto = new DataSourceDTO();
        updateDto.setName(created.getName());
        updateDto.setDbType("MYSQL");
        updateDto.setHost("localhost");
        updateDto.setPort(3306);
        updateDto.setDatabaseName("demo2");
        updateDto.setUsername("root");
        updateDto.setPassword("pwd");
        updateDto.setUrl("jdbc:mysql://127.0.0.1:3310/updated_db");

        DataSourceVO updated = dataSourceService.update(created.getId(), updateDto);
        assertEquals("jdbc:mysql://127.0.0.1:3310/updated_db", updated.getUrl());
        assertEquals("com.mysql.cj.jdbc.Driver", updated.getDriverClass());
    }

    @Test
    void shouldAutoGenerateUrlWhenBlank() {
        long suffix = System.nanoTime();
        DataSourceDTO dto = new DataSourceDTO();
        dto.setName("ut-auto-url-" + suffix);
        dto.setDbType("POSTGRESQL");
        dto.setHost("pg-host");
        dto.setPort(5432);
        dto.setDatabaseName("postgres");
        dto.setUsername("postgres");
        dto.setPassword("pwd");
        dto.setUrl("");

        DataSourceVO created = dataSourceService.create(dto);
        createdIds.add(created.getId());

        assertEquals("jdbc:postgresql://pg-host:5432/postgres", created.getUrl());
        assertEquals("org.postgresql.Driver", created.getDriverClass());
        assertEquals("postgresql", created.getDriverKey());
    }

    @Test
    void shouldBindDefaultDriverKeyWithoutUserSelection() {
        DataSourceDTO dto = buildMysqlDto("ut-driver-key-" + System.nanoTime());

        DataSourceVO created = dataSourceService.create(dto);
        createdIds.add(created.getId());

        assertEquals("mysql", created.getDriverKey());

        DataSource stored = dataSourceMapper.selectById(created.getId());
        assertNotNull(stored);
        assertEquals("mysql", stored.getDriverKey());
    }

    @Test
    void shouldCreateAndConnectH2ThroughApplicationClasspathWithoutDriverCenterBinding() {
        DataSourceDTO dto = new DataSourceDTO();
        dto.setName("ut-h2-classpath-" + System.nanoTime());
        dto.setDbType("H2");
        dto.setUrl("jdbc:h2:mem:ut-h2-" + System.nanoTime() + ";DB_CLOSE_DELAY=-1");
        dto.setUsername("sa");
        dto.setPassword("");

        DataSourceVO created = dataSourceService.create(dto);
        createdIds.add(created.getId());

        assertNull(created.getDriverKey());
        assertEquals("org.h2.Driver", created.getDriverClass());
        assertTrue(dataSourceService.testConnection(created.getId()));
        assertNull(dataSourceMapper.selectById(created.getId()).getDriverKey());
    }

    @Test
    void shouldIgnoreLegacyExplicitH2DriverKeyButPreserveNonH2CustomSelection() {
        assertNull(driverCenterService.resolveDriverKey("h2", "H2", "org.h2.Driver"));
        assertEquals("mysql", driverCenterService.resolveDriverKey(
                "mysql", "MYSQL", "com.mysql.cj.jdbc.Driver"));
    }

    @Test
    void shouldReuseCassandraDriverForScyllaDbUnlessExplicitlySelected() {
        assertEquals("cassandra", driverCenterService.resolveDriverKey(
                null, "SCYLLADB", "com.ing.data.cassandra.jdbc.CassandraDriver"));
        assertEquals("cassandra", driverCenterService.resolveDriverKey(
                "cassandra", "SCYLLADB", "com.ing.data.cassandra.jdbc.CassandraDriver"));
        assertEquals("scylladb", driverCenterService.resolveDriverKey(
                "scylladb", "SCYLLADB", "com.ing.data.cassandra.jdbc.CassandraDriver"));

        DataSourceDTO dto = new DataSourceDTO();
        dto.setName("ut-scylladb-cassandra-driver-" + System.nanoTime());
        dto.setDbType("SCYLLADB");
        dto.setHost("scylladb-host");
        dto.setPort(9042);
        dto.setDatabaseName("keyspace");
        dto.setUsername("cassandra");
        dto.setPassword("pwd");

        DataSourceVO created = dataSourceService.create(dto);
        createdIds.add(created.getId());

        assertEquals("cassandra", created.getDriverKey());
        assertEquals("cassandra", dataSourceMapper.selectById(created.getId()).getDriverKey());
    }

    @Test
    void shouldClearLegacyAndPreviousBindingsWhenUpdatingToH2() {
        DataSource legacy = new DataSource();
        legacy.setName("ut-h2-legacy-update-" + System.nanoTime());
        legacy.setDbType("H2");
        legacy.setUrl("jdbc:h2:mem:legacy-update;DB_CLOSE_DELAY=-1");
        legacy.setDriverClass("org.h2.Driver");
        legacy.setDriverKey("h2");
        legacy.setUsername("sa");
        dataSourceMapper.insert(legacy);
        createdIds.add(legacy.getId());

        DataSourceDTO legacyUpdate = h2Dto(legacy.getName(), "legacy-update-2");
        DataSourceVO legacyResult = dataSourceService.update(legacy.getId(), legacyUpdate);
        assertNull(legacyResult.getDriverKey());
        assertNull(dataSourceMapper.selectById(legacy.getId()).getDriverKey());

        DataSourceVO mysql = dataSourceService.create(
                buildMysqlDto("ut-mysql-to-h2-" + System.nanoTime()));
        createdIds.add(mysql.getId());
        DataSourceVO switched = dataSourceService.update(mysql.getId(),
                h2Dto(mysql.getName(), "switched-from-mysql"));
        assertNull(switched.getDriverKey());
        assertNull(dataSourceMapper.selectById(mysql.getId()).getDriverKey());
    }

    @Test
    void shouldPreserveExplicitH2CustomBindingOnUpdate() {
        DriverDescriptor customDriver = new DriverDescriptor();
        customDriver.setDriverKey("h2-custom");
        customDriver.setName("Test H2 Custom");
        customDriver.setDriverClass("org.h2.Driver");
        customDriver.setCustom(1);
        customDriver.setDisabled(0);
        driverDescriptorMapper.insert(customDriver);

        DataSource custom = new DataSource();
        custom.setName("ut-h2-custom-update-" + System.nanoTime());
        custom.setDbType("H2");
        custom.setUrl("jdbc:h2:mem:custom-update;DB_CLOSE_DELAY=-1");
        custom.setDriverClass("org.h2.Driver");
        custom.setDriverKey("h2-custom");
        custom.setUsername("sa");
        dataSourceMapper.insert(custom);
        createdIds.add(custom.getId());

        DataSourceDTO update = h2Dto(custom.getName(), "custom-update-2");
        update.setDriverKey("h2-custom");
        DataSourceVO result = dataSourceService.update(custom.getId(), update);

        try {
            assertEquals("h2-custom", result.getDriverKey());
            assertEquals("h2-custom", dataSourceMapper.selectById(custom.getId()).getDriverKey());
        } finally {
            driverDescriptorMapper.deleteById(customDriver.getId());
        }
    }

    @ParameterizedTest
    @CsvSource({
            "MONGODB_NATIVE,27017,MONGODB_NATIVE",
            "MONGODB,27017,MONGODB_NATIVE",
            "'MongoDB',27017,MONGODB_NATIVE",
            "'MongoDB Native',27017,MONGODB_NATIVE",
            "Redis,6379,Redis",
            "Kafka,9092,Kafka"
    })
    void shouldCreateNativeRuntimeWithoutJdbcDriverBinding(String dbType, int port, String expectedStoredType) {
        DataSourceDTO dto = new DataSourceDTO();
        dto.setName("ut-native-" + dbType.toLowerCase().replace(' ', '-') + "-" + System.nanoTime());
        dto.setDbType(dbType);
        dto.setHost("192.0.2.232");
        dto.setPort(port);
        dto.setUrl("jdbc:should-be-cleared://host/db");
        dto.setDriverClass("example.ShouldBeClearedDriver");
        dto.setDriverKey("should-be-cleared");
        dto.setProperties("{\"bootstrapServers\":\"192.0.2.232:9092\",\"securityProtocol\":\"PLAINTEXT\"}");

        DataSourceVO created = dataSourceService.create(dto);
        createdIds.add(created.getId());

        assertNotNull(created.getId());
        assertEquals("", created.getUrl());
        assertEquals("", created.getDriverClass());
        assertNull(created.getDriverKey());

        DataSource stored = dataSourceMapper.selectById(created.getId());
        assertNotNull(stored);
        assertEquals(expectedStoredType, stored.getDbType());
        assertEquals("192.0.2.232", stored.getHost());
        assertEquals(port, stored.getPort());
    }

    @ParameterizedTest
    @CsvSource({"MONGODB_NATIVE", "MONGODB", "MongoDB", "'MongoDB Native'"})
    void shouldRejectMongoAliasesAtGenericJdbcTestBoundary(String dbType) {
        DataSourceDTO dto = new DataSourceDTO();
        dto.setDbType(dbType);

        BusinessException error = assertThrows(BusinessException.class,
                () -> dataSourceService.testConnection(dto));

        assertTrue(error.getMessage().contains("NoSQL 专用连接测试接口"), dbType);
    }

    @ParameterizedTest
    @CsvSource({
            "NEO4J,org.neo4j.jdbc.Neo4jDriver,jdbc:neo4j://graph-host:7687/neo4j,7687,neo4j",
            "CASSANDRA,com.ing.data.cassandra.jdbc.CassandraDriver,jdbc:cassandra://cassandra-host:9042/keyspace,9042,keyspace"
    })
    void shouldKeepJdbcRoutingForNonRelationalJdbcTypes(String dbType, String driverClass,
                                                         String expectedUrl, int port, String database) {
        DataSourceDTO dto = new DataSourceDTO();
        dto.setName("ut-jdbc-runtime-" + dbType.toLowerCase() + "-" + System.nanoTime());
        dto.setDbType(dbType);
        dto.setHost(dbType.equals("NEO4J") ? "graph-host" : "cassandra-host");
        dto.setPort(port);
        dto.setDatabaseName(database);
        dto.setUsername("test");
        dto.setPassword("pwd");

        DataSourceVO created = dataSourceService.create(dto);
        createdIds.add(created.getId());

        assertEquals(expectedUrl, created.getUrl());
        assertEquals(driverClass, created.getDriverClass());
        assertEquals(dbType.toLowerCase(), created.getDriverKey());
    }

    @Test
    void shouldFailWhenDefaultDriverUnavailableWithoutSelection() {
        driverCenterService.list(false);
        DriverDescriptor mysql = driverDescriptorMapper.selectOne(new LambdaQueryWrapper<DriverDescriptor>()
                .eq(DriverDescriptor::getDriverKey, "mysql")
                .last("LIMIT 1"));
        assertNotNull(mysql);
        Integer oldDisabled = mysql.getDisabled();

        mysql.setDisabled(1);
        driverDescriptorMapper.updateById(mysql);
        try {
            DataSourceDTO dto = buildMysqlDto("ut-disabled-driver-" + System.nanoTime());
            BusinessException ex = assertThrows(BusinessException.class, () -> dataSourceService.create(dto));
            assertTrue(ex.getMessage().contains("未找到可用默认驱动"));
        } finally {
            mysql.setDisabled(oldDisabled);
            driverDescriptorMapper.updateById(mysql);
        }
    }

    @ParameterizedTest
    @CsvSource({
            "dev,DEV",
            "test,TEST",
            "sit,SIT",
            "uat,UAT",
            "staging,STAGING",
            "prod,PROD"
    })
    void shouldNormalizeSupportedEnvironmentOnCreate(String input, String expected) {
        DataSourceDTO dto = buildMysqlDto("ut-environment-" + expected + "-" + System.nanoTime());
        dto.setEnvironment(input);

        DataSourceVO created = dataSourceService.create(dto);
        createdIds.add(created.getId());

        assertEquals(expected, created.getEnvironment());
        assertEquals(expected, dataSourceMapper.selectById(created.getId()).getEnvironment());
    }

    @Test
    void shouldNormalizeEnvironmentOnUpdateAndKeepItForLegacyEmptyValues() {
        DataSourceDTO createDto = buildMysqlDto("ut-environment-update-" + System.nanoTime());
        createDto.setEnvironment("uat");
        DataSourceVO created = dataSourceService.create(createDto);
        createdIds.add(created.getId());

        DataSourceDTO legacyUpdate = buildMysqlDto(created.getName());
        DataSourceVO keptForNull = dataSourceService.update(created.getId(), legacyUpdate);
        assertEquals("UAT", keptForNull.getEnvironment());

        legacyUpdate.setEnvironment(" staging ");
        DataSourceVO normalized = dataSourceService.update(created.getId(), legacyUpdate);
        assertEquals("STAGING", normalized.getEnvironment());

        legacyUpdate.setEnvironment("   ");
        DataSourceVO keptForBlank = dataSourceService.update(created.getId(), legacyUpdate);
        assertEquals("STAGING", keptForBlank.getEnvironment());
    }

    @Test
    void shouldRejectUnsupportedEnvironment() {
        DataSourceDTO dto = buildMysqlDto("ut-environment-invalid-" + System.nanoTime());
        dto.setEnvironment("production");

        BusinessException ex = assertThrows(BusinessException.class, () -> dataSourceService.create(dto));

        assertEquals("不支持的环境标识: production", ex.getMessage());
    }

    @Test
    void shouldKeepEnvironmentNullForLegacyClientsThatOmitTheField() {
        DataSourceDTO createDto = buildMysqlDto("ut-environment-legacy-" + System.nanoTime());

        DataSourceVO created = dataSourceService.create(createDto);
        createdIds.add(created.getId());
        assertNull(created.getEnvironment());
        assertNull(dataSourceMapper.selectById(created.getId()).getEnvironment());

        DataSourceDTO updateDto = buildMysqlDto(created.getName());
        DataSourceVO updated = dataSourceService.update(created.getId(), updateDto);
        assertNull(updated.getEnvironment());
        assertNull(dataSourceMapper.selectById(created.getId()).getEnvironment());
    }

    @Test
    void shouldKeepOldPasswordWhenBlankOnUpdate() {
        long suffix = System.nanoTime();
        DataSourceDTO createDto = new DataSourceDTO();
        createDto.setName("ut-keep-password-" + suffix);
        createDto.setDbType("MYSQL");
        createDto.setHost("localhost");
        createDto.setPort(3306);
        createDto.setDatabaseName("demo");
        createDto.setUsername("root");
        createDto.setPassword("pwd-old");
        createDto.setUrl("jdbc:mysql://127.0.0.1:3307/keep_pwd_db");
        createDto.setProperties("{\"ssl\":false}");

        DataSourceVO created = dataSourceService.create(createDto);
        createdIds.add(created.getId());
        assertNotNull(created.getId());

        DataSourceDTO updateDto = new DataSourceDTO();
        updateDto.setName(created.getName());
        updateDto.setDbType("MYSQL");
        updateDto.setHost("localhost");
        updateDto.setPort(3306);
        updateDto.setDatabaseName("demo2");
        updateDto.setUsername("root");
        updateDto.setPassword("");
        updateDto.setUrl("jdbc:mysql://127.0.0.1:3307/keep_pwd_db2");
        updateDto.setProperties("");

        DataSourceVO updated = dataSourceService.update(created.getId(), updateDto);
        assertTrue(updated.getUrl().contains("keep_pwd_db2"));

        DataSource stored = dataSourceMapper.selectById(created.getId());
        assertNotNull(stored);
        assertNotEquals("pwd-old", stored.getPassword());
        assertEquals("pwd-old", passwordCrypto.decryptIfPresent(stored.getPassword()));
        assertEquals("{\"ssl\":false}", stored.getProperties());
    }

    @Test
    void shouldKeepOldSshCredentialsWhenBlankOnUpdate() {
        long suffix = System.nanoTime();
        DataSourceDTO createDto = new DataSourceDTO();
        createDto.setName("ut-keep-ssh-" + suffix);
        createDto.setDbType("MYSQL");
        createDto.setHost("localhost");
        createDto.setPort(3306);
        createDto.setDatabaseName("demo");
        createDto.setUsername("root");
        createDto.setPassword("pwd-old");
        createDto.setUrl("jdbc:mysql://127.0.0.1:3307/keep_ssh_db");
        createDto.setSshEnabled(1);
        createDto.setSshHost("bastion.example.com");
        createDto.setSshPassword("ssh-secret");
        createDto.setSshPrivateKey("-----BEGIN PRIVATE KEY-----\nprivate-key\n-----END PRIVATE KEY-----");
        createDto.setSshPassphrase("key-pass");

        DataSourceVO created = dataSourceService.create(createDto);
        createdIds.add(created.getId());
        assertNotNull(created.getId());

        // 模拟前端改名保存但不重传 SSH 密钥(与主密码同样的场景)
        DataSourceDTO updateDto = new DataSourceDTO();
        updateDto.setName("ut-keep-ssh-renamed-" + suffix);
        updateDto.setDbType("MYSQL");
        updateDto.setHost("localhost");
        updateDto.setPort(3306);
        updateDto.setDatabaseName("demo");
        updateDto.setUsername("root");
        updateDto.setPassword("");
        updateDto.setUrl("jdbc:mysql://127.0.0.1:3307/keep_ssh_db");
        updateDto.setSshEnabled(1);
        updateDto.setSshHost("bastion.example.com");
        // sshPassword / sshPrivateKey / sshPassphrase 故意留空(未重传)

        dataSourceService.update(created.getId(), updateDto);

        DataSource stored = dataSourceMapper.selectById(created.getId());
        assertNotNull(stored);
        assertEquals("ssh-secret", passwordCrypto.decryptIfPresent(stored.getSshPassword()),
                "SSH 密码在未重传时应保留旧值,而非被清空");
        assertEquals("-----BEGIN PRIVATE KEY-----\nprivate-key\n-----END PRIVATE KEY-----", stored.getSshPrivateKey(),
                "SSH 私钥在未重传时应保留旧值,而非被清空");
        assertEquals("key-pass", passwordCrypto.decryptIfPresent(stored.getSshPassphrase()),
                "SSH 口令在未重传时应保留旧值,而非被清空");
    }

    @Test
    void shouldDuplicateCompleteConfigurationWithFreshEncryptionAndResolvedDriver() {
        String name = "ut-duplicate-complete-" + System.nanoTime();
        DataSourceDTO dto = buildMysqlDto(name);
        dto.setEnvironment("prod");
        dto.setProperties("{\"useSSL\":true}");
        dto.setFolderPath("生产/核心");
        dto.setSshEnabled(1);
        dto.setSshHost("bastion.example.com");
        dto.setSshPort(22);
        dto.setSshUsername("ops");
        dto.setSshPassword("ssh-secret");
        dto.setSshPrivateKey("private-key");
        dto.setSshPassphrase("key-secret");
        DataSourceVO source = dataSourceService.create(dto);
        createdIds.add(source.getId());

        DataSourceVO firstCopy = dataSourceBatchService.duplicate(source.getId());
        DataSourceVO secondCopy = dataSourceBatchService.duplicate(source.getId());
        createdIds.add(firstCopy.getId());
        createdIds.add(secondCopy.getId());

        assertEquals(name + " 副本", firstCopy.getName());
        assertEquals(name + " 副本 (2)", secondCopy.getName());
        DataSource storedSource = dataSourceMapper.selectById(source.getId());
        DataSource storedCopy = dataSourceMapper.selectById(firstCopy.getId());
        assertNotEquals(storedSource.getPassword(), storedCopy.getPassword());
        assertEquals("pwd", passwordCrypto.decryptIfPresent(storedCopy.getPassword()));
        assertNotEquals(storedSource.getSshPassword(), storedCopy.getSshPassword());
        assertEquals("ssh-secret", passwordCrypto.decryptIfPresent(storedCopy.getSshPassword()));
        assertEquals("private-key", storedCopy.getSshPrivateKey());
        assertEquals("key-secret", passwordCrypto.decryptIfPresent(storedCopy.getSshPassphrase()));
        assertEquals("PROD", storedCopy.getEnvironment());
        assertEquals("{\"useSSL\":true}", storedCopy.getProperties());
        assertEquals("生产/核心", storedCopy.getFolderPath());
        assertEquals("com.mysql.cj.jdbc.Driver", storedCopy.getDriverClass());
        assertEquals("mysql", storedCopy.getDriverKey());
    }

    @Test
    void shouldThrowOnDuplicateName() {
        long suffix = System.nanoTime();
        String name = "ut-dup-" + suffix;

        DataSourceDTO dto1 = buildMysqlDto(name);
        DataSourceVO created = dataSourceService.create(dto1);
        createdIds.add(created.getId());

        DataSourceDTO dto2 = buildMysqlDto(name);
        BusinessException ex = assertThrows(BusinessException.class, () -> dataSourceService.create(dto2));
        assertTrue(ex.getMessage().contains("已存在"));
    }

    @Test
    void shouldThrowOnDeleteNonExistentId() {
        assertThrows(BusinessException.class, () -> dataSourceService.delete(999999L));
    }

    @Test
    void shouldThrowOnGetDetailNonExistentId() {
        assertThrows(BusinessException.class, () -> dataSourceService.getDetail(999999L));
    }

    @Test
    void shouldThrowOnUpdateNonExistentId() {
        DataSourceDTO dto = buildMysqlDto("ut-update-ghost-" + System.nanoTime());
        assertThrows(BusinessException.class, () -> dataSourceService.update(999999L, dto));
    }

    @Test
    void shouldListAllReturnNonNull() {
        List<DataSourceVO> list = dataSourceService.listAll();
        assertNotNull(list);
        assertFalse(list.isEmpty());
    }

    @Test
    void shouldCreateAndDeleteSuccessfully() {
        DataSourceDTO dto = buildMysqlDto("ut-delete-" + System.nanoTime());
        DataSourceVO created = dataSourceService.create(dto);
        assertNotNull(created.getId());

        dataSourceService.delete(created.getId());
        assertThrows(BusinessException.class, () -> dataSourceService.getDetail(created.getId()));
    }

    @Test
    void shouldPersistSshProfileIdOnCreateAndExposeItInVO() {
        DataSourceDTO dto = buildMysqlDto("ut-ssh-profile-create-" + System.nanoTime());
        dto.setSshProfileId(42L);

        DataSourceVO created = dataSourceService.create(dto);
        createdIds.add(created.getId());

        assertEquals(42L, created.getSshProfileId());
        assertEquals(42L, dataSourceMapper.selectById(created.getId()).getSshProfileId());
    }

    @Test
    void shouldClearSshProfileIdWhenNullOnUpdate() {
        DataSourceDTO createDto = buildMysqlDto("ut-ssh-profile-clear-" + System.nanoTime());
        createDto.setSshProfileId(42L);
        DataSourceVO created = dataSourceService.create(createDto);
        createdIds.add(created.getId());

        // 前端 profile→inline 回退时显式传 sshProfileId: null，应清除引用
        DataSourceDTO updateDto = buildMysqlDto(created.getName());
        updateDto.setSshProfileId(null);
        DataSourceVO updated = dataSourceService.update(created.getId(), updateDto);

        assertNull(updated.getSshProfileId(),
                "sshProfileId 在 DTO 传 null 时应清除引用,而非保留旧值");
        assertNull(dataSourceMapper.selectById(created.getId()).getSshProfileId());
    }

    @Test
    void shouldSwitchSshProfileIdWhenProvidedOnUpdate() {
        DataSourceVO created = dataSourceService.create(
                buildMysqlDto("ut-ssh-profile-switch-" + System.nanoTime()));
        createdIds.add(created.getId());
        assertNull(created.getSshProfileId());

        DataSourceDTO updateDto = buildMysqlDto(created.getName());
        updateDto.setSshProfileId(7L);
        DataSourceVO updated = dataSourceService.update(created.getId(), updateDto);

        assertEquals(7L, updated.getSshProfileId());
        assertEquals(7L, dataSourceMapper.selectById(created.getId()).getSshProfileId());
    }

    @Test
    void shouldKeepSshProfileIdOnDuplicate() {
        DataSourceDTO dto = buildMysqlDto("ut-ssh-profile-dup-" + System.nanoTime());
        dto.setSshProfileId(42L);
        DataSourceVO source = dataSourceService.create(dto);
        createdIds.add(source.getId());

        DataSourceVO copy = dataSourceBatchService.duplicate(source.getId());
        createdIds.add(copy.getId());

        assertEquals(42L, copy.getSshProfileId(), "复制数据源时应保留 sshProfileId");
        assertEquals(42L, dataSourceMapper.selectById(copy.getId()).getSshProfileId());
    }

    private DataSourceDTO buildMysqlDto(String name) {
        DataSourceDTO dto = new DataSourceDTO();
        dto.setName(name);
        dto.setDbType("MYSQL");
        dto.setHost("localhost");
        dto.setPort(3306);
        dto.setDatabaseName("demo");
        dto.setUsername("root");
        dto.setPassword("pwd");
        return dto;
    }

    private DataSourceDTO h2Dto(String name, String databaseName) {
        DataSourceDTO dto = new DataSourceDTO();
        dto.setName(name);
        dto.setDbType("H2");
        dto.setUrl("jdbc:h2:mem:" + databaseName + ";DB_CLOSE_DELAY=-1");
        dto.setUsername("sa");
        dto.setPassword("");
        return dto;
    }
}
