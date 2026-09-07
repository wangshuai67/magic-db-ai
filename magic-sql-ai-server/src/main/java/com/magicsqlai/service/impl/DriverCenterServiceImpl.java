package com.magicsqlai.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.dto.DriverDTO;
import com.magicsqlai.driver.DriverKeyPolicy;
import com.magicsqlai.driver.registry.ArtifactSet;
import com.magicsqlai.driver.registry.DriverRegistryService;
import com.magicsqlai.driver.registry.Gavec;
import com.magicsqlai.driver.registry.RegistryDriver;
import com.magicsqlai.entity.DriverDescriptor;
import com.magicsqlai.entity.DriverLibrary;
import com.magicsqlai.enums.DbTypeEnum;
import com.magicsqlai.mapper.DriverDescriptorMapper;
import com.magicsqlai.mapper.DriverLibraryMapper;
import com.magicsqlai.service.DriverCenterService;
import com.magicsqlai.service.DriverRuntimeService;
import com.magicsqlai.vo.DriverFileInfoVO;
import com.magicsqlai.vo.DriverLibraryVO;
import com.magicsqlai.vo.DriverVO;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.multipart.MultipartFile;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

@Service
public class DriverCenterServiceImpl implements DriverCenterService {

    private static final TypeReference<Map<String, String>> STRING_MAP = new TypeReference<>() {};
    private static final TypeReference<List<DriverFileInfoVO>> FILE_LIST = new TypeReference<>() {};
    private static final Pattern SAFE_KEY = Pattern.compile("[^a-z0-9-]+");
    private static final String REDSHIFT_DRIVER_KEY = "redshift";
    private static final String LEGACY_REDSHIFT_DRIVER_CLASS = "com.amazon.redshift.jdbc.Driver";
    private static final String REDSHIFT_DRIVER_CLASS = "com.amazon.redshift.Driver";
    private static final String GBASE8S_DRIVER_KEY = "gbase8s";
    private static final String LEGACY_GBASE8S_DRIVER_CLASS = "com.gbasedbt.jdbc.IfxDriver";
    private static final String GBASE8S_DRIVER_CLASS = "com.gbasedbt.jdbc.Driver";
    private static final String BIGQUERY_DRIVER_KEY = "bigquery";
    private static final String LEGACY_BIGQUERY_DRIVER_CLASS = "com.simba.googlebigquery.jdbc.Driver";
    private static final String BIGQUERY_DRIVER_CLASS = "com.google.cloud.bigquery.jdbc.BigQueryDriver";
    private static final String LEGACY_BIGQUERY_SAMPLE_URL =
            "jdbc:bigquery://https://www.googleapis.com/bigquery/v2:443;ProjectId=${database}";
    private static final String LEGACY_MONGODB_DRIVER_KEY = "mongodb";
    private static final String LEGACY_MONGODB_JDBC_DRIVER_CLASS = "com.mongodb.jdbc.MongoDriver";

    private final DriverDescriptorMapper descriptorMapper;
    private final DriverLibraryMapper libraryMapper;
    private final ObjectMapper objectMapper;
    private final DriverRuntimeService driverRuntimeService;
    private final DriverLifecycleCoordinator lifecycleCoordinator;
    private final DriverRegistryService driverRegistryService;
    private final PlatformTransactionManager transactionManager;

    public DriverCenterServiceImpl(DriverDescriptorMapper descriptorMapper,
                                   DriverLibraryMapper libraryMapper,
                                   ObjectMapper objectMapper,
                                   DriverRuntimeService driverRuntimeService,
                                   DriverLifecycleCoordinator lifecycleCoordinator,
                                   DriverRegistryService driverRegistryService) {
        this(descriptorMapper, libraryMapper, objectMapper, driverRuntimeService,
                lifecycleCoordinator, driverRegistryService, null);
    }

    @Autowired
    public DriverCenterServiceImpl(DriverDescriptorMapper descriptorMapper,
                                   DriverLibraryMapper libraryMapper,
                                   ObjectMapper objectMapper,
                                   DriverRuntimeService driverRuntimeService,
                                   DriverLifecycleCoordinator lifecycleCoordinator,
                                   DriverRegistryService driverRegistryService,
                                   PlatformTransactionManager transactionManager) {
        this.descriptorMapper = descriptorMapper;
        this.libraryMapper = libraryMapper;
        this.objectMapper = objectMapper;
        this.driverRuntimeService = driverRuntimeService;
        this.lifecycleCoordinator = lifecycleCoordinator;
        this.driverRegistryService = driverRegistryService;
        this.transactionManager = transactionManager;
    }

    @Override
    public List<DriverVO> list(boolean includeDisabled) {
        ensureSeedData();
        LambdaQueryWrapper<DriverDescriptor> qw = new LambdaQueryWrapper<>();
        if (!includeDisabled) {
            qw.eq(DriverDescriptor::getDisabled, 0);
        }
        qw.orderByDesc(DriverDescriptor::getPromoted)
                .orderByAsc(DriverDescriptor::getCategory)
                .orderByAsc(DriverDescriptor::getName);
        return descriptorMapper.selectList(qw).stream()
                .filter(descriptor -> !DriverKeyPolicy.isApplicationClasspathOnly(
                        descriptor.getDriverKey()))
                .filter(descriptor -> !isLegacyMongoJdbcDescriptor(descriptor))
                .map(this::toVO)
                .collect(Collectors.toList());
    }

    @Override
    public DriverVO get(String driverKey) {
        ensureSeedData();
        String canonicalKey = "mongodb".equalsIgnoreCase(driverKey) ? "mongodb-native" : driverKey;
        DriverDTO defaults = defaultDriver(canonicalKey);
        if (defaults != null) {
            reconcileBuiltinDriver(defaults);
        }
        return toVO(required(canonicalKey));
    }

    @Override
    @Transactional
    public DriverVO create(DriverDTO dto) {
        ensureSeedData();
        String requestedKey = dto.getId() == null || dto.getId().isBlank()
                ? dto.getName()
                : dto.getId();
        if (DriverKeyPolicy.isApplicationClasspathOnly(requestedKey)) {
            throw new BusinessException(400, "H2 由应用 classpath 提供，不在驱动中心管理");
        }
        String key = uniqueKey(dto.getId(), dto.getName());
        if (DriverKeyPolicy.isApplicationClasspathOnly(key)) {
            throw new BusinessException(400, "H2 由应用 classpath 提供，不在驱动中心管理");
        }
        DriverDescriptor descriptor = new DriverDescriptor();
        descriptor.setDriverKey(key);
        applyDto(descriptor, dto, true);
        descriptor.setCustom(1);
        descriptor.setDisabled(0);
        descriptorMapper.insert(descriptor);
        replaceLibraries(descriptor.getId(), dto.getLibraries());
        return toVO(required(key));
    }

    @Override
    @Transactional
    public DriverVO update(String driverKey, DriverDTO dto) {
        ensureSeedData();
        DriverDescriptor descriptor = required(driverKey);
        return lifecycleCoordinator.execute(driverKey, () -> {
            applyDto(descriptor, dto, false);
            descriptorMapper.updateById(descriptor);
            replaceLibraries(descriptor.getId(), dto.getLibraries());
            return toVO(required(driverKey));
        });
    }

