package com.magicsqlai.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.dto.LocalAccountSetupDTO;
import com.magicsqlai.dto.LocalLoginDTO;
import com.magicsqlai.dto.LocalPasswordUpdateDTO;
import com.magicsqlai.entity.SysUser;
import com.magicsqlai.entity.Tenant;
import com.magicsqlai.mapper.SysUserMapper;
import com.magicsqlai.mapper.TenantMapper;
import com.magicsqlai.service.SysUserService;
import com.magicsqlai.vo.LocalAuthSessionVO;
import com.magicsqlai.vo.LocalAuthStatusVO;
import com.magicsqlai.vo.LocalUserVO;
import com.magicsqlai.vo.LocalWorkspaceVO;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.spec.KeySpec;
import java.time.LocalDateTime;
import java.util.Base64;
import java.util.List;

@Service
@RequiredArgsConstructor
public class SysUserServiceImpl implements SysUserService {

    private static final String LOCAL_TENANT_TYPE = "local";
    private static final String DEFAULT_WORKSPACE_NAME = "本地工作区";
    private static final String DEFAULT_USERNAME = "admin";
    private static final String DEFAULT_DISPLAY_NAME = "本地管理员";
    private static final int LOCAL_PASSWORD_MIN_LENGTH = 4;
    private static final int PBKDF2_ITERATIONS = 120_000;
    private static final int PBKDF2_KEY_LENGTH = 256;

    private final SysUserMapper sysUserMapper;
    private final TenantMapper tenantMapper;

    @Override
    public LocalAuthStatusVO getLocalAuthStatus() {
        LocalAuthStatusVO status = new LocalAuthStatusVO();
        SysUser user = firstUser();
        status.setInitialized(user != null);
        status.setHasPassword(user != null && hasText(user.getPassword()));
        status.setWorkspace(toWorkspaceVO(resolveLocalTenant(user != null)));
        if (user != null) {
            status.setUsername(user.getUsername());
            status.setDisplayName(resolveDisplayName(user));
        } else {
            status.setUsername(DEFAULT_USERNAME);
            status.setDisplayName(DEFAULT_DISPLAY_NAME);
        }
        return status;
    }

    @Override
    public LocalAuthSessionVO setupLocalAdmin(LocalAccountSetupDTO dto) {
        if (sysUserMapper.selectCount(null) > 0) {
            throw new BusinessException(409, "Local account already initialized");
        }
        String password = dto != null ? dto.getPassword() : null;
        validateOptionalLocalPassword(password);
        Tenant tenant = ensureLocalTenant(dto != null ? dto.getWorkspaceName() : null);

        SysUser user = new SysUser();
        user.setTenantId(tenant.getId());
        user.setUsername(normalizeUsername(dto != null ? dto.getUsername() : null));
        user.setPassword(hasText(password) ? hashPassword(password) : null);
        user.setNickname(normalizeDisplayName(dto != null ? dto.getDisplayName() : null));
        user.setRole("OWNER");
        user.setStatus(1);
        user.setLastLoginTime(LocalDateTime.now());
        sysUserMapper.insert(user);
        return toSessionVO(user, tenant);
    }

    @Override
    public LocalAuthSessionVO loginLocal(LocalLoginDTO dto) {
        String username = normalizeUsername(dto != null ? dto.getUsername() : null);
        String password = dto != null ? dto.getPassword() : null;
        SysUser user = findByUsername(username);
        if (user == null || user.getStatus() == null || user.getStatus() == 0) {
            throw new BusinessException(401, "Account is not available");
        }
        boolean hasStoredPassword = hasText(user.getPassword());
        if (hasStoredPassword && !verifyPassword(password, user.getPassword())) {
            throw new BusinessException(401, "Invalid password");
        }
        boolean legacyHash = hasStoredPassword && !user.getPassword().startsWith("pbkdf2_sha256$");
        Tenant tenant = resolveLocalTenant(true);
        if (user.getTenantId() == null && tenant != null) {
            user.setTenantId(tenant.getId());
        }
        if (legacyHash) {
            user.setPassword(hashPassword(password));
        }
        user.setLastLoginTime(LocalDateTime.now());
        sysUserMapper.updateById(user);
        return toSessionVO(user, tenant);
    }

