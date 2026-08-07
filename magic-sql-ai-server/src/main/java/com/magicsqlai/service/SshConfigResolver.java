package com.magicsqlai.service;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.entity.SshProfile;
import org.springframework.context.annotation.Lazy;
import org.springframework.stereotype.Component;

/**
 * 解析数据源的"有效 SSH 配置"：
 * sshProfileId 指向的 SSH 配置优先，否则回退数据源内联 SSH 字段。
 *
 * 所有密钥（密码/私钥/私钥口令）统一经 DataSourcePasswordCrypto 解密后才交给
 * SshTunnel 建隧道；测试连接与普通 getDataSource 都经 DynamicDataSource.createDataSource
 * 走到这里，保证两条路径行为一致。
 *
 * 自身作为饿汉 Bean 把 SshProfileService / DataSourcePasswordCrypto 注入静态持有，
 * 供静态工具 DynamicDataSource / SshTunnel 使用（与 CacheConfig 的静态桥接同理；
 * 全局懒加载下必须 @Lazy(false) 否则永不实例化）。
 */
@Component
@Lazy(false)
public class SshConfigResolver {

    private static SshProfileService sshProfileService;
    private static DataSourcePasswordCrypto passwordCrypto;

    public SshConfigResolver(SshProfileService sshProfileService, DataSourcePasswordCrypto passwordCrypto) {
        SshConfigResolver.sshProfileService = sshProfileService;
        SshConfigResolver.passwordCrypto = passwordCrypto;
    }

    /** 测试或桥接场景下重新注入（例如 mock）。 */
    public static void setSshProfileService(SshProfileService service) {
        sshProfileService = service;
    }

    /** 测试或桥接场景下重新注入（例如指定密钥的实例）。 */
    public static void setPasswordCrypto(DataSourcePasswordCrypto crypto) {
        passwordCrypto = crypto;
    }

    public static boolean isSshEnabled(DataSource config) {
        return config != null && Integer.valueOf(1).equals(config.getSshEnabled());
    }

    /**
     * 解析有效 SSH 配置；sshEnabled != 1 时返回 null。
     *
     * sshProfileId 有效（非 null 且 > 0）时必须取到对应 profile：
     * profile 不存在或已删除时抛 BusinessException，绝不静默回退内联字段——
     * 静默回退会把连接打到用户意料之外的 SSH 主机上。
     */
    public static EffectiveSshConfig resolve(DataSource config) {
        if (!isSshEnabled(config)) {
            return null;
        }
        Long profileId = config.getSshProfileId();
        if (profileId != null && profileId > 0) {
            SshProfile profile = sshProfileService != null ? sshProfileService.getEntity(profileId) : null;
            if (profile == null) {
                throw new BusinessException("数据源引用的 SSH 配置不存在或已被删除（sshProfileId=" + profileId
                        + "），请重新选择 SSH 配置或改用内联 SSH 参数");
            }
            return new EffectiveSshConfig(
                    profile.getHost(),
                    profile.getPort(),
                    profile.getUsername(),
                    profile.getAuthType(),
                    decrypt(profile.getPassword()),
                    decrypt(profile.getPrivateKey()),
                    decrypt(profile.getPassphrase()),
                    profile.getTimeout());
        }
        return new EffectiveSshConfig(
                config.getSshHost(),
                config.getSshPort(),
                config.getSshUsername(),
                null,
                decrypt(config.getSshPassword()),
                decrypt(config.getSshPrivateKey()),
                decrypt(config.getSshPassphrase()),
                null);
    }

    /**
     * decryptIfPresent 对非 "enc:" 前缀的值是安全空操作，
     * 因此内联明文（历史数据）与加密存储走同一入口。
     */
    private static String decrypt(String value) {
        return passwordCrypto == null ? value : passwordCrypto.decryptIfPresent(value);
    }

    /**
     * 有效 SSH 配置（密钥已解密）。
     *
     * @param timeout 连接超时，单位秒（与 ssh_profile.timeout 一致）；null 表示用 SshTunnel 默认值
     */
    public record EffectiveSshConfig(String host, Integer port, String username, String authType,
                                     String password, String privateKey, String passphrase, Integer timeout) {
    }
}