    @Override
    @Transactional
    public DriverVO copy(String driverKey) {
        ensureSeedData();
        DriverVO source = toVO(required(driverKey));
        DriverDTO dto = new DriverDTO();
        dto.setName(source.getName() + " (副本)");
        dto.setDescription(source.getDescription());
        dto.setCategory(source.getCategory());
        dto.setDriverClass(source.getDriverClass());
        dto.setSampleUrl(source.getSampleUrl());
        dto.setDefaultPort(source.getDefaultPort());
        dto.setDefaultDatabase(source.getDefaultDatabase());
        dto.setDefaultUser(source.getDefaultUser());
        dto.setWebUrl(source.getWebUrl());
        dto.setIcon(source.getIcon());
        dto.setEmbedded(source.getEmbedded());
        dto.setPromoted(false);
        dto.setCustom(true);
        dto.setLibraries(copyLibraryDefinitions(source.getLibraries()));
        dto.setConnectionProperties(source.getConnectionProperties());
        dto.setProviderId(source.getProviderId());
        dto.setAnonymousAccess(source.getAnonymousAccess());
        dto.setAllowsEmptyPassword(source.getAllowsEmptyPassword());
        dto.setPropagateDriverProperties(source.getPropagateDriverProperties());
        dto.setThreadSafe(source.getThreadSafe());
        dto.setInstantiable(source.getInstantiable());
        dto.setDisabled(false);
        dto.setDriverParameters(source.getDriverParameters());
        return create(dto);
    }

    @Override
    @Transactional
    public void disable(String driverKey) {
        DriverDescriptor descriptor = required(driverKey);
        lifecycleCoordinator.execute(driverKey, () -> {
            descriptor.setDisabled(1);
            descriptorMapper.updateById(descriptor);
        });
    }

    @Override
    @Transactional
    public void restore(String driverKey) {
        DriverDescriptor descriptor = required(driverKey);
        lifecycleCoordinator.execute(driverKey, () -> {
            descriptor.setDisabled(0);
            descriptorMapper.updateById(descriptor);
        });
    }

    @Override
    @Transactional
    public DriverVO resetToDefault(String driverKey) {
        ensureSeedData();
        DriverDescriptor current = required(driverKey);
        if (truthy(current.getCustom())) {
            throw new BusinessException("自定义驱动没有内置默认值");
        }
        DriverDTO defaults = defaultDriver(current.getDriverKey());
        if (defaults == null) {
            throw new BusinessException("未找到内置默认值: " + driverKey);
        }
        return lifecycleCoordinator.execute(driverKey, () -> {
            applyDto(current, defaults, false);
            current.setCustom(0);
            current.setDisabled(0);
            descriptorMapper.updateById(current);
            replaceLibraries(current.getId(), defaults.getLibraries());
            return toVO(required(driverKey));
        });
    }

    @Override
    public String resolveDriverKey(String requestedDriverKey, String dbType, String driverClass) {
        ensureSeedData();
        if (DriverKeyPolicy.isApplicationClasspathOnly(requestedDriverKey)
                || ((requestedDriverKey == null || requestedDriverKey.isBlank())
                && DriverKeyPolicy.isApplicationClasspathOnly(dbType))) {
            return null;
        }
        if (requestedDriverKey != null && !requestedDriverKey.isBlank()) {
            DriverDescriptor requested = activeByKey(requestedDriverKey);
            if (requested == null) {
                throw new BusinessException("驱动不存在或已禁用: " + requestedDriverKey);
            }
            return requested.getDriverKey();
        }

        DbTypeEnum resolvedType = null;
        String defaultKey = "";
        try {
            resolvedType = DbTypeEnum.fromName(dbType);
            if (resolvedType.isNative()) {
                return null;
            }
            defaultKey = resolvedType == DbTypeEnum.SCYLLADB
                    ? keyOf(DbTypeEnum.CASSANDRA)
                    : keyOf(resolvedType);
        } catch (Exception ignored) {
            // DataSourceService keeps dbType validation; this fallback is only for defensive resolution.
        }
        DriverDescriptor byType = activeByKey(defaultKey);
        if (byType != null) {
            return byType.getDriverKey();
        }

        if (resolvedType == null && driverClass != null && !driverClass.isBlank()) {
            DriverDescriptor byClass = descriptorMapper.selectOne(new LambdaQueryWrapper<DriverDescriptor>()
                    .eq(DriverDescriptor::getDriverClass, driverClass)
                    .eq(DriverDescriptor::getDisabled, 0)
                    .orderByAsc(DriverDescriptor::getCustom)
                    .orderByDesc(DriverDescriptor::getPromoted)
                    .last("LIMIT 1"));
            if (byClass != null) {
                return byClass.getDriverKey();
            }
        }
        String label = resolvedType == null ? defaultString(dbType, "") : resolvedType.getDisplayName();
        throw new BusinessException("未找到可用默认驱动: " + label + "，请先在驱动中心启用或添加驱动");
    }

    @Override
    public List<String> findDriverClasses(String driverKey) {
        DriverDescriptor descriptor = required(driverKey);
        return driverRuntimeService.findDriverClasses(descriptor, libraries(descriptor.getId()));
    }

    @Override
    @Transactional
    public DriverLibraryVO uploadLibrary(String driverKey, MultipartFile file) {
        DriverDescriptor descriptor = required(driverKey);
        int sortOrder = libraries(descriptor.getId()).size();
        DriverLibrary library = driverRuntimeService.storeUploadedJar(descriptor, file, sortOrder);
        return toLibraryVO(descriptor, library);
    }

    @Override
    @Transactional
    public void removeLibrary(String driverKey, int libraryIndex) {
        DriverDescriptor descriptor = required(driverKey);
        DriverLibrary library = libraryByIndex(descriptor.getId(), libraryIndex);
        lifecycleCoordinator.execute(descriptor.getDriverKey(), () -> {
            if (libraryMapper.deleteById(library.getId()) != 1) {
                throw new BusinessException("驱动库状态已变化，请刷新后重试");
            }
            driverRuntimeService.deleteLibraryFilesAfterCommit(library);
        });
    }

    private DriverDescriptor required(String driverKey) {
        if (DriverKeyPolicy.isApplicationClasspathOnly(driverKey)) {
            throw new BusinessException(404, "驱动中心不管理应用内置 H2 驱动");
        }
        DriverDescriptor descriptor = descriptorMapper.selectOne(new LambdaQueryWrapper<DriverDescriptor>()
                .eq(DriverDescriptor::getDriverKey, driverKey)
                .last("LIMIT 1"));
        if (descriptor == null) {
            throw new BusinessException("驱动不存在: " + driverKey);
        }
        return descriptor;
    }

    private DriverDescriptor activeByKey(String driverKey) {
        if (driverKey == null || driverKey.isBlank()) {
            return null;
        }
        return descriptorMapper.selectOne(new LambdaQueryWrapper<DriverDescriptor>()
                .eq(DriverDescriptor::getDriverKey, driverKey)
                .eq(DriverDescriptor::getDisabled, 0)
                .last("LIMIT 1"));
    }

    private DriverLibrary libraryByIndex(Long driverId, int libraryIndex) {
        List<DriverLibrary> libraries = libraries(driverId);
        if (libraryIndex < 0 || libraryIndex >= libraries.size()) {
            throw new BusinessException("驱动库不存在");
        }
        return libraries.get(libraryIndex);
    }

