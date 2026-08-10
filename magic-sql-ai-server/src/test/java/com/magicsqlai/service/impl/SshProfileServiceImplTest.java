package com.magicsqlai.service.impl;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.dto.SshProfileDTO;
import com.magicsqlai.entity.SshProfile;
import com.magicsqlai.mapper.SshProfileMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.DataSourceService;
import com.magicsqlai.service.SshProfileService;
import com.magicsqlai.vo.DataSourceVO;
import com.magicsqlai.vo.SshProfileVO;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;

import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
@ActiveProfiles("test")
class SshProfileServiceImplTest {

    @Autowired
    private SshProfileService sshProfileService;

    @Autowired
    private SshProfileMapper sshProfileMapper;

    @Autowired
    private DataSourceService dataSourceService;

    @Autowired
    private DataSourcePasswordCrypto passwordCrypto;

    private final List<Long> createdProfileIds = new ArrayList<>();
    private final List<Long> createdDataSourceIds = new ArrayList<>();

    @AfterEach
    void cleanup() {
        for (Long id : createdDataSourceIds) {
            try {
                dataSourceService.delete(id);
            } catch (Exception ignored) {
                // ignore cleanup errors
            }
        }
        createdDataSourceIds.clear();
        for (Long id : createdProfileIds) {
            try {
                sshProfileService.delete(id);
            } catch (Exception ignored) {
                // ignore cleanup errors
            }
        }
        createdProfileIds.clear();
    }

    @Test
    void shouldEncryptSecretsOnCreateAndOnlyExposeHasFlags() {
        SshProfileDTO dto = buildDto("ut-ssh-create-" + System.nanoTime());
        dto.setAuthType("private_key");

        SshProfileVO created = sshProfileService.create(dto);
        createdProfileIds.add(created.getId());

        assertNotNull(created.getId());
        assertEquals("PRIVATE_KEY", created.getAuthType());
        assertEquals(22, created.getPort());
        assertEquals(Boolean.TRUE, created.getHasPassword());
        assertEquals(Boolean.TRUE, created.getHasPrivateKey());
        assertEquals(Boolean.TRUE, created.getHasPassphrase());
        assertEquals(0L, created.getUsageCount());

        SshProfile stored = sshProfileMapper.selectById(created.getId());
        assertNotNull(stored);
        assertNotEquals("ssh-secret", stored.getPassword());
        assertNotEquals("private-key-content", stored.getPrivateKey());
        assertNotEquals("key-pass", stored.getPassphrase());
        assertEquals("ssh-secret", passwordCrypto.decryptIfPresent(stored.getPassword()));
        assertEquals("private-key-content", passwordCrypto.decryptIfPresent(stored.getPrivateKey()));
        assertEquals("key-pass", passwordCrypto.decryptIfPresent(stored.getPassphrase()));
    }

    @Test
    void shouldDefaultAuthTypeToPassword() {
        SshProfileDTO dto = buildDto("ut-ssh-auth-" + System.nanoTime());
        dto.setAuthType(null);

        SshProfileVO created = sshProfileService.create(dto);
        createdProfileIds.add(created.getId());

        assertEquals("PASSWORD", created.getAuthType());
    }

    @Test
    void shouldRejectUnsupportedAuthType() {
        SshProfileDTO dto = buildDto("ut-ssh-auth-bad-" + System.nanoTime());
        dto.setAuthType("kerberos");

        BusinessException ex = assertThrows(BusinessException.class, () -> sshProfileService.create(dto));
        assertEquals("不支持的 SSH 认证方式: kerberos", ex.getMessage());
    }

    @Test
    void shouldKeepOldSecretsWhenBlankOnUpdate() {
        long suffix = System.nanoTime();
        SshProfileDTO createDto = buildDto("ut-ssh-keep-" + suffix);
        SshProfileVO created = sshProfileService.create(createDto);
        createdProfileIds.add(created.getId());

        // 模拟前端改名保存但不重传密钥
        SshProfileDTO updateDto = buildDto("ut-ssh-keep-renamed-" + suffix);
        updateDto.setPassword("");
        updateDto.setPrivateKey(null);
        updateDto.setPassphrase("   ");
        updateDto.setTimeout(30);

        SshProfileVO updated = sshProfileService.update(created.getId(), updateDto);
        assertEquals("ut-ssh-keep-renamed-" + suffix, updated.getName());
        assertEquals(30, updated.getTimeout());
        assertEquals(Boolean.TRUE, updated.getHasPassword());
        assertEquals(Boolean.TRUE, updated.getHasPrivateKey());
        assertEquals(Boolean.TRUE, updated.getHasPassphrase());

        SshProfile stored = sshProfileMapper.selectById(created.getId());
        assertEquals("ssh-secret", passwordCrypto.decryptIfPresent(stored.getPassword()),
                "密码在未重传时应保留旧值,而非被清空");
        assertEquals("private-key-content", passwordCrypto.decryptIfPresent(stored.getPrivateKey()),
                "私钥在未重传时应保留旧值,而非被清空");
        assertEquals("key-pass", passwordCrypto.decryptIfPresent(stored.getPassphrase()),
                "口令在未重传时应保留旧值,而非被清空");
    }

