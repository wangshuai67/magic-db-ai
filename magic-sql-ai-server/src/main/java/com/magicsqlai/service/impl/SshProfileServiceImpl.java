package com.magicsqlai.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.dto.SshProfileDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.entity.SshProfile;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.mapper.SshProfileMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.SshProfileService;
import com.magicsqlai.vo.SshProfileVO;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.BeanUtils;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
public class SshProfileServiceImpl extends ServiceImpl<SshProfileMapper, SshProfile> implements SshProfileService {

    private static final String DEFAULT_AUTH_TYPE = "PASSWORD";

    private final DataSourceMapper dataSourceMapper;
    private final DataSourcePasswordCrypto passwordCrypto;

    @Override
    @Transactional
    public SshProfileVO create(SshProfileDTO dto) {
        if (lambdaQuery().eq(SshProfile::getName, dto.getName()).count() > 0) {
            throw new BusinessException("SSH 配置名称已存在");
        }

        SshProfile entity = new SshProfile();
        BeanUtils.copyProperties(dto, entity);
        entity.setId(null);
        entity.setAuthType(normalizeAuthType(dto.getAuthType()));
        entity.setPassword(passwordCrypto.encryptIfPresent(dto.getPassword()));
        entity.setPrivateKey(passwordCrypto.encryptIfPresent(dto.getPrivateKey()));
        entity.setPassphrase(passwordCrypto.encryptIfPresent(dto.getPassphrase()));

        save(entity);
        return convertToVO(entity);
    }

    @Override
    @Transactional
    public SshProfileVO update(Long id, SshProfileDTO dto) {
        SshProfile entity = getById(id);
        if (entity == null) {
            throw new BusinessException("SSH 配置不存在");
        }

        String oldPassword = entity.getPassword();
        String oldPrivateKey = entity.getPrivateKey();
        String oldPassphrase = entity.getPassphrase();

        if (!entity.getName().equals(dto.getName())
                && lambdaQuery().eq(SshProfile::getName, dto.getName()).count() > 0) {
            throw new BusinessException("SSH 配置名称已存在");
        }

        BeanUtils.copyProperties(dto, entity);
        entity.setId(id);
        entity.setAuthType(normalizeAuthType(dto.getAuthType()));

        // 密钥与数据源主密码同理：前端未重传(copyProperties 已覆盖为 null)时保留旧的加密值，
        // 否则会在改名等无关更新时被静默清空，导致隧道连接失败。
        if (isBlank(dto.getPassword())) {
            entity.setPassword(oldPassword);
        } else {
            entity.setPassword(passwordCrypto.encryptIfPresent(dto.getPassword()));
        }
        if (isBlank(dto.getPrivateKey())) {
            entity.setPrivateKey(oldPrivateKey);
        } else {
            entity.setPrivateKey(passwordCrypto.encryptIfPresent(dto.getPrivateKey()));
        }
        if (isBlank(dto.getPassphrase())) {
            entity.setPassphrase(oldPassphrase);
        } else {
            entity.setPassphrase(passwordCrypto.encryptIfPresent(dto.getPassphrase()));
        }

        updateById(entity);
        return convertToVO(entity);
    }

    @Override
    @Transactional
    public void delete(Long id) {
        SshProfile entity = getById(id);
        if (entity == null) {
            throw new BusinessException("SSH 配置不存在");
        }

        long references = countReferences(id);
        if (references > 0) {
            throw new BusinessException("该 SSH 配置仍被 " + references + " 个数据源引用，无法删除");
        }

        removeById(id);
    }

    @Override
    public SshProfileVO getDetail(Long id) {
        SshProfile entity = getById(id);
        if (entity == null) {
            throw new BusinessException("SSH 配置不存在");
        }
        return convertToVO(entity);
    }

    @Override
    public List<SshProfileVO> listAll() {
        return list().stream()
                .map(this::convertToVO)
                .collect(Collectors.toList());
    }

    @Override
    public SshProfile getEntity(Long id) {
        if (id == null) {
            return null;
        }
        return getById(id);
    }

    @Override
    public long countReferences(Long id) {
        if (id == null) {
            return 0;
        }
        return dataSourceMapper.selectCount(new LambdaQueryWrapper<DataSource>()
                .eq(DataSource::getSshProfileId, id));
    }

    private SshProfileVO convertToVO(SshProfile entity) {
        SshProfileVO vo = new SshProfileVO();
        BeanUtils.copyProperties(entity, vo);
        // 密钥不下发：仅告知前端是否已配置，密钥值只允许写入、不允许读取。
        vo.setHasPassword(!isBlank(entity.getPassword()));
        vo.setHasPrivateKey(!isBlank(entity.getPrivateKey()));
        vo.setHasPassphrase(!isBlank(entity.getPassphrase()));
        vo.setUsageCount(countReferences(entity.getId()));
        return vo;
    }

    private String normalizeAuthType(String value) {
        if (isBlank(value)) {
            return DEFAULT_AUTH_TYPE;
        }
        String normalized = value.trim().toUpperCase(java.util.Locale.ROOT);
        return switch (normalized) {
            case "PASSWORD", "PRIVATE_KEY" -> normalized;
            default -> throw new BusinessException("不支持的 SSH 认证方式: " + value);
        };
    }

    private boolean isBlank(String value) {
        return value == null || value.isBlank();
    }
}