    private List<DriverLibrary> libraries(Long driverId) {
        return libraryMapper.selectList(new LambdaQueryWrapper<DriverLibrary>()
                .eq(DriverLibrary::getDriverId, driverId)
                .orderByAsc(DriverLibrary::getSortOrder)
                .orderByAsc(DriverLibrary::getId));
    }

    private void applyDto(DriverDescriptor descriptor, DriverDTO dto, boolean creating) {
        descriptor.setName(defaultString(dto.getName(), descriptor.getName()));
        descriptor.setDescription(defaultString(dto.getDescription(), ""));
        descriptor.setCategory(defaultString(dto.getCategory(), "sql"));
        descriptor.setDriverClass(defaultString(dto.getDriverClass(), ""));
        descriptor.setSampleUrl(defaultString(dto.getSampleUrl(), ""));
        descriptor.setDefaultPort(dto.getDefaultPort());
        descriptor.setDefaultDatabase(defaultString(dto.getDefaultDatabase(), ""));
        descriptor.setDefaultUser(defaultString(dto.getDefaultUser(), ""));
        descriptor.setWebUrl(defaultString(dto.getWebUrl(), ""));
        descriptor.setIcon(defaultString(dto.getIcon(), "icon-DB"));
        descriptor.setEmbedded(bool(dto.getEmbedded()));
        descriptor.setPromoted(bool(dto.getPromoted()));
        if (creating || dto.getCustom() != null) {
            descriptor.setCustom(bool(dto.getCustom()));
        }
        descriptor.setConnectionProperties(writeJson(dto.getConnectionProperties()));
        descriptor.setProviderId(defaultString(dto.getProviderId(), providerId(descriptor.getDriverKey(), descriptor.getDriverClass())));
        descriptor.setAnonymousAccess(bool(dto.getAnonymousAccess()));
        descriptor.setAllowsEmptyPassword(bool(dto.getAllowsEmptyPassword()));
        descriptor.setPropagateDriverProperties(bool(dto.getPropagateDriverProperties()));
        descriptor.setThreadSafe(dto.getThreadSafe() == null ? 1 : bool(dto.getThreadSafe()));
        descriptor.setInstantiable(dto.getInstantiable() == null ? 1 : bool(dto.getInstantiable()));
        if (creating || dto.getDisabled() != null) {
            descriptor.setDisabled(bool(dto.getDisabled()));
        }
        descriptor.setDriverParameters(writeJson(dto.getDriverParameters()));
    }

    private List<DriverLibraryVO> copyLibraryDefinitions(List<DriverLibraryVO> source) {
        if (source == null) {
            return List.of();
        }
        return source.stream().map(item -> {
            DriverLibraryVO copy = new DriverLibraryVO();
            copy.setName(item.getName());
            copy.setType(item.getType());
            copy.setVersion(item.getVersion());
            copy.setSize("");
            copy.setStatus("missing");
            copy.setPath("");
            copy.setMavenCoords(item.getMavenCoords());
            copy.setFiles(List.of());
            return copy;
        }).toList();
    }

    private void replaceLibraries(Long driverId, List<DriverLibraryVO> source) {
        Map<Long, DriverLibrary> remaining = new LinkedHashMap<>();
        for (DriverLibrary library : libraries(driverId)) {
            remaining.put(library.getId(), library);
        }

        java.util.Set<Long> submittedIds = new java.util.HashSet<>();
        List<DriverLibraryVO> requested = source == null ? List.of() : source;
        for (DriverLibraryVO item : requested) {
            if (item == null) {
                throw new BusinessException("驱动库配置不能为空");
            }
            if (item.getId() == null) {
                continue;
            }
            if (!submittedIds.add(item.getId())) {
                throw new BusinessException("驱动库 ID 重复: " + item.getId());
            }
            if (!remaining.containsKey(item.getId())) {
                throw new BusinessException("驱动库不存在或不属于当前驱动: " + item.getId());
            }
        }

        for (int i = 0; i < requested.size(); i++) {
            DriverLibraryVO item = requested.get(i);
            DriverLibrary library;
            if (item.getId() == null) {
                library = new DriverLibrary();
                library.setDriverId(driverId);
                library.setSize("");
                library.setStatus("missing");
                library.setPath("");
                library.setFiles("[]");
                applyLibraryDefinition(library, item, i);
                if (libraryMapper.insert(library) != 1) {
                    throw new BusinessException("驱动库保存失败，请刷新后重试");
                }
                continue;
            }

            library = remaining.remove(item.getId());
            applyLibraryDefinition(library, item, i);
            if (libraryMapper.updateById(library) != 1) {
                throw new BusinessException("驱动库状态已变化，请刷新后重试");
            }
        }

        for (DriverLibrary removed : remaining.values()) {
            if (libraryMapper.deleteById(removed.getId()) != 1) {
                throw new BusinessException("驱动库状态已变化，请刷新后重试");
            }
            driverRuntimeService.deleteLibraryFilesAfterCommit(removed);
        }
    }

    private void applyLibraryDefinition(DriverLibrary library, DriverLibraryVO item, int sortOrder) {
        library.setName(defaultString(item.getName(), ""));
        library.setType(defaultString(item.getType(), "maven"));
        library.setVersion(defaultString(item.getVersion(), ""));
        library.setMavenCoords(defaultString(item.getMavenCoords(), ""));
        library.setSortOrder(sortOrder);
    }

    private DriverVO toVO(DriverDescriptor descriptor) {
        RegistryDriver registryDriver = driverRegistryService.findDriver(descriptor.getDriverKey()).orElse(null);
        List<DriverLibraryVO> libraryVOs = libraries(descriptor.getId()).stream()
                .map(library -> toLibraryVO(descriptor, library))
                .toList();
        DriverVO vo = new DriverVO();
        vo.setId(descriptor.getDriverKey());
        vo.setName(descriptor.getName());
        vo.setDescription(descriptor.getDescription());
        vo.setCategory(descriptor.getCategory());
        vo.setPrimaryCategory(primaryCategory(descriptor));
        vo.setDriverClass(descriptor.getDriverClass());
        vo.setSampleUrl(descriptor.getSampleUrl());
        vo.setDefaultPort(descriptor.getDefaultPort());
        vo.setDefaultDatabase(descriptor.getDefaultDatabase());
        vo.setDefaultUser(descriptor.getDefaultUser());
        vo.setWebUrl(descriptor.getWebUrl());
        vo.setIcon(descriptor.getIcon());
        vo.setEmbedded(truthy(descriptor.getEmbedded()));
        vo.setPromoted(truthy(descriptor.getPromoted()));
        vo.setCustom(truthy(descriptor.getCustom()));
        vo.setDistribution(registryDriver == null ? null : registryDriver.distribution());
        vo.setRuntimeKind(registryDriver == null ? null : registryDriver.runtimeKind());
        vo.setRegistryManaged(registryDriver != null);
        vo.setAvailability(availability(registryDriver, libraryVOs));
        vo.setRegistryRevision(driverRegistryService.registry().revision());
        vo.setLibraries(libraryVOs);
        vo.setConnectionProperties(readMap(descriptor.getConnectionProperties()));
        vo.setProviderId(descriptor.getProviderId());
        vo.setAnonymousAccess(truthy(descriptor.getAnonymousAccess()));
        vo.setAllowsEmptyPassword(truthy(descriptor.getAllowsEmptyPassword()));
        vo.setPropagateDriverProperties(truthy(descriptor.getPropagateDriverProperties()));
        vo.setThreadSafe(descriptor.getThreadSafe() == null || truthy(descriptor.getThreadSafe()));
        vo.setInstantiable(descriptor.getInstantiable() == null || truthy(descriptor.getInstantiable()));
        vo.setDisabled(truthy(descriptor.getDisabled()));
        vo.setDriverParameters(readMap(descriptor.getDriverParameters()));
        vo.setCreateTime(descriptor.getCreateTime());
        vo.setUpdateTime(descriptor.getUpdateTime());
        return vo;
    }