    @Test
    void shouldRotateSecretsWhenProvidedOnUpdate() {
        SshProfileVO created = sshProfileService.create(buildDto("ut-ssh-rotate-" + System.nanoTime()));
        createdProfileIds.add(created.getId());

        SshProfileDTO updateDto = buildDto(created.getName());
        updateDto.setPassword("ssh-secret-2");
        updateDto.setPrivateKey("private-key-2");
        updateDto.setPassphrase("key-pass-2");

        sshProfileService.update(created.getId(), updateDto);

        SshProfile stored = sshProfileMapper.selectById(created.getId());
        assertEquals("ssh-secret-2", passwordCrypto.decryptIfPresent(stored.getPassword()));
        assertEquals("private-key-2", passwordCrypto.decryptIfPresent(stored.getPrivateKey()));
        assertEquals("key-pass-2", passwordCrypto.decryptIfPresent(stored.getPassphrase()));
    }

    @Test
    void shouldThrowOnDuplicateName() {
        String name = "ut-ssh-dup-" + System.nanoTime();
        SshProfileVO first = sshProfileService.create(buildDto(name));
        createdProfileIds.add(first.getId());

        BusinessException ex = assertThrows(BusinessException.class,
                () -> sshProfileService.create(buildDto(name)));
        assertTrue(ex.getMessage().contains("已存在"));

        // 更新另一个配置为已占用名称也应拒绝
        SshProfileVO second = sshProfileService.create(buildDto(name + "-other"));
        createdProfileIds.add(second.getId());
        BusinessException ex2 = assertThrows(BusinessException.class,
                () -> sshProfileService.update(second.getId(), buildDto(name)));
        assertTrue(ex2.getMessage().contains("已存在"));
    }

    @Test
    void shouldAllowKeepingSameNameOnUpdate() {
        SshProfileVO created = sshProfileService.create(buildDto("ut-ssh-samename-" + System.nanoTime()));
        createdProfileIds.add(created.getId());

        SshProfileDTO updateDto = buildDto(created.getName());
        updateDto.setTimeout(15);
        SshProfileVO updated = sshProfileService.update(created.getId(), updateDto);
        assertEquals(15, updated.getTimeout());
    }

    @Test
    void shouldGetEntityForRuntimeUsage() {
        SshProfileVO created = sshProfileService.create(buildDto("ut-ssh-entity-" + System.nanoTime()));
        createdProfileIds.add(created.getId());

        SshProfile entity = sshProfileService.getEntity(created.getId());
        assertNotNull(entity);
        assertEquals(created.getId(), entity.getId());
        assertEquals("ssh-secret", passwordCrypto.decryptIfPresent(entity.getPassword()));
        assertNull(sshProfileService.getEntity(null));
        assertNull(sshProfileService.getEntity(999999L));
    }

    @Test
    void shouldCountReferencesAndRejectDeleteWhenReferenced() {
        SshProfileVO profile = sshProfileService.create(buildDto("ut-ssh-ref-" + System.nanoTime()));
        createdProfileIds.add(profile.getId());
        assertEquals(0L, sshProfileService.countReferences(profile.getId()));

        DataSourceDTO dsDto = new DataSourceDTO();
        dsDto.setName("ut-ssh-ref-ds-" + System.nanoTime());
        dsDto.setDbType("MYSQL");
        dsDto.setHost("localhost");
        dsDto.setPort(3306);
        dsDto.setDatabaseName("demo");
        dsDto.setUsername("root");
        dsDto.setPassword("pwd");
        dsDto.setSshProfileId(profile.getId());
        DataSourceVO dataSource = dataSourceService.create(dsDto);
        createdDataSourceIds.add(dataSource.getId());

        assertEquals(1L, sshProfileService.countReferences(profile.getId()));
        assertEquals(1L, sshProfileService.getDetail(profile.getId()).getUsageCount());

        BusinessException ex = assertThrows(BusinessException.class,
                () -> sshProfileService.delete(profile.getId()));
        assertTrue(ex.getMessage().contains("无法删除"));
        assertNotNull(sshProfileMapper.selectById(profile.getId()), "被引用时不应删除");

        dataSourceService.delete(dataSource.getId());
        createdDataSourceIds.remove(dataSource.getId());
        assertEquals(0L, sshProfileService.countReferences(profile.getId()));
        sshProfileService.delete(profile.getId());
        createdProfileIds.remove(profile.getId());
        assertNull(sshProfileMapper.selectById(profile.getId()));
    }

    @Test
    void shouldThrowOnDeleteNonExistentId() {
        assertThrows(BusinessException.class, () -> sshProfileService.delete(999999L));
    }

    @Test
    void shouldThrowOnGetDetailNonExistentId() {
        assertThrows(BusinessException.class, () -> sshProfileService.getDetail(999999L));
    }

    @Test
    void shouldThrowOnUpdateNonExistentId() {
        assertThrows(BusinessException.class,
                () -> sshProfileService.update(999999L, buildDto("ut-ssh-ghost-" + System.nanoTime())));
    }

    private SshProfileDTO buildDto(String name) {
        SshProfileDTO dto = new SshProfileDTO();
        dto.setName(name);
        dto.setHost("bastion.example.com");
        dto.setPort(22);
        dto.setUsername("ops");
        dto.setAuthType("PASSWORD");
        dto.setPassword("ssh-secret");
        dto.setPrivateKey("private-key-content");
        dto.setPassphrase("key-pass");
        dto.setTimeout(10);
        return dto;
    }
}