    @Override
    public LocalAuthSessionVO updateLocalPassword(LocalPasswordUpdateDTO dto) {
        SysUser user = firstUser();
        if (user == null) {
            throw new BusinessException(404, "Local account is not initialized");
        }
        String password = dto != null ? dto.getPassword() : null;
        validateRequiredLocalPassword(password);
        if (hasText(user.getPassword())) {
            String currentPassword = dto != null ? dto.getCurrentPassword() : null;
            if (!verifyPassword(currentPassword, user.getPassword())) {
                throw new BusinessException(401, "当前密码不正确");
            }
        }
        Tenant tenant = resolveLocalTenant(true);
        if (user.getTenantId() == null && tenant != null) {
            user.setTenantId(tenant.getId());
        }
        user.setPassword(hashPassword(password));
        user.setLastLoginTime(LocalDateTime.now());
        sysUserMapper.updateById(user);
        return toSessionVO(user, tenant);
    }

    @Override
    public LocalAuthSessionVO getDefaultLocalSession() {
        SysUser user = firstUser();
        if (user == null) {
            throw new BusinessException(404, "Local account is not initialized");
        }
        return toSessionVO(user, resolveLocalTenant(true));
    }

    @Override
    public SysUser register(String username, String password, String nickname) {
        username = normalizeUsername(username);
        LambdaQueryWrapper<SysUser> qw = new LambdaQueryWrapper<>();
        qw.eq(SysUser::getUsername, username);
        if (sysUserMapper.selectCount(qw) > 0) {
            throw new BusinessException("Username already exists");
        }
        Tenant tenant = resolveLocalTenant(true);
        SysUser user = new SysUser();
        user.setTenantId(tenant != null ? tenant.getId() : null);
        user.setUsername(username);
        user.setPassword(hashPassword(password));
        user.setNickname(normalizeDisplayName(nickname));
        user.setRole("USER");
        user.setStatus(1);
        sysUserMapper.insert(user);
        user.setPassword(null);
        return user;
    }

    @Override
    public SysUser login(String username, String password) {
        SysUser user = findByUsername(normalizeUsername(username));
        if (user == null || user.getStatus() == null || user.getStatus() == 0) {
            throw new BusinessException("Account is not available");
        }
        if (!verifyPassword(password, user.getPassword())) {
            throw new BusinessException("Invalid password");
        }
        user.setLastLoginTime(LocalDateTime.now());
        sysUserMapper.updateById(user);
        user.setPassword(null);
        return user;
    }

    @Override
    public SysUser getById(Long id) {
        SysUser user = sysUserMapper.selectById(id);
        if (user != null) {
            user.setPassword(null);
        }
        return user;
    }

    @Override
    public List<SysUser> list() {
        List<SysUser> users = sysUserMapper.selectList(null);
        users.forEach(user -> user.setPassword(null));
        return users;
    }

    @Override
    public void update(SysUser user) {
        if (user != null && hasText(user.getPassword())) {
            user.setPassword(hashPassword(user.getPassword()));
        }
        sysUserMapper.updateById(user);
    }

    @Override
    public void delete(Long id) {
        sysUserMapper.deleteById(id);
    }

    private String hashPassword(String password) {
        if (!hasText(password)) {
            throw new BusinessException(400, "Password is required");
        }
        byte[] salt = new byte[16];
        new SecureRandom().nextBytes(salt);
        try {
            byte[] hash = pbkdf2(password, salt, PBKDF2_ITERATIONS);
            return "pbkdf2_sha256$" + PBKDF2_ITERATIONS + "$"
                    + Base64.getEncoder().encodeToString(salt) + "$"
                    + Base64.getEncoder().encodeToString(hash);
        } catch (Exception e) {
            throw new BusinessException("Failed to hash password", e);
        }
    }

    private boolean verifyPassword(String password, String stored) {
        if (!hasText(password) || !hasText(stored)) {
            return false;
        }
        if (stored.startsWith("pbkdf2_sha256$")) {
            return verifyPbkdf2Password(password, stored);
        }
        return verifyLegacySha256Password(password, stored);
    }

    private boolean verifyPbkdf2Password(String password, String stored) {
        try {
            String[] parts = stored.split("\\$");
            if (parts.length != 4) return false;
            int iterations = Integer.parseInt(parts[1]);
            byte[] salt = Base64.getDecoder().decode(parts[2]);
            byte[] expected = Base64.getDecoder().decode(parts[3]);
            byte[] actual = pbkdf2(password, salt, iterations);
            return MessageDigest.isEqual(actual, expected);
        } catch (Exception e) {
            return false;
        }
    }

    private boolean verifyLegacySha256Password(String password, String stored) {
        try {
            int idx = stored.indexOf('$');
            if (idx < 0) return false;
            byte[] salt = Base64.getDecoder().decode(stored.substring(0, idx));
            byte[] expected = Base64.getDecoder().decode(stored.substring(idx + 1));
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            md.update(salt);
            byte[] actual = md.digest(password.getBytes(StandardCharsets.UTF_8));
            return MessageDigest.isEqual(actual, expected);
        } catch (Exception e) {
            return false;
        }
    }