    private DriverLibraryVO toLibraryVO(DriverLibrary library) {
        DriverLibraryVO vo = new DriverLibraryVO();
        vo.setId(library.getId());
        vo.setName(library.getName());
        vo.setType(library.getType());
        vo.setVersion(library.getVersion());
        vo.setSize(library.getSize());
        vo.setStatus(library.getStatus());
        vo.setPath(library.getPath());
        vo.setMavenCoords(library.getMavenCoords());
        vo.setFiles(readFiles(library.getFiles()));
        return vo;
    }

    private DriverLibraryVO toLibraryVO(DriverDescriptor descriptor, DriverLibrary library) {
        DriverLibraryVO vo = toLibraryVO(library);
        if (!"installed".equals(vo.getStatus()) && isClasspathAvailable(descriptor, library)) {
            vo.setStatus("available");
            if (vo.getPath() == null || vo.getPath().isBlank()) {
                vo.setPath("classpath:" + descriptor.getDriverClass());
            }
        }
        driverRegistryService.findCurated(descriptor.getDriverKey(), library.getMavenCoords())
                .ifPresent(selection -> {
                    vo.setArtifactSetId(selection.artifactSet().id());
                    vo.setInstallKey(installKey(selection.driver(), selection.artifactSet()));
                });
        return vo;
    }

    private String availability(RegistryDriver registryDriver, List<DriverLibraryVO> libraries) {
        if (registryDriver != null && registryDriver.isBundled()) {
            return "BUILT_IN";
        }
        if (libraries == null || libraries.isEmpty()) {
            return "UNKNOWN";
        }
        if (libraries.stream().allMatch(this::isInstalled)) {
            return "INSTALLED";
        }
        if (libraries.stream().anyMatch(library -> {
            String status = defaultString(library.getStatus(), "unknown").toLowerCase(Locale.ROOT);
            return "unknown".equals(status) || "downloading".equals(status);
        })) {
            return "UNKNOWN";
        }
        return "MISSING";
    }

    private boolean isInstalled(DriverLibraryVO library) {
        return library != null && Set.of("installed", "available")
                .contains(defaultString(library.getStatus(), "").toLowerCase(Locale.ROOT));
    }

    private String installKey(RegistryDriver driver, ArtifactSet artifactSet) {
        String lock = artifactSet.artifacts().stream()
                .sorted(Comparator.comparing(artifact -> artifact.gavec().normalizedKey()))
                .map(artifact -> artifact.gavec().canonical() + '\u001f'
                        + artifact.size() + '\u001f'
                        + artifact.sha256() + '\u001f'
                        + artifact.canonicalSource() + '\n')
                .collect(Collectors.joining());
        String fingerprint = sha256(lock);
        return sha256(driver.id() + "\n" + artifactSet.id() + "\n" + fingerprint);
    }

