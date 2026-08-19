package com.magicsqlai.driver.registry;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

import java.util.List;

@JsonIgnoreProperties(ignoreUnknown = true)
public record ArtifactSet(String id, boolean dependencyClosureComplete, Gavec rootGavec,
                          List<LockedArtifact> artifacts) {

    public ArtifactSet {
        if (rootGavec == null) {
            throw new IllegalArgumentException("artifactSet rootGavec 不能为空: " + id);
        }
        if (artifacts == null || artifacts.isEmpty()) {
            throw new IllegalArgumentException("artifactSet artifacts 不能为空: " + id);
        }
        long rootCount = artifacts.stream()
                .filter(artifact -> artifact != null && artifact.gavec() != null)
                .filter(artifact -> rootGavec.normalizedKey().equals(artifact.gavec().normalizedKey()))
                .count();
        if (rootCount != 1) {
            throw new IllegalArgumentException("artifactSet rootGavec 必须在 artifacts 中恰好出现一次: " + id);
        }
        artifacts = List.copyOf(artifacts);
    }

    public Gavec root() {
        return rootGavec;
    }
}