    private byte[] pbkdf2(String password, byte[] salt, int iterations) throws Exception {
        KeySpec spec = new PBEKeySpec(password.toCharArray(), salt, iterations, PBKDF2_KEY_LENGTH);
        return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).getEncoded();
    }

    private SysUser firstUser() {
        LambdaQueryWrapper<SysUser> qw = new LambdaQueryWrapper<>();
        qw.orderByAsc(SysUser::getId);
        qw.last("LIMIT 1");
        return sysUserMapper.selectOne(qw);
    }

    private SysUser findByUsername(String username) {
        LambdaQueryWrapper<SysUser> qw = new LambdaQueryWrapper<>();
        qw.eq(SysUser::getUsername, username);
        return sysUserMapper.selectOne(qw);
    }

    private Tenant resolveLocalTenant(boolean createIfMissing) {
        LambdaQueryWrapper<Tenant> qw = new LambdaQueryWrapper<>();
        qw.eq(Tenant::getType, LOCAL_TENANT_TYPE);
        qw.orderByAsc(Tenant::getId);
        qw.last("LIMIT 1");
        Tenant tenant = tenantMapper.selectOne(qw);
        if (tenant == null && createIfMissing) {
            tenant = ensureLocalTenant(null);
        }
        return tenant;
    }

    private Tenant ensureLocalTenant(String workspaceName) {
        Tenant existing = resolveLocalTenant(false);
        if (existing != null) {
            return existing;
        }
        Tenant tenant = new Tenant();
        tenant.setName(hasText(workspaceName) ? workspaceName.trim() : DEFAULT_WORKSPACE_NAME);
        tenant.setType(LOCAL_TENANT_TYPE);
        tenantMapper.insert(tenant);
        return tenant;
    }

    private String normalizeUsername(String username) {
        return hasText(username) ? username.trim() : DEFAULT_USERNAME;
    }

    private String normalizeDisplayName(String displayName) {
        return hasText(displayName) ? displayName.trim() : DEFAULT_DISPLAY_NAME;
    }

    private String resolveDisplayName(SysUser user) {
        return hasText(user.getNickname()) ? user.getNickname().trim() : user.getUsername();
    }

    private boolean hasText(String value) {
        return value != null && !value.trim().isEmpty();
    }

    private void validateOptionalLocalPassword(String password) {
        if (hasText(password)) {
            validateRequiredLocalPassword(password);
        }
    }

    private void validateRequiredLocalPassword(String password) {
        if (!hasText(password) || password.length() < LOCAL_PASSWORD_MIN_LENGTH) {
            throw new BusinessException(400, "密码至少 4 位");
        }
    }

    private LocalAuthSessionVO toSessionVO(SysUser user, Tenant tenant) {
        LocalAuthSessionVO vo = new LocalAuthSessionVO();
        vo.setUser(toUserVO(user));
        vo.setWorkspace(toWorkspaceVO(tenant));
        return vo;
    }

    private LocalUserVO toUserVO(SysUser user) {
        LocalUserVO vo = new LocalUserVO();
        vo.setId(user.getId());
        vo.setTenantId(user.getTenantId());
        vo.setUsername(user.getUsername());
        vo.setDisplayName(resolveDisplayName(user));
        vo.setEmail(user.getEmail());
        vo.setAvatar(user.getAvatar());
        vo.setRole(normalizeRole(user.getRole()));
        vo.setHasPassword(hasText(user.getPassword()));
        return vo;
    }

    private LocalWorkspaceVO toWorkspaceVO(Tenant tenant) {
        LocalWorkspaceVO vo = new LocalWorkspaceVO();
        if (tenant != null) {
            vo.setId(tenant.getId());
            vo.setName(tenant.getName());
            vo.setType(tenant.getType());
        } else {
            vo.setId(0L);
            vo.setName(DEFAULT_WORKSPACE_NAME);
            vo.setType(LOCAL_TENANT_TYPE);
        }
        vo.setMemberCount(Math.toIntExact(sysUserMapper.selectCount(null)));
        return vo;
    }

    private String normalizeRole(String role) {
        if (!hasText(role)) {
            return "member";
        }
        return switch (role.trim().toUpperCase()) {
            case "OWNER", "ADMIN" -> role.trim().toLowerCase();
            case "GUEST", "VIEWER" -> "viewer";
            default -> "member";
        };
    }
}
