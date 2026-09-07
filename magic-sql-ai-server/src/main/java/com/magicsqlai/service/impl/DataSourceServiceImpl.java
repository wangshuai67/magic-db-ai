package com.magicsqlai.service.impl;

import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.driver.DriverKeyPolicy;
import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.dto.DataSourceDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.enums.DbTypeEnum;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.DataSourceResourceCleanupService;
import com.magicsqlai.service.DataSourceService;
import com.magicsqlai.service.DriverCenterService;
import com.magicsqlai.vo.DataSourceVO;
import org.springframework.beans.BeanUtils;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import lombok.RequiredArgsConstructor;

import java.util.List;
import java.util.Objects;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
public class DataSourceServiceImpl extends ServiceImpl<DataSourceMapper, DataSource> implements DataSourceService {

    private final DataSourcePasswordCrypto passwordCrypto;
    private final DriverCenterService driverCenterService;
    private final DataSourceResourceCleanupService resourceCleanupService;

    @Override
    @Transactional
    public DataSourceVO create(DataSourceDTO dto) {
        // 检查名称是否重复
        if (lambdaQuery().eq(DataSource::getName, dto.getName()).count() > 0) {
            throw new BusinessException("连接名称已存在");
        }

        DataSource entity = new DataSource();
        BeanUtils.copyProperties(dto, entity);
        entity.setEnvironment(normalizeEnvironment(dto.getEnvironment()));
        fillUrlAndDriver(dto, entity);
        entity.setPassword(passwordCrypto.encryptIfPresent(dto.getPassword()));
        entity.setSshPassword(passwordCrypto.encryptIfPresent(dto.getSshPassword()));
        entity.setSshPassphrase(passwordCrypto.encryptIfPresent(dto.getSshPassphrase()));
        entity.setHttpProxyPassword(passwordCrypto.encryptIfPresent(dto.getHttpProxyPassword()));

        save(entity);
        return convertToVO(entity);
    }

    @Override
    @Transactional
    public DataSourceVO update(Long id, DataSourceDTO dto) {
        DataSource entity = getById(id);
        if (entity == null) {
            throw new BusinessException("数据源不存在");
        }

        String oldPassword = entity.getPassword();
        String oldSshPassword = entity.getSshPassword();
        String oldSshPrivateKey = entity.getSshPrivateKey();
        String oldSshPassphrase = entity.getSshPassphrase();
        String oldHttpProxyPassword = entity.getHttpProxyPassword();
        String oldProperties = entity.getProperties();
        String oldDbType = entity.getDbType();
        String oldDriverKey = entity.getDriverKey();
        String oldEnvironment = entity.getEnvironment();

        // 检查名称是否重复
        if (!entity.getName().equals(dto.getName()) && 
                lambdaQuery().eq(DataSource::getName, dto.getName()).count() > 0) {
            throw new BusinessException("连接名称已存在");
        }
        String normalizedEnvironment = isBlank(dto.getEnvironment())
                ? oldEnvironment
                : normalizeEnvironment(dto.getEnvironment());

        BeanUtils.copyProperties(dto, entity);
        entity.setId(id);
        entity.setEnvironment(normalizedEnvironment);
        if (isBlank(dto.getDriverKey()) && !isBlank(oldDriverKey)
                && !DriverKeyPolicy.isApplicationClasspathOnly(oldDriverKey)
                && Objects.equals(oldDbType, dto.getDbType())) {
            entity.setDriverKey(oldDriverKey);
        }
        fillUrlAndDriver(dto, entity);
        if (dto.getPassword() == null || dto.getPassword().isBlank()) {
            entity.setPassword(oldPassword);
        } else {
            entity.setPassword(passwordCrypto.encryptIfPresent(dto.getPassword()));
        }
        // SSH 密钥与主密码同理:前端未重传(copyProperties 已覆盖为 null)时保留旧的加密值，
        // 否则会在改名等无关更新时被静默清空，导致隧道连接失败。
        if (dto.getSshPassword() == null || dto.getSshPassword().isBlank()) {
            entity.setSshPassword(oldSshPassword);
        } else {
            entity.setSshPassword(passwordCrypto.encryptIfPresent(dto.getSshPassword()));
        }
        if (dto.getSshPrivateKey() == null || dto.getSshPrivateKey().isBlank()) {
            entity.setSshPrivateKey(oldSshPrivateKey);
        }
        if (dto.getSshPassphrase() == null || dto.getSshPassphrase().isBlank()) {
            entity.setSshPassphrase(oldSshPassphrase);
        } else {
            entity.setSshPassphrase(passwordCrypto.encryptIfPresent(dto.getSshPassphrase()));
        }
        // 代理密码同上：前端编辑时不回填密码，未重传即保留旧的加密值
        if (dto.getHttpProxyPassword() == null || dto.getHttpProxyPassword().isBlank()) {
            entity.setHttpProxyPassword(oldHttpProxyPassword);
        } else {
            entity.setHttpProxyPassword(passwordCrypto.encryptIfPresent(dto.getHttpProxyPassword()));
        }
        if (dto.getProperties() == null || dto.getProperties().isBlank()) {
            entity.setProperties(oldProperties);
        }
        // sshProfileId 是新增列，旧数据必为 null，无需“旧客户端保留”语义：
        // update 总是以 DTO 值覆盖（copyProperties 已赋值），前端传 null 即清除引用；
        // 实体字段 updateStrategy=IGNORED 保证 null 也会写入 updateById 的 SQL。
        updateById(entity);
        if (entity.getDriverKey() == null) {
            update(new LambdaUpdateWrapper<DataSource>()
                    .eq(DataSource::getId, id)
                    .set(DataSource::getDriverKey, null));
        }
        resourceCleanupService.cleanupAfterCommit(id);
        return convertToVO(entity);
    }

