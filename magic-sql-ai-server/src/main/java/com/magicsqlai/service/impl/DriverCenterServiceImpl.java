package com.magicsqlai.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.dto.DriverDTO;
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
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
public class DriverCenterServiceImpl implements DriverCenterService {

    private static final TypeReference<Map<String, String>> STRING_MAP = new TypeReference<>() {};
    private static final TypeReference<List<DriverFileInfoVO>> FILE_LIST = new TypeReference<>() {};
    private static final Pattern SAFE_KEY = Pattern.compile("[^a-z0-9-]+");

    private final DriverDescriptorMapper descriptorMapper;
    private final DriverLibraryMapper libraryMapper;
    private final ObjectMapper objectMapper;
    private final DriverRuntimeService driverRuntimeService;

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
                .map(this::toVO)
                .collect(Collectors.toList());
    }

    @Override
    public DriverVO get(String driverKey) {
        ensureSeedData();
        return toVO(required(driverKey));
    }

    @Override
    @Transactional
    public DriverVO create(DriverDTO dto) {
        ensureSeedData();
        String key = uniqueKey(dto.getId(), dto.getName());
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
        applyDto(descriptor, dto, false);
        descriptorMapper.updateById(descriptor);
        replaceLibraries(descriptor.getId(), dto.getLibraries());
        driverRuntimeService.invalidate(driverKey);
        return toVO(required(driverKey));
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
        dto.setLibraries(source.getLibraries());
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
        descriptor.setDisabled(1);
        descriptorMapper.updateById(descriptor);
    }

    @Override
    @Transactional
    public void restore(String driverKey) {
        DriverDescriptor descriptor = required(driverKey);
        descriptor.setDisabled(0);
        descriptorMapper.updateById(descriptor);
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
        applyDto(current, defaults, false);
        current.setCustom(0);
        current.setDisabled(0);
        descriptorMapper.updateById(current);
        replaceLibraries(current.getId(), defaults.getLibraries());
        driverRuntimeService.invalidate(driverKey);
        return toVO(required(driverKey));
    }

    @Override
    public String resolveDriverKey(String requestedDriverKey, String dbType, String driverClass) {
        ensureSeedData();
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
            if (resolvedType.isNoSql()) {
                return null;
            }
            defaultKey = keyOf(resolvedType);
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
    public DriverLibraryVO installLibrary(String driverKey, int libraryIndex) {
        DriverDescriptor descriptor = required(driverKey);
        DriverLibrary library = libraryByIndex(descriptor.getId(), libraryIndex);
        DriverLibrary installed = driverRuntimeService.installLibrary(descriptor, library);
        return toLibraryVO(installed);
    }

    @Override
    @Transactional
    public DriverLibraryVO uploadLibrary(String driverKey, MultipartFile file) {
        DriverDescriptor descriptor = required(driverKey);
        int sortOrder = libraries(descriptor.getId()).size();
        DriverLibrary library = driverRuntimeService.storeUploadedJar(descriptor, file, sortOrder);
        return toLibraryVO(library);
    }

    @Override
    @Transactional
    public void removeLibrary(String driverKey, int libraryIndex) {
        DriverDescriptor descriptor = required(driverKey);
        DriverLibrary library = libraryByIndex(descriptor.getId(), libraryIndex);
        driverRuntimeService.deleteLibraryFiles(library);
        libraryMapper.deleteById(library.getId());
        driverRuntimeService.invalidate(descriptor.getDriverKey());
    }

    private DriverDescriptor required(String driverKey) {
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

    private void replaceLibraries(Long driverId, List<DriverLibraryVO> source) {
        libraryMapper.delete(new LambdaQueryWrapper<DriverLibrary>().eq(DriverLibrary::getDriverId, driverId));
        if (source == null) {
            return;
        }
        for (int i = 0; i < source.size(); i++) {
            DriverLibraryVO item = source.get(i);
            DriverLibrary library = new DriverLibrary();
            library.setDriverId(driverId);
            library.setName(defaultString(item.getName(), ""));
            library.setType(defaultString(item.getType(), "maven"));
            library.setVersion(defaultString(item.getVersion(), ""));
            library.setSize(defaultString(item.getSize(), ""));
            String status = defaultString(item.getStatus(), "missing");
            String path = defaultString(item.getPath(), "");
            if ("available".equals(status) || "unknown".equals(status) || "downloading".equals(status)) {
                status = "missing";
            }
            if (path.startsWith("classpath:")) {
                path = "";
            }
            library.setStatus(status);
            library.setPath(path);
            library.setMavenCoords(defaultString(item.getMavenCoords(), ""));
            library.setFiles(writeJson(item.getFiles()));
            library.setSortOrder(i);
            libraryMapper.insert(library);
        }
    }

    private DriverVO toVO(DriverDescriptor descriptor) {
        DriverVO vo = new DriverVO();
        vo.setId(descriptor.getDriverKey());
        vo.setName(descriptor.getName());
        vo.setDescription(descriptor.getDescription());
        vo.setCategory(descriptor.getCategory());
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
        vo.setLibraries(libraries(descriptor.getId()).stream()
                .map(library -> toLibraryVO(descriptor, library))
                .toList());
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
        return vo;
    }

    private boolean isClasspathAvailable(DriverDescriptor descriptor, DriverLibrary library) {
        return descriptor != null
                && library != null
                && "maven".equalsIgnoreCase(library.getType())
                && classAvailable(descriptor.getDriverClass());
    }

    private void ensureSeedData() {
        if (descriptorMapper.selectCount(null) > 0) {
            syncBuiltinLibraryDefaults();
            return;
        }
        List<DriverDTO> defaults = defaultDrivers();
        for (DriverDTO dto : defaults) {
            insertBuiltinDriver(dto);
        }
    }

    private void syncBuiltinLibraryDefaults() {
        for (DriverDTO defaults : defaultDrivers()) {
            DriverDescriptor descriptor = descriptorMapper.selectOne(new LambdaQueryWrapper<DriverDescriptor>()
                    .eq(DriverDescriptor::getDriverKey, defaults.getId())
                    .eq(DriverDescriptor::getCustom, 0)
                    .last("LIMIT 1"));
            if (descriptor == null) {
                insertBuiltinDriver(defaults);
                continue;
            }
            if (defaults.getLibraries() == null || defaults.getLibraries().isEmpty()) {
                continue;
            }
            List<DriverLibrary> currentLibraries = libraries(descriptor.getId());
            int count = Math.min(currentLibraries.size(), defaults.getLibraries().size());
            for (int i = 0; i < count; i++) {
                DriverLibrary current = currentLibraries.get(i);
                DriverLibraryVO defaultLibrary = defaults.getLibraries().get(i);
                if (!shouldSyncBuiltinLibrary(current, defaultLibrary)) {
                    continue;
                }
                String status = defaultString(defaultLibrary.getStatus(), "missing");
                if ("available".equals(status) || "unknown".equals(status) || "downloading".equals(status)) {
                    status = "missing";
                }
                current.setName(defaultString(defaultLibrary.getName(), current.getName()));
                current.setType("maven");
                current.setVersion(defaultString(defaultLibrary.getVersion(), ""));
                current.setSize(defaultString(defaultLibrary.getSize(), ""));
                current.setStatus(status);
                current.setPath("");
                current.setMavenCoords(defaultString(defaultLibrary.getMavenCoords(), ""));
                current.setFiles(writeJson(defaultLibrary.getFiles()));
                libraryMapper.updateById(current);
            }
        }
    }

    private void insertBuiltinDriver(DriverDTO dto) {
        DriverDescriptor descriptor = new DriverDescriptor();
        descriptor.setDriverKey(dto.getId());
        applyDto(descriptor, dto, true);
        descriptor.setCustom(0);
        descriptor.setDisabled(0);
        descriptorMapper.insert(descriptor);
        replaceLibraries(descriptor.getId(), dto.getLibraries());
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

    private List<DriverDTO> defaultDrivers() {
        return DbTypeEnum.getSupportedTypes().stream()
                .filter(e -> !e.isNoSql())
                .map(e -> defaultDriver(keyOf(e)))
                .sorted(Comparator.comparing(DriverDTO::getCategory).thenComparing(DriverDTO::getName))
                .toList();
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
        dto.setDescription(dbType.getDisplayName() + " JDBC 驱动");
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
        return switch (dbType) {
            case H2, SQLITE, DUCKDB -> "embedded";
            case HIVE, CLICKHOUSE, DORIS, STARROCKS, PRESTO, APACHE_KYLIN, REDSHIFT, BIGQUERY, GBASE8A -> "analytic";
            case ELASTICSEARCH, MONGODB -> "nosql";
            case TDENGINE -> "timeseries";
            default -> "sql";
        };
    }

    private boolean promoted(DbTypeEnum dbType) {
        return Set.of(DbTypeEnum.MYSQL, DbTypeEnum.POSTGRESQL, DbTypeEnum.GREENPLUM, DbTypeEnum.ORACLE,
                DbTypeEnum.SQLSERVER, DbTypeEnum.SQLITE, DbTypeEnum.CLICKHOUSE,
                DbTypeEnum.TIDB, DbTypeEnum.DUCKDB).contains(dbType);
    }

    private Integer defaultPort(DbTypeEnum dbType) {
        return switch (dbType) {
            case MYSQL, MARIADB -> 3306;
            case POSTGRESQL, GREENPLUM, OPENGAUSS, GAUSSDB, SUNDB -> 5432;
            case KINGBASE, KINGBASE_ES -> 54321;
            case ORACLE -> 1521;
            case DM -> 5236;
            case GBASE8A -> 5258;
            case GBASE8S, INFORMIX -> 9088;
            case DB2 -> 50000;
            case SQLSERVER -> 1433;
            case H2 -> 9092;
            case HIVE -> 10000;
            case CLICKHOUSE -> 8123;
            case DORIS, STARROCKS -> 9030;
            case OCEANBASE, OCEANBASE_ORACLE -> 2881;
            case TIDB -> 4000;
            case PRESTO -> 8080;
            case APACHE_KYLIN -> 7070;
            case XUGUDB -> 5138;
            case BIGQUERY -> 443;
            case ELASTICSEARCH -> 9200;
            case TDENGINE -> 6041;
            case MONGODB -> 27017;
            default -> null;
        };
    }

    private String defaultDatabase(DbTypeEnum dbType) {
        return switch (dbType) {
            case MYSQL -> "mysql";
            case POSTGRESQL, GREENPLUM -> "postgres";
            case ORACLE -> "ORCL";
            case SQLSERVER -> "master";
            case HIVE, CLICKHOUSE -> "default";
            case H2 -> "test";
            case TIDB -> "test";
            default -> "";
        };
    }

    private String defaultUser(DbTypeEnum dbType) {
        return switch (dbType) {
            case MYSQL, MARIADB, GBASE8A, OCEANBASE, TIDB, DORIS, STARROCKS -> "root";
            case POSTGRESQL, GREENPLUM -> "postgres";
            case OPENGAUSS -> "omm";
            case ORACLE -> "system";
            case DM, XUGUDB -> "SYSDBA";
            case SQLSERVER -> "sa";
            case CLICKHOUSE -> "default";
            case DB2 -> "db2inst1";
            case INFORMIX -> "informix";
            case H2 -> "sa";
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
