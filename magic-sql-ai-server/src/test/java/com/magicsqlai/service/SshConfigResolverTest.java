package com.magicsqlai.service;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.entity.SshProfile;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class SshConfigResolverTest {

    private DataSourcePasswordCrypto crypto;
    private SshProfileService profileService;

    @BeforeEach
    void setUp() {
        crypto = new DataSourcePasswordCrypto("ssh-resolver-test-secret");
        crypto.init();
        profileService = mock(SshProfileService.class);
        SshConfigResolver.setPasswordCrypto(crypto);
        SshConfigResolver.setSshProfileService(profileService);
    }

    @AfterEach
    void tearDown() {
        SshConfigResolver.setPasswordCrypto(null);
        SshConfigResolver.setSshProfileService(null);
    }

    private DataSource sshEnabledDataSource() {
        DataSource config = new DataSource();
        config.setId(1L);
        config.setSshEnabled(1);
        return config;
    }

    @Test
    void resolveReturnsNullWhenSshDisabled() {
        DataSource config = new DataSource();
        assertNull(SshConfigResolver.resolve(config));
        config.setSshEnabled(0);
        assertNull(SshConfigResolver.resolve(config));
        assertNull(SshConfigResolver.resolve(null));
    }

    @Test
    void usesProfileAndDecryptsSecretsWhenProfileIdPresent() {
        SshProfile profile = new SshProfile();
        profile.setId(7L);
        profile.setName("jump-host");
        profile.setHost("bastion.internal");
        profile.setPort(2222);
        profile.setUsername("ec2-user");
        profile.setAuthType("PRIVATE_KEY");
        profile.setPassword(crypto.encryptIfPresent("s3cret"));
        profile.setPrivateKey(crypto.encryptIfPresent("-----BEGIN KEY-----"));
        profile.setPassphrase(crypto.encryptIfPresent("p@ss"));
        profile.setTimeout(15);
        when(profileService.getEntity(7L)).thenReturn(profile);

        DataSource config = sshEnabledDataSource();
        config.setSshProfileId(7L);
        // 内联字段即使存在也不应生效
        config.setSshHost("ignored.example.com");

        SshConfigResolver.EffectiveSshConfig ssh = SshConfigResolver.resolve(config);

        assertEquals("bastion.internal", ssh.host());
        assertEquals(2222, ssh.port());
        assertEquals("ec2-user", ssh.username());
        assertEquals("PRIVATE_KEY", ssh.authType());
        assertEquals("s3cret", ssh.password());
        assertEquals("-----BEGIN KEY-----", ssh.privateKey());
        assertEquals("p@ss", ssh.passphrase());
        assertEquals(15, ssh.timeout());
        verify(profileService).getEntity(7L);
    }

    @Test
    void throwsExplicitErrorInsteadOfInlineFallbackWhenProfileMissing() {
        when(profileService.getEntity(7L)).thenReturn(null);

        DataSource config = sshEnabledDataSource();
        config.setSshProfileId(7L);
        config.setSshHost("inline.example.com");
        config.setSshUsername("inline-user");

        BusinessException e = assertThrows(BusinessException.class,
                () -> SshConfigResolver.resolve(config));
        assertTrue(e.getMessage().contains("sshProfileId=7"), e.getMessage());
    }

    @Test
    void fallsBackToInlineFieldsWhenNoProfileId() {
        DataSource config = sshEnabledDataSource();
        config.setSshHost("inline.example.com");
        config.setSshPort(22);
        config.setSshUsername("inline-user");
        config.setSshPassword(crypto.encryptIfPresent("inline-secret"));
        config.setSshPrivateKey("plain-inline-key");
        config.setSshPassphrase(crypto.encryptIfPresent("inline-pass"));

        SshConfigResolver.EffectiveSshConfig ssh = SshConfigResolver.resolve(config);

        assertEquals("inline.example.com", ssh.host());
        assertEquals(22, ssh.port());
        assertEquals("inline-user", ssh.username());
        assertNull(ssh.authType());
        assertEquals("inline-secret", ssh.password());
        assertEquals("plain-inline-key", ssh.privateKey());
        assertEquals("inline-pass", ssh.passphrase());
        assertNull(ssh.timeout());
        verifyNoInteractions(profileService);
    }

    @Test
    void treatsNonPositiveProfileIdAsAbsent() {
        DataSource config = sshEnabledDataSource();
        config.setSshProfileId(0L);
        config.setSshHost("inline.example.com");

        SshConfigResolver.EffectiveSshConfig ssh = SshConfigResolver.resolve(config);

        assertEquals("inline.example.com", ssh.host());
        verifyNoInteractions(profileService);
    }
}