    private String sha256(String value) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 不可用", e);
        }
    }

    private boolean isClasspathAvailable(DriverDescriptor descriptor, DriverLibrary library) {
        return descriptor != null
                && library != null
                && "maven".equalsIgnoreCase(library.getType())
                && classAvailable(descriptor.getDriverClass());
    }

    /**
     * Request-time repair remains as a fallback for callers that race startup or tests that build
     * this service directly. The eager initializer invokes the same ordered transactional method.
     */
    private void ensureSeedData() {
        List<DriverDTO> defaults = defaultDrivers();
        long builtinCount = descriptorMapper.selectCount(new LambdaQueryWrapper<DriverDescriptor>()
                .eq(DriverDescriptor::getCustom, 0));
        if (builtinCount < defaults.size()) {
            reconcileCatalog();
        }
    }

    public void reconcileCatalog() {
        if (transactionManager == null) {
            reconcileCatalogInTransaction();
            return;
        }
        new TransactionTemplate(transactionManager).executeWithoutResult(status -> reconcileCatalogInTransaction());
    }

    private void reconcileCatalogInTransaction() {
        removeLegacyMongoJdbcDescriptors();
        for (DriverDTO defaults : defaultDrivers()) {
            reconcileBuiltinDriver(defaults);
        }
    }

    private void removeLegacyMongoJdbcDescriptors() {
        List<DriverDescriptor> builtins = descriptorMapper.selectList(new LambdaQueryWrapper<DriverDescriptor>()
                .eq(DriverDescriptor::getCustom, 0));
        if (builtins == null) {
            return;
        }
        for (DriverDescriptor descriptor : builtins) {
            if (!isLegacyMongoJdbcDescriptor(descriptor)) {
                continue;
            }
            for (DriverLibrary library : libraries(descriptor.getId())) {
                if (libraryMapper.deleteById(library.getId()) != 1) {
                    throw new IllegalStateException("历史 MongoDB JDBC 驱动库清理失败: " + library.getId());
                }
                driverRuntimeService.deleteLibraryFilesAfterCommit(library);
            }
            if (descriptorMapper.deleteById(descriptor.getId()) != 1) {
                throw new IllegalStateException("历史 MongoDB JDBC 描述符清理失败: " + descriptor.getDriverKey());
            }
        }
    }

    private boolean isLegacyMongoJdbcDescriptor(DriverDescriptor descriptor) {
        if (descriptor == null || truthy(descriptor.getCustom())) {
            return false;
        }
        String driverKey = defaultString(descriptor.getDriverKey(), "").trim();
        String sampleUrl = defaultString(descriptor.getSampleUrl(), "").trim();
        return LEGACY_MONGODB_DRIVER_KEY.equalsIgnoreCase(driverKey)
                || LEGACY_MONGODB_JDBC_DRIVER_CLASS.equals(descriptor.getDriverClass())
                || sampleUrl.toLowerCase(Locale.ROOT).startsWith("jdbc:mongodb:");
    }

    void reconcileBuiltinDriver(DriverDTO defaults) {
        DriverDescriptor descriptor = descriptorMapper.selectOne(new LambdaQueryWrapper<DriverDescriptor>()
                .eq(DriverDescriptor::getDriverKey, defaults.getId())
                .last("LIMIT 1"));
        if (descriptor == null) {
            insertBuiltinDriver(defaults);
            return;
        }
        if (truthy(descriptor.getCustom())) {
            throw new IllegalStateException("驱动目录 key 与自定义驱动冲突: " + defaults.getId());
        }
        migrateLegacyRedshiftDriverClass(descriptor, defaults);
        migrateLegacyGBase8sDriverClass(descriptor, defaults);
        migrateLegacyBigQueryDescriptor(descriptor, defaults);
        migrateLegacyQdrantDescriptor(descriptor, defaults);
        appendMissingBuiltinLibraries(descriptor.getId(), defaults.getLibraries());
    }

    private void migrateLegacyQdrantDescriptor(DriverDescriptor descriptor, DriverDTO defaults) {
        if (!"qdrant".equalsIgnoreCase(defaultString(descriptor.getDriverKey(), ""))
                || truthy(descriptor.getCustom())
                || defaults.getDefaultPort() == null) {
            return;
        }
        boolean missingPort = descriptor.getDefaultPort() == null;
        boolean legacyCategory = "sql".equalsIgnoreCase(defaultString(descriptor.getCategory(), ""))
                && "vector".equalsIgnoreCase(defaultString(defaults.getCategory(), ""));
        if (!missingPort && !legacyCategory) {
            return;
        }
        LambdaUpdateWrapper<DriverDescriptor> update = new LambdaUpdateWrapper<DriverDescriptor>()
                .set(missingPort, DriverDescriptor::getDefaultPort, defaults.getDefaultPort())
                .set(legacyCategory, DriverDescriptor::getCategory, defaults.getCategory())
                .eq(DriverDescriptor::getId, descriptor.getId())
                .eq(DriverDescriptor::getDriverKey, descriptor.getDriverKey())
                .eq(DriverDescriptor::getCustom, 0);
        if (missingPort) {
            update.isNull(DriverDescriptor::getDefaultPort);
        }
        if (legacyCategory) {
            update.eq(DriverDescriptor::getCategory, "sql");
        }
        if (descriptorMapper.update(null, update) == 1) {
            if (missingPort) {
                descriptor.setDefaultPort(defaults.getDefaultPort());
            }
            if (legacyCategory) {
                descriptor.setCategory(defaults.getCategory());
            }
        }
    }

    private void migrateLegacyRedshiftDriverClass(DriverDescriptor descriptor, DriverDTO defaults) {
        if (!REDSHIFT_DRIVER_KEY.equals(descriptor.getDriverKey())
                || !LEGACY_REDSHIFT_DRIVER_CLASS.equals(descriptor.getDriverClass())
                || !REDSHIFT_DRIVER_CLASS.equals(defaults.getDriverClass())) {
            return;
        }
        int updated = descriptorMapper.update(null, new LambdaUpdateWrapper<DriverDescriptor>()
                .set(DriverDescriptor::getDriverClass, defaults.getDriverClass())
                .eq(DriverDescriptor::getId, descriptor.getId())
                .eq(DriverDescriptor::getDriverKey, REDSHIFT_DRIVER_KEY)
                .eq(DriverDescriptor::getCustom, 0)
                .eq(DriverDescriptor::getDriverClass, LEGACY_REDSHIFT_DRIVER_CLASS));
        if (updated == 1) {
            descriptor.setDriverClass(defaults.getDriverClass());
        }
    }

    private void migrateLegacyGBase8sDriverClass(DriverDescriptor descriptor, DriverDTO defaults) {
        if (!GBASE8S_DRIVER_KEY.equals(descriptor.getDriverKey())
                || !LEGACY_GBASE8S_DRIVER_CLASS.equals(descriptor.getDriverClass())
                || !GBASE8S_DRIVER_CLASS.equals(defaults.getDriverClass())) {
            return;
        }
        int updated = descriptorMapper.update(null, new LambdaUpdateWrapper<DriverDescriptor>()
                .set(DriverDescriptor::getDriverClass, defaults.getDriverClass())
                .eq(DriverDescriptor::getId, descriptor.getId())
                .eq(DriverDescriptor::getDriverKey, GBASE8S_DRIVER_KEY)
                .eq(DriverDescriptor::getCustom, 0)
                .eq(DriverDescriptor::getDriverClass, LEGACY_GBASE8S_DRIVER_CLASS));
        if (updated == 1) {
            descriptor.setDriverClass(defaults.getDriverClass());
        }
    }

    private void migrateLegacyBigQueryDescriptor(DriverDescriptor descriptor, DriverDTO defaults) {
        if (!BIGQUERY_DRIVER_KEY.equals(descriptor.getDriverKey())) {
            return;
        }
        if (LEGACY_BIGQUERY_DRIVER_CLASS.equals(descriptor.getDriverClass())
                && BIGQUERY_DRIVER_CLASS.equals(defaults.getDriverClass())) {
            int updated = descriptorMapper.update(null, new LambdaUpdateWrapper<DriverDescriptor>()
                    .set(DriverDescriptor::getDriverClass, defaults.getDriverClass())
                    .eq(DriverDescriptor::getId, descriptor.getId())
                    .eq(DriverDescriptor::getDriverKey, BIGQUERY_DRIVER_KEY)
                    .eq(DriverDescriptor::getCustom, 0)
                    .eq(DriverDescriptor::getDriverClass, LEGACY_BIGQUERY_DRIVER_CLASS));
            if (updated == 1) {
                descriptor.setDriverClass(defaults.getDriverClass());
            }
        }
        if (LEGACY_BIGQUERY_SAMPLE_URL.equals(descriptor.getSampleUrl())
                && hasText(defaults.getSampleUrl())) {
            int updated = descriptorMapper.update(null, new LambdaUpdateWrapper<DriverDescriptor>()
                    .set(DriverDescriptor::getSampleUrl, defaults.getSampleUrl())
                    .eq(DriverDescriptor::getId, descriptor.getId())
                    .eq(DriverDescriptor::getDriverKey, BIGQUERY_DRIVER_KEY)
                    .eq(DriverDescriptor::getCustom, 0)
                    .eq(DriverDescriptor::getSampleUrl, LEGACY_BIGQUERY_SAMPLE_URL));
            if (updated == 1) {
                descriptor.setSampleUrl(defaults.getSampleUrl());
            }
        }
    }

    private void appendMissingBuiltinLibraries(Long driverId, List<DriverLibraryVO> defaults) {
        if (defaults == null || defaults.isEmpty()) {
            return;
        }
        List<DriverLibrary> current = libraries(driverId);
        Set<String> positionallySatisfied = new java.util.HashSet<>();
        int pairedCount = Math.min(current.size(), defaults.size());
        for (int i = 0; i < pairedCount; i++) {
            DriverLibrary existing = current.get(i);
            DriverLibraryVO definition = defaults.get(i);
            if (shouldSyncBuiltinLibrary(existing, definition)) {
                syncBuiltinLibraryDefinition(existing, definition, i);
                positionallySatisfied.add(libraryIdentity(definition));
            } else if (isInstalledLibrary(existing)) {
                positionallySatisfied.add(libraryIdentity(definition));
            }
        }

        current = libraries(driverId);
        Set<String> identities = current.stream()
                .map(this::libraryIdentity)
                .collect(Collectors.toSet());
        identities.addAll(positionallySatisfied);
        int nextSortOrder = current.stream()
                .map(DriverLibrary::getSortOrder)
                .filter(java.util.Objects::nonNull)
                .max(Integer::compareTo)
                .orElse(-1) + 1;
        for (DriverLibraryVO definition : defaults) {
            String identity = libraryIdentity(definition);
            if (!identities.add(identity)) {
                continue;
            }
            DriverLibrary library = newMissingLibrary(driverId, definition, nextSortOrder++);
            if (libraryMapper.insert(library) != 1) {
                throw new IllegalStateException("内置驱动库保存失败: " + definition.getName());
            }
        }
    }

    private void syncBuiltinLibraryDefinition(DriverLibrary current, DriverLibraryVO defaults, int sortOrder) {
        LambdaUpdateWrapper<DriverLibrary> update = new LambdaUpdateWrapper<DriverLibrary>()
                .set(DriverLibrary::getName, defaultString(defaults.getName(), ""))
                .set(DriverLibrary::getType, defaultString(defaults.getType(), "maven"))
                .set(DriverLibrary::getVersion, defaultString(defaults.getVersion(), ""))
                .set(DriverLibrary::getMavenCoords, defaultString(defaults.getMavenCoords(), ""))
                .set(DriverLibrary::getSortOrder, sortOrder)
                .eq(DriverLibrary::getId, current.getId())
                .eq(DriverLibrary::getDriverId, current.getDriverId())
                .eq(current.getName() != null, DriverLibrary::getName, current.getName())
                .isNull(current.getName() == null, DriverLibrary::getName)
                .eq(current.getType() != null, DriverLibrary::getType, current.getType())
                .isNull(current.getType() == null, DriverLibrary::getType)
                .eq(current.getVersion() != null, DriverLibrary::getVersion, current.getVersion())
                .isNull(current.getVersion() == null, DriverLibrary::getVersion)
                .eq(current.getSize() != null, DriverLibrary::getSize, current.getSize())
                .isNull(current.getSize() == null, DriverLibrary::getSize)
                .eq(current.getStatus() != null, DriverLibrary::getStatus, current.getStatus())
                .isNull(current.getStatus() == null, DriverLibrary::getStatus)
                .eq(current.getPath() != null, DriverLibrary::getPath, current.getPath())
                .isNull(current.getPath() == null, DriverLibrary::getPath)
                .eq(current.getMavenCoords() != null, DriverLibrary::getMavenCoords, current.getMavenCoords())
                .isNull(current.getMavenCoords() == null, DriverLibrary::getMavenCoords)
                .eq(current.getFiles() != null, DriverLibrary::getFiles, current.getFiles())
                .isNull(current.getFiles() == null, DriverLibrary::getFiles)
                .eq(current.getSortOrder() != null, DriverLibrary::getSortOrder, current.getSortOrder())
                .isNull(current.getSortOrder() == null, DriverLibrary::getSortOrder);
        if (libraryMapper.update(null, update) == 1) {
            applyLibraryDefinition(current, defaults, sortOrder);
        }
    }

    private boolean shouldSyncBuiltinLibrary(DriverLibrary current, DriverLibraryVO defaults) {
        if (current == null || defaults == null || !hasText(defaults.getMavenCoords())) {
            return false;
        }
        String status = defaultString(current.getStatus(), "").trim().toLowerCase(Locale.ROOT);
        boolean placeholderStatus = status.isBlank()
                || Set.of("missing", "unknown", "available", "downloading").contains(status);
        return placeholderStatus
                && !hasText(current.getPath())
                && isEmptyFiles(current.getFiles())
                && (!"maven".equalsIgnoreCase(defaultString(current.getType(), ""))
                || !hasText(current.getMavenCoords()));
    }

    private boolean isInstalledLibrary(DriverLibrary library) {
        return library != null && ("installed".equalsIgnoreCase(defaultString(library.getStatus(), ""))
                || hasText(library.getPath()) || !isEmptyFiles(library.getFiles()));
    }

    private boolean isEmptyFiles(String json) {
        if (!hasText(json)) {
            return true;
        }
        String normalized = json.trim();
        if ("{}".equals(normalized) || "[]".equals(normalized)) {
            return true;
        }
        try {
            return objectMapper.readValue(json, FILE_LIST).isEmpty();
        } catch (Exception ignored) {
            return false;
        }
    }

    private void insertBuiltinDriver(DriverDTO dto) {
        DriverDescriptor descriptor = new DriverDescriptor();
        descriptor.setDriverKey(dto.getId());
        applyDto(descriptor, dto, true);
        descriptor.setCustom(0);
        descriptor.setDisabled(0);
        try {
            if (descriptorMapper.insert(descriptor) != 1) {
                throw new IllegalStateException("内置驱动保存失败: " + dto.getId());
            }
        } catch (DataIntegrityViolationException e) {
            DriverDescriptor concurrent = descriptorMapper.selectOne(new LambdaQueryWrapper<DriverDescriptor>()
                    .eq(DriverDescriptor::getDriverKey, dto.getId())
                    .last("LIMIT 1"));
            if (concurrent != null && truthy(concurrent.getCustom())) {
                throw new IllegalStateException("驱动目录 key 与自定义驱动冲突: " + dto.getId(), e);
            }
            throw e;
        }
        appendMissingBuiltinLibraries(descriptor.getId(), dto.getLibraries());
    }

    private DriverLibrary newMissingLibrary(Long driverId, DriverLibraryVO definition, int sortOrder) {
        DriverLibrary library = new DriverLibrary();
        library.setDriverId(driverId);
        library.setSize("");
        library.setStatus("missing");
        library.setPath("");
        library.setFiles("[]");
        applyLibraryDefinition(library, definition, sortOrder);
        return library;
    }

    private String libraryIdentity(DriverLibrary library) {
        return libraryIdentity(library.getMavenCoords(), library.getType(), library.getName());
    }

    private String libraryIdentity(DriverLibraryVO library) {
        return libraryIdentity(library.getMavenCoords(), library.getType(), library.getName());
    }

    private String libraryIdentity(String coordinates, String type, String name) {
        if (hasText(coordinates)) {
            try {
                return "maven:" + Gavec.parse(coordinates).normalizedKey();
            } catch (RuntimeException ignored) {
                return "maven:" + coordinates.trim().toLowerCase(Locale.ROOT);
            }
        }
        return "local:" + defaultString(type, "jar").trim().toLowerCase(Locale.ROOT) + ":"
                + defaultString(name, "").trim().toLowerCase(Locale.ROOT);
    }

    private List<DriverDTO> defaultDrivers() {
        return DbTypeEnum.getSupportedTypes().stream()
                .filter(e -> !DriverKeyPolicy.isApplicationClasspathOnly(keyOf(e)))
                .filter(e -> !e.isNative() || isRegistryManagedNative(e))
                .map(e -> defaultDriver(keyOf(e)))
                .sorted(Comparator.comparing(DriverDTO::getCategory).thenComparing(DriverDTO::getName))
                .toList();
    }

    private boolean isRegistryManagedNative(DbTypeEnum dbType) {
        return driverRegistryService.findDriver(keyOf(dbType))
                .map(driver -> "NATIVE".equals(driver.runtimeKind()))
                .orElse(false);
    }

    private DriverDTO defaultDriver(String key) {
        DbTypeEnum dbType = null;
        for (DbTypeEnum item : DbTypeEnum.values()) {
            if (keyOf(item).equals(key)) {
                dbType = item;
                break;
            }
        }
        if (dbType == null) {
            return null;
        }
        DriverDTO dto = new DriverDTO();
        dto.setId(key);
        dto.setName(dbType.getDisplayName());
        dto.setDescription(switch (dbType) {
            case NEO4J -> "Neo4j 官方 JDBC 图数据库驱动";
            case ORIENTDB -> "OrientDB JDBC 多模型图数据库驱动";
            default -> dbType.getDisplayName()
                    + (dbType.isNative() ? " Native 客户端" : " JDBC 驱动");
        });
        dto.setCategory(category(dbType));
        dto.setDriverClass(dbType.getDriverClass());
        dto.setSampleUrl(dbType.getUrlTemplate());
        dto.setDefaultPort(defaultPort(dbType));
        dto.setDefaultDatabase(defaultDatabase(dbType));
        dto.setDefaultUser(defaultUser(dbType));
        dto.setWebUrl(webUrl(dbType));
        dto.setIcon("icon-DB");
        dto.setEmbedded(Set.of(DbTypeEnum.SQLITE, DbTypeEnum.H2, DbTypeEnum.DUCKDB).contains(dbType));
        dto.setPromoted(promoted(dbType));
        dto.setCustom(false);
        dto.setLibraries(defaultLibraries(dbType));
        dto.setConnectionProperties(defaultProperties(dbType));
        dto.setProviderId(providerId(key, dbType.getDriverClass()));
        dto.setAnonymousAccess(false);
        dto.setAllowsEmptyPassword(Set.of(DbTypeEnum.SQLITE, DbTypeEnum.H2, DbTypeEnum.DUCKDB).contains(dbType));
        dto.setPropagateDriverProperties(false);
        dto.setThreadSafe(true);
        dto.setInstantiable(true);
        dto.setDisabled(false);
        dto.setDriverParameters(Map.of());
        return dto;
    }

    private List<DriverLibraryVO> defaultLibraries(DbTypeEnum dbType) {
        if (dbType.isNative()) {
            return List.of();
        }
        String coords = dbType.getDriverFamily().getMavenCoords();
        if (coords.isBlank()) {
            String name = dbType.getDriverClass() == null || dbType.getDriverClass().isBlank()
                    ? keyOf(dbType) + "-driver"
                    : dbType.getDriverClass().substring(dbType.getDriverClass().lastIndexOf('.') + 1);
            DriverLibraryVO jar = new DriverLibraryVO();
            jar.setName(name);
            jar.setType("jar");
            jar.setVersion("");
            jar.setSize("");
            jar.setStatus("missing");
            return List.of(jar);
        }
        String[] parts = coords.split(":");
        DriverLibraryVO library = new DriverLibraryVO();
        library.setName(parts[1]);
        library.setType("maven");
        library.setVersion(parts[parts.length - 1]);
        library.setSize("");
        library.setStatus(classAvailable(dbType.getDriverClass()) ? "available" : "missing");
        library.setMavenCoords(coords);
        return List.of(library);
    }

    private Map<String, String> defaultProperties(DbTypeEnum dbType) {
        Map<String, String> props = new LinkedHashMap<>();
        if (dbType == DbTypeEnum.MYSQL) {
            props.put("useSSL", "false");
            props.put("serverTimezone", "UTC");
            props.put("characterEncoding", "utf8mb4");
        } else if (dbType == DbTypeEnum.SQLSERVER) {
            props.put("encrypt", "false");
            props.put("trustServerCertificate", "true");
        } else if (dbType == DbTypeEnum.CLICKHOUSE) {
            props.put("compress", "0");
            props.put("socket_timeout", "300000");
        }
        return props;
    }

    private String keyOf(DbTypeEnum dbType) {
        return dbType.name().toLowerCase(Locale.ROOT).replace('_', '-');
    }

    private String category(DbTypeEnum dbType) {
        return switch (primaryCategory(dbType)) {
            case "analytics" -> "analytic";
            case "embedded" -> "embedded";
            case "timeseries" -> "timeseries";
            case "document-search", "other" -> "nosql";
            case "mq" -> "mq";
            case "graph" -> "graph";
            case "vector" -> "vector";
            default -> "sql";
        };
    }

    private String primaryCategory(DriverDescriptor descriptor) {
        DbTypeEnum dbType = findDbType(descriptor == null ? null : descriptor.getDriverKey());
        if (dbType != null) return primaryCategory(dbType);
        return switch (defaultString(descriptor == null ? null : descriptor.getCategory(), "other").toLowerCase(Locale.ROOT)) {
            case "sql" -> "relational";
            case "analytic" -> "analytics";
            case "embedded" -> "embedded";
            case "timeseries" -> "timeseries";
            case "nosql" -> "document-search";
            case "mq" -> "mq";
            case "graph" -> "graph";
            case "vector" -> "vector";
            default -> "other";
        };
    }

    private String primaryCategory(DbTypeEnum dbType) {
        return switch (dbType) {
            case H2, SQLITE, DUCKDB, ACCESS -> "embedded";
            case GREENPLUM, HIVE, CLICKHOUSE, DORIS, STARROCKS, PRESTO, APACHE_KYLIN,
                    REDSHIFT, BIGQUERY, GBASE8A, CLOUDBERRY, SELECTDB, TRINO, SPARK,
                    SNOWFLAKE, SINGLESTORE, SAP_HANA, VERTICA, EXASOL, TERADATA, DATABEND,
                    DATABRICKS, ATHENA, RISINGWAVE, MATERIALIZE, CRATEDB, MATRIXONE,
                    AZURE_SYNAPSE, KYUUBI, STARBURST, BYCONITY -> "analytics";
            case ELASTICSEARCH, MONGODB, MONGODB_NATIVE, MANTICORE, CASSANDRA, SCYLLADB -> "document-search";
            case TDENGINE, IOTDB, KWDB, QUESTDB, TIMESCALEDB, GREPTIMEDB -> "timeseries";
            case KAFKA, RABBITMQ, ROCKETMQ, PULSAR -> "mq";
            case NEO4J, ORIENTDB -> "graph";
            case QDRANT, MILVUS, WEAVIATE, CHROMA -> "vector";
            case REDIS, ZOOKEEPER -> "other";
            default -> "relational";
        };
    }

    private DbTypeEnum findDbType(String driverKey) {
        if (driverKey == null || driverKey.isBlank()) return null;
        String normalized = driverKey.trim().replace('-', '_').toUpperCase(Locale.ROOT);
        try {
            return DbTypeEnum.valueOf(normalized);
        } catch (IllegalArgumentException ignored) {
            return null;
        }
    }

    private boolean promoted(DbTypeEnum dbType) {
        return Set.of(DbTypeEnum.MYSQL, DbTypeEnum.POSTGRESQL, DbTypeEnum.GREENPLUM, DbTypeEnum.ORACLE,
                DbTypeEnum.SQLSERVER, DbTypeEnum.SQLITE, DbTypeEnum.CLICKHOUSE,
                DbTypeEnum.TIDB, DbTypeEnum.DUCKDB).contains(dbType);
    }

    private Integer defaultPort(DbTypeEnum dbType) {
        return switch (dbType) {
            case MYSQL, MARIADB, GOLDENDB, TDSQL, POLARDB, GREATSQL, SINGLESTORE -> 3306;
            case POSTGRESQL, GREENPLUM, OPENGAUSS, GAUSSDB, SUNDB, CLOUDBERRY, ALLOYDB -> 5432;
            case YUGABYTEDB -> 5433;
            case SELECTDB -> 9030;
            case SNOWFLAKE -> 443;
            case SAP_HANA -> 30015;
            case SYBASE -> 5000;
            case FIREBIRD -> 3050;
            case VERTICA -> 5433;
            case TERADATA -> 1025;
            case EXASOL -> 8563;
            case HIGHGO, VASTBASE -> 5866;
            case KINGBASE, KINGBASE_ES -> 54321;
            case ORACLE -> 1521;
            case DM -> 5236;
            case GBASE8A -> 5258;
            case GBASE8S, INFORMIX -> 9088;
            case DB2 -> 50000;
            case SQLSERVER -> 1433;
            case H2 -> 9092;
            case HIVE, SPARK -> 10000;
            case CLICKHOUSE -> 8123;
            case DORIS, STARROCKS -> 9030;
            case OCEANBASE, OCEANBASE_ORACLE -> 2881;
            case TIDB -> 4000;
            case PRESTO, TRINO -> 8080;
            case APACHE_KYLIN -> 7070;
            case XUGUDB -> 5138;
            case BIGQUERY -> 443;
            case ELASTICSEARCH -> 9200;
            case TDENGINE -> 6041;
            case MONGODB, MONGODB_NATIVE -> 27017;
            case IOTDB -> 6667;
            case KWDB -> 26257;
            case QUESTDB -> 8812;
            case MANTICORE -> 9306;
            case NEO4J -> 7687;
            case ORIENTDB -> 2424;
            case QDRANT -> 6333;
            case MILVUS -> 19530;
            case WEAVIATE -> 8080;
            case CHROMA -> 8000;
            default -> null;
        };
    }

    private String defaultDatabase(DbTypeEnum dbType) {
        return switch (dbType) {
            case MYSQL, GOLDENDB, TDSQL, POLARDB, GREATSQL -> "mysql";
            case SINGLESTORE -> "information_schema";
            case POSTGRESQL, GREENPLUM, CLOUDBERRY, ALLOYDB -> "postgres";
            case YUGABYTEDB -> "yugabyte";
            case ORACLE -> "ORCL";
            case SQLSERVER -> "master";
            case SYBASE -> "master";
            case SNOWFLAKE -> "SNOWFLAKE";
            case SAP_HANA -> "SYSTEMDB";
            case VERTICA -> "VMart";
            case TERADATA -> "DBC";
            case EXASOL -> "SYS";
            case HIGHGO, VASTBASE -> "highgo";
            case HIVE, CLICKHOUSE, SELECTDB, SPARK -> "default";
            case H2 -> "test";
            case TIDB -> "test";
            case KWDB -> "defaultdb";
            case QUESTDB -> "qdb";
            case TRINO -> "hive";
            case NEO4J -> "neo4j";
            case ORIENTDB -> "demodb";
            default -> "";
        };
    }

    private String defaultUser(DbTypeEnum dbType) {
        return switch (dbType) {
            case MYSQL, MARIADB, GBASE8A, OCEANBASE, TIDB, DORIS, STARROCKS,
                    GOLDENDB, TDSQL, POLARDB, GREATSQL, IOTDB, KWDB, SINGLESTORE -> "root";
            case POSTGRESQL, GREENPLUM, ALLOYDB -> "postgres";
            case YUGABYTEDB -> "yugabyte";
            case SYBASE -> "sa";
            case SAP_HANA -> "SYSTEM";
            case FIREBIRD -> "SYSDBA";
            case VERTICA -> "dbadmin";
            case TERADATA -> "dbc";
            case EXASOL -> "sys";
            case HIGHGO, VASTBASE -> "highgo";
            case CLOUDBERRY -> "gpadmin";
            case SELECTDB -> "admin";
            case OPENGAUSS -> "omm";
            case ORACLE -> "system";
            case DM, XUGUDB -> "SYSDBA";
            case SQLSERVER -> "sa";
            case CLICKHOUSE -> "default";
            case DB2 -> "db2inst1";
            case INFORMIX -> "informix";
            case H2 -> "sa";
            case QUESTDB -> "admin";
            case TRINO -> "trino";
            case SPARK -> "hive";
            case NEO4J -> "neo4j";
            case ORIENTDB -> "admin";
            default -> "";
        };
    }

    private String webUrl(DbTypeEnum dbType) {
        return switch (dbType) {
            case MYSQL -> "https://www.mysql.com/products/connector/";
            case POSTGRESQL, GREENPLUM -> "https://jdbc.postgresql.org/";
            case ORACLE -> "https://www.oracle.com/database/technologies/";
            case SQLSERVER -> "https://learn.microsoft.com/sql/connect/jdbc/";
            case SQLITE -> "https://www.sqlite.org/";
            case H2 -> "https://www.h2database.com/";
            case CLICKHOUSE -> "https://clickhouse.com/";
            case DUCKDB -> "https://duckdb.org/";
            case NEO4J -> "https://neo4j.com/docs/jdbc-manual/current/";
            case ORIENTDB -> "https://orientdb.dev/docs/3.2.x/jdbc-driver/";
            default -> "";
        };
    }

    private String providerId(String key, String driverClass) {
        DbTypeEnum dbType = dbTypeByKey(key);
        if (dbType != null) {
            return dbType.getDriverFamily().getProviderId();
        }
        if (key == null) return "generic";
        if (key.contains("mysql") || "com.mysql.cj.jdbc.Driver".equals(driverClass)
                || "com.mysql.jdbc.Driver".equals(driverClass) || "org.mariadb.jdbc.Driver".equals(driverClass)) {
            return "mysql";
        }
        if (key.contains("postgres") || "org.postgresql.Driver".equals(driverClass)) {
            return "postgresql";
        }
        if (key.contains("oracle")) {
            return "oracle";
        }
        if (key.contains("sqlserver")) {
            return "sqlserver";
        }
        if (key.contains("sqlite")) {
            return "sqlite";
        }
        return "generic";
    }

    private DbTypeEnum dbTypeByKey(String key) {
        if (key == null || key.isBlank()) {
            return null;
        }
        for (DbTypeEnum item : DbTypeEnum.values()) {
            if (keyOf(item).equals(key)) {
                return item;
            }
        }
        return null;
    }

    private String uniqueKey(String requested, String name) {
        String base = requested == null || requested.isBlank() ? slug(name) : slug(requested);
        if (base.isBlank()) {
            base = "driver";
        }
        String key = base;
        int i = 2;
        while (exists(key)) {
            key = base + "-" + i;
            i++;
        }
        return key;
    }

    private String slug(String text) {
        String normalized = text == null ? "" : text.trim().toLowerCase(Locale.ROOT).replace('_', '-');
        normalized = SAFE_KEY.matcher(normalized).replaceAll("-");
        normalized = normalized.replaceAll("^-+|-+$", "");
        return normalized;
    }

    private boolean exists(String key) {
        return descriptorMapper.selectCount(new LambdaQueryWrapper<DriverDescriptor>()
                .eq(DriverDescriptor::getDriverKey, key)) > 0;
    }

    private boolean classAvailable(String className) {
        if (className == null || className.isBlank()) {
            return false;
        }
        try {
            Class.forName(className);
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }

    private String writeJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value == null ? Map.of() : value);
        } catch (Exception e) {
            throw new BusinessException("驱动配置序列化失败: " + e.getMessage());
        }
    }

    private Map<String, String> readMap(String json) {
        if (json == null || json.isBlank()) {
            return new LinkedHashMap<>();
        }
        try {
            return objectMapper.readValue(json, STRING_MAP);
        } catch (Exception ignored) {
            return new LinkedHashMap<>();
        }
    }

    private List<DriverFileInfoVO> readFiles(String json) {
        if (json == null || json.isBlank()) {
            return List.of();
        }
        try {
            return objectMapper.readValue(json, FILE_LIST);
        } catch (Exception ignored) {
            return List.of();
        }
    }

    private int bool(Boolean value) {
        return Boolean.TRUE.equals(value) ? 1 : 0;
    }

    private boolean truthy(Integer value) {
        return value != null && value != 0;
    }

    private String defaultString(String value, String fallback) {
        return value == null ? fallback : value;
    }

    private boolean hasText(String value) {
        return value != null && !value.isBlank();
    }
}
