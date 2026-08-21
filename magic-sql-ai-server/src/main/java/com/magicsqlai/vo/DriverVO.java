package com.magicsqlai.vo;

import lombok.Data;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

@Data
public class DriverVO {
    private String id;
    private String name;
    private String description;
    private String category;
    /** Canonical mutually exclusive UI category; legacy category remains for API compatibility. */
    private String primaryCategory;
    private String driverClass;
    private String sampleUrl;
    private Integer defaultPort;
    private String defaultDatabase;
    private String defaultUser;
    private String webUrl;
    private String icon;
    private Boolean embedded;
    private Boolean promoted;
    private Boolean custom;
    private String distribution;
    private String runtimeKind;
    private Boolean registryManaged;
    private String availability;
    private Integer registryRevision;
    private List<DriverLibraryVO> libraries;
    private Map<String, String> connectionProperties;
    private String providerId;
    private Boolean anonymousAccess;
    private Boolean allowsEmptyPassword;
    private Boolean propagateDriverProperties;
    private Boolean threadSafe;
    private Boolean instantiable;
    private Boolean disabled;
    private Map<String, String> driverParameters;
    private LocalDateTime createTime;
    private LocalDateTime updateTime;
}