    @Override
    @Transactional
    public void delete(Long id) {
        DataSource entity = getById(id);
        if (entity == null) {
            throw new BusinessException("数据源不存在");
        }

        removeById(id);
        resourceCleanupService.cleanupAfterCommit(id);
    }

    @Override
    public DataSourceVO getDetail(Long id) {
        DataSource entity = getById(id);
        if (entity == null) {
            throw new BusinessException("数据源不存在");
        }
        return convertToVO(entity);
    }

    @Override
    public List<DataSourceVO> listAll() {
        return list().stream()
                .map(this::convertToVO)
                .collect(Collectors.toList());
    }

    @Override
    public boolean testConnection(Long id) {
        DataSource entity = getById(id);
        if (entity == null) {
            throw new BusinessException("数据源不存在");
        }
        DataSource decrypted = withDecryptedPassword(entity);
        assertJdbcTestSupported(decrypted.getDbType());
        fillUrlAndDriverIfMissing(decrypted);
        return DynamicDataSource.testConnection(decrypted);
    }

    @Override
    public boolean testConnection(DataSourceDTO dto) {
        assertJdbcTestSupported(dto.getDbType());
        DataSource entity = new DataSource();
        BeanUtils.copyProperties(dto, entity);
        fillUrlAndDriver(dto, entity);
        
        return DynamicDataSource.testConnection(entity);
    }

    private void fillUrlAndDriver(DataSourceDTO dto, DataSource entity) {
        DbTypeEnum dbType = resolveDbType(dto.getDbType());
        if (dbType == DbTypeEnum.MONGODB_NATIVE) {
            entity.setDbType(DbTypeEnum.MONGODB_NATIVE.name());
        }
        if (dbType.isNative()) {
            entity.setUrl("");
            entity.setDriverClass("");
            entity.setDriverKey(null);
            return;
        }

        if (entity.getUrl() == null || entity.getUrl().isBlank()) {
            entity.setUrl(dbType.buildUrl(dto.getHost(), dto.getPort(), dto.getDatabaseName(), dto.getProperties()));
        }

        if (entity.getDriverClass() == null || entity.getDriverClass().isBlank()) {
            entity.setDriverClass(dbType.getDriverClass());
        }

        if (isBlank(entity.getDriverKey())) {
            entity.setDriverKey(driverCenterService.resolveDriverKey(dto.getDriverKey(), dto.getDbType(), entity.getDriverClass()));
        } else if (!isBlank(dto.getDriverKey())) {
            entity.setDriverKey(driverCenterService.resolveDriverKey(dto.getDriverKey(), dto.getDbType(), entity.getDriverClass()));
        }
    }

    private DbTypeEnum resolveDbType(String name) {
        try {
            return DbTypeEnum.fromName(name);
        } catch (IllegalArgumentException e) {
            throw new BusinessException("不支持的数据库类型: " + name);
        }
    }

    private void assertJdbcTestSupported(String dbTypeName) {
        DbTypeEnum dbType = resolveDbType(dbTypeName);
        if (dbType.isNative()) {
            throw new BusinessException(dbType.getDisplayName() + " 请使用 NoSQL 专用连接测试接口");
        }
    }

    private void fillUrlAndDriverIfMissing(DataSource entity) {
        DbTypeEnum dbType = resolveDbType(entity.getDbType());
        if (dbType.isNative()) {
            entity.setUrl("");
            entity.setDriverClass("");
            entity.setDriverKey(null);
            return;
        }

        if (entity.getUrl() == null || entity.getUrl().isBlank()) {
            entity.setUrl(dbType.buildUrl(entity.getHost(), entity.getPort(), entity.getDatabaseName(), entity.getProperties()));
        }

        if (entity.getDriverClass() == null || entity.getDriverClass().isBlank()) {
            entity.setDriverClass(dbType.getDriverClass());
        }

        if (isBlank(entity.getDriverKey())) {
            entity.setDriverKey(driverCenterService.resolveDriverKey(null, entity.getDbType(), entity.getDriverClass()));
        }
    }

    private DataSourceVO convertToVO(DataSource entity) {
        DataSourceVO vo = new DataSourceVO();
        BeanUtils.copyProperties(entity, vo);
        return vo;
    }

    private DataSource withDecryptedPassword(DataSource entity) {
        DataSource copy = new DataSource();
        BeanUtils.copyProperties(entity, copy);
        copy.setPassword(passwordCrypto.decryptIfPresent(entity.getPassword()));
        copy.setSshPassword(passwordCrypto.decryptIfPresent(entity.getSshPassword()));
        copy.setSshPassphrase(passwordCrypto.decryptIfPresent(entity.getSshPassphrase()));
        copy.setHttpProxyPassword(passwordCrypto.decryptIfPresent(entity.getHttpProxyPassword()));
        return copy;
    }

    private String normalizeEnvironment(String value) {
        if (isBlank(value)) {
            return null;
        }
        String normalized = value.trim().toUpperCase(java.util.Locale.ROOT);
        return switch (normalized) {
            case "DEV", "TEST", "SIT", "UAT", "STAGING", "PROD" -> normalized;
            default -> throw new BusinessException("不支持的环境标识: " + value);
        };
    }

    private boolean isBlank(String value) {
        return value == null || value.isBlank();
    }
}
