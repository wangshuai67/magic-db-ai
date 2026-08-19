package com.magicsqlai.driver.registry;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

import java.util.List;

@JsonIgnoreProperties(ignoreUnknown = true)
public record RegistryDriver(String id, String displayName, String distribution, String runtimeKind,
                             String sampleUrl, List<String> expectedClasses, String driverClass,
                             List<String> dbTypes, List<String> aliases, List<String> bundledCoordinates,
                             List<ArtifactSet> artifactSets) {

    public RegistryDriver {
        if ("JDBC".equals(runtimeKind)) {
            if (sampleUrl == null || sampleUrl.isBlank() || !sampleUrl.startsWith("jdbc:")) {
                throw new IllegalArgumentException("JDBC sampleUrl 必须以 jdbc: 开头: " + id);
            }
        } else if ("NATIVE".equals(runtimeKind) && !"".equals(sampleUrl)) {
            throw new IllegalArgumentException("NATIVE sampleUrl 必须为空字符串: " + id);
        }
    }

    public boolean isBundled() {
        return "BUNDLED".equals(distribution);
    }

    public boolean isCurated() {
        return "CNB_CURATED".equals(distribution);
    }
}
